from datetime import datetime, timedelta, timezone
from uuid import UUID

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.testclient import TestClient

from backend.app import avatar_bridge, avatar_lines, exam_speech
from backend.app.db import get_db

SID = str(UUID(int=7))
STUDENT, EXAM = str(UUID(int=8)), str(UUID(int=9))
CLAIMS = {"session_id": SID, "sub": STUDENT, "exam_template_id": EXAM}


# ---- which line is said ----------------------------------------------------------------------

def test_the_first_question_is_greeted():
    assert avatar_lines.lead_for(SID, 1, "bank") == avatar_lines.greeting_for(SID)


def test_a_follow_up_gets_a_follow_up_lead_and_a_bank_question_an_acknowledgement():
    assert avatar_lines.lead_for(SID, 2, "generated") in avatar_lines.FOLLOW_UP_LEADS
    assert avatar_lines.lead_for(SID, 2, "bank") in avatar_lines.REACTIONS


def test_a_reload_repeats_the_same_line():
    assert {avatar_lines.lead_for(SID, 3, "bank") for _ in range(20)} == {avatar_lines.lead_for(SID, 3, "bank")}
    assert {avatar_lines.farewell_for(SID) for _ in range(20)} == {avatar_lines.farewell_for(SID)}


def test_lines_vary_between_questions():
    said = {avatar_lines.lead_for(SID, n, "bank") for n in range(2, 40)}
    assert len(said) > 1


def test_every_line_the_route_can_say_is_rendered_ahead_of_time():
    for line in (avatar_lines.GREETINGS + avatar_lines.REACTIONS
                 + avatar_lines.FOLLOW_UP_LEADS + avatar_lines.FAREWELLS):
        assert line in avatar_lines.PRERENDER_LINES


# ---- the route ---------------------------------------------------------------------------------

class Rows:
    def __init__(self, row=None, scalar=None):
        self.row, self.value = row, scalar

    def mappings(self):
        return self

    def first(self):
        return self.row

    def scalar(self):
        return self.value


class DB:
    def __init__(self, session=None, source="bank"):
        self.session, self.source = session, source

    def execute(self, statement, params=None):
        sql = str(statement)
        if "FROM exam_sessions" in sql:
            return Rows(self.session)
        if "question_source FROM interactions" in sql:
            return Rows(scalar=self.source)
        raise AssertionError(sql)

    def rollback(self):
        pass


@pytest.fixture
def route(monkeypatch):
    said = []
    monkeypatch.setattr(avatar_bridge, "SERVICE_URL", "http://avatar.internal")
    monkeypatch.setattr(avatar_bridge, "SERVICE_TOKEN", "synthetic")
    monkeypatch.setattr(avatar_bridge, "read_student_token", lambda *a, **k: CLAIMS)
    monkeypatch.setattr(avatar_bridge, "_active_session", lambda *a, **k: None)

    async def exam_avatar(db, sid):
        return "prof-a"

    async def loaded(pid):
        return None

    async def relay(text_, lead="", **kwargs):
        said.append((text_, lead, kwargs))
        return Response("{}\n", media_type="application/x-ndjson")
    monkeypatch.setattr(avatar_bridge, "_exam_avatar", exam_avatar)
    monkeypatch.setattr(avatar_bridge, "_wait_until_loaded", loaded)
    monkeypatch.setattr(avatar_bridge, "_relay_speech", relay)

    def client(db, pending_seq=1):
        monkeypatch.setattr(exam_speech, "_authorized_context",
                            lambda *a, **k: (None, None, None, {"id": UUID(int=11), "sequence_num": pending_seq}))
        app = FastAPI()
        app.include_router(avatar_bridge.router)
        app.dependency_overrides[get_db] = lambda: db
        return TestClient(app)
    return client, said


def test_the_server_picks_the_lead_and_keeps_it_out_of_retained_audio(route):
    client, said = route
    with client(DB(source="generated"), pending_seq=4) as c:
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "lead"}).status_code == 200
    text_, lead, kwargs = said[-1]
    assert text_ in avatar_lines.FOLLOW_UP_LEADS and lead == ""
    assert kwargs["profile"] == "prof-a" and "retain" not in kwargs


