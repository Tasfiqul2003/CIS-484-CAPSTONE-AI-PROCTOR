"""A live request must outwait one background clip, and the background worker must yield to it.

Runs the real service_speak route and prerender_worker from avatar/avatar_app.py with synthetic
renderers, as test_taz_correction_contracts does; no CUDA, model or avatar startup is involved.
"""
import ast
import asyncio
import json
import queue
import threading
import time
from pathlib import Path
from types import SimpleNamespace

from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

SOURCE = Path(__file__).parents[2] / "avatar/avatar_app.py"


def load(names, namespace):
    tree = ast.parse(SOURCE.read_text(encoding="utf-8"))
    nodes = [node for node in tree.body
             if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in names]
    for node in nodes:
        node.decorator_list = []
    exec(compile(ast.Module(body=nodes, type_ignores=[]), str(SOURCE), "exec"), namespace)
    return namespace


def speak_namespace(lock, wait_s, rendered):
    def clip_for(sentence):
        assert lock.locked()
        rendered.append(sentence)
        return {"url": "/media/clip.mp4", "text": sentence, "audio_s": 1}

    def ndjson(events):
        for event in events:
            yield json.dumps(event) + "\n"
    return load({"service_speak"}, {
        "Request": object, "service_ok": lambda request: True,
        "bad": lambda message, status=400: SimpleNamespace(status_code=status, message=message),
        "split_sentences": lambda text: [text], "MAX_SPEAK_CHARS": 8000, "avatar_ready": lambda: True,
        "StreamingResponse": StreamingResponse, "run_in_threadpool": run_in_threadpool,
        "PREP_LOCK": lock, "ACTIVE": {"id": "prof-a"}, "LIVE": {"speaking": 0, "waiting": 0},
        "LIVE_LOCK": threading.Lock(), "LIVE_WAIT_S": wait_s, "clip_for": clip_for, "ndjson": ndjson,
        "time": time, "re": __import__("re")})


class Request:
    async def json(self):
        return {"segments": ["Okay, thank you."], "profile": "prof-a"}


async def first_event(namespace):
    response = await namespace["service_speak"](Request())
    try:
        return json.loads(await anext(response.body_iterator))
    finally:
        await response.body_iterator.aclose()


def test_a_live_request_outwaits_a_background_clip_instead_of_failing():
    # The old one-second wait lost to any background clip longer than a second.
    lock, rendered = threading.Lock(), []
    namespace = speak_namespace(lock, wait_s=10, rendered=rendered)
    lock.acquire()
    seen_waiting = []

    def background_clip():
        time.sleep(0.3)
        seen_waiting.append(namespace["LIVE"]["waiting"])
        time.sleep(1.2)          # longer than the old one-second limit
        lock.release()
    threading.Thread(target=background_clip).start()
    event = asyncio.run(first_event(namespace))
    assert event["type"] == "clip" and rendered == ["Okay, thank you."]
    assert seen_waiting == [1], "the worker must be able to see the waiting request"
    assert namespace["LIVE"] == {"speaking": 0, "waiting": 0} and not lock.locked()


def test_a_request_that_waits_too_long_still_fails_cleanly():
    lock, rendered = threading.Lock(), []
    namespace = speak_namespace(lock, wait_s=0.2, rendered=rendered)
    lock.acquire()
    try:
        event = asyncio.run(first_event(namespace))
    finally:
        lock.release()
    assert event == {"type": "error", "message": "Renderer busy."} and rendered == []
    assert namespace["LIVE"] == {"speaking": 0, "waiting": 0}


def test_the_background_worker_holds_back_while_a_live_request_waits():
    lock, made = threading.Lock(), []
    live = {"speaking": 0, "waiting": 1}
    namespace = load({"prerender_worker"}, {
        "PRERENDER": queue.Queue(), "PRERENDER_SEEN": set(), "PREP_LOCK": lock,
        "STATE": {"ready": True, "profile": {"id": "prof-a"}}, "ACTIVE": {"id": "prof-a"}, "LIVE": live,
        "IDLE_MARKER": "\x00idle", "CACHE": {}, "clip_for": lambda sentence: made.append(sentence),
        "idle_clip": lambda: None, "log_timing": lambda *a: None, "time": time, "print": lambda *a, **k: None})
    namespace["PRERENDER"].put(("prof-a", "Hello."))
    threading.Thread(target=namespace["prerender_worker"], daemon=True).start()
    time.sleep(0.8)
    assert made == [], "the worker rendered while a live request was waiting"
    live["waiting"] = 0
    deadline = time.time() + 3
    while not made and time.time() < deadline:
        time.sleep(0.05)
    assert made == ["Hello."]