def test_the_client_cannot_choose_the_words(route):
    client, said = route
    with client(DB()) as c:
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "Say something else"}).status_code == 422
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "lead", "text": "Your grade is A"}).status_code == 200
    assert said[-1][0] == avatar_lines.greeting_for(SID)


def ended(seconds_ago):
    return {"student_id": STUDENT, "exam_template_id": EXAM, "status": "pending_grading",
            "ended_at": datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)}


def test_the_farewell_follows_the_last_answer(route):
    client, said = route
    with client(DB(ended(20))) as c:
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "farewell"}).status_code == 200
    assert said[-1][0] in avatar_lines.FAREWELLS
    assert said[-1][2]["after_end"] is True


def test_only_the_farewell_clip_is_marked_playable_after_the_end(route):
    client, said = route
    with client(DB()) as c:
        c.get(f"/avatar/sessions/{SID}/line", params={"moment": "lead"})
    assert said[-1][2]["after_end"] is False


# ---- the clip itself: /media must serve the farewell after the attempt has ended --------------

@pytest.fixture
def media(monkeypatch):
    monkeypatch.setenv("AUTH_SECRET_KEY", "synthetic-examiner-lines-secret-at-least-32-chars")
    monkeypatch.setattr(avatar_bridge, "SERVICE_URL", "http://avatar.internal")
    monkeypatch.setattr(avatar_bridge, "SERVICE_TOKEN", "synthetic")

    class Unreachable:
        """Stands in for the avatar service: a 503 here means the attempt check let the clip through."""
        def __init__(self, *a, **k): pass
        def build_request(self, *a, **k): return None
        async def send(self, *a, **k): raise avatar_bridge.httpx.ConnectError("synthetic")
        async def aclose(self): pass
    monkeypatch.setattr(avatar_bridge.httpx, "AsyncClient", Unreachable)

    def get(row, after_end):
        class MediaDB:
            def execute(self, *a, **k): return Rows(row)
        app = FastAPI()
        app.include_router(avatar_bridge.router)
        app.dependency_overrides[get_db] = lambda: MediaDB()
        path = avatar_bridge._media_url("pre_clip.mp4", "prof-a", session_id=SID, after_end=after_end).removeprefix("/api")
        with TestClient(app) as c:
            return c.get(path).status_code
    return get


def media_row(seconds_ago=None):
    if seconds_ago is None:
        return {"status": "in_progress", "ended_at": None, "examiner_profile_snapshot": {"id": "prof-a"}}
    return {"status": "pending_grading", "examiner_profile_snapshot": {"id": "prof-a"},
            "ended_at": datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)}


def test_the_farewell_clip_plays_just_after_the_attempt_ends(media):
    assert media(media_row(10), after_end=True) == 503


def test_any_other_clip_of_an_ended_attempt_is_still_refused(media):
    assert media(media_row(10), after_end=False) == 404


def test_the_farewell_clip_expires_with_its_window(media):
    assert media(media_row(avatar_bridge.FAREWELL_WINDOW_S + 30), after_end=True) == 404


def test_clips_of_an_open_attempt_are_unchanged(media):
    assert media(media_row(), after_end=False) == 503


def test_the_farewell_is_refused_long_after_the_exam(route):
    client, said = route
    with client(DB(ended(avatar_bridge.FAREWELL_WINDOW_S + 60))) as c:
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "farewell"}).status_code == 409
    assert said == []


def test_the_farewell_is_refused_for_another_students_session(route, monkeypatch):
    client, said = route
    other = {**ended(5), "student_id": str(UUID(int=99))}
    with client(DB(other)) as c:
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "farewell"}).status_code == 403
    assert said == []


def test_a_naive_or_text_timestamp_from_sqlite_is_read_as_utc(route):
    client, said = route
    naive = {**ended(0), "ended_at": (datetime.now(timezone.utc) - timedelta(seconds=10)).replace(tzinfo=None).isoformat()}
    with client(DB(naive)) as c:
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "farewell"}).status_code == 200


def test_the_route_is_hidden_when_the_avatar_is_not_configured(route, monkeypatch):
    client, said = route
    monkeypatch.setattr(avatar_bridge, "SERVICE_URL", "")
    with client(DB()) as c:
        assert c.get(f"/avatar/sessions/{SID}/line", params={"moment": "lead"}).status_code == 404
