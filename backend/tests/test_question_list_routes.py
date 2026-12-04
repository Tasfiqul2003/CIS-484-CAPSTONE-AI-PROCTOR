"""The create-exam wizard's question routes: parse a file without saving; save an edited list."""
import io

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.app import exam
from backend.app.auth import require_professor
from backend.app.db import get_db

PROFESSOR = {"professor_id": "50000000-0000-4000-8000-000000000001", "role": "professor"}
EXAM = "70000000-0000-4000-8000-000000000001"


class DB:
    def __init__(self):
        self.commits = self.rollbacks = 0

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1


@pytest.fixture
def client(monkeypatch):
    db = DB()
    app = FastAPI()
    app.include_router(exam.router)
    app.dependency_overrides[require_professor] = lambda: PROFESSOR
    app.dependency_overrides[get_db] = lambda: db
    return TestClient(app), db


def test_parsing_a_csv_returns_its_questions_and_saves_nothing(client):
    c, db = client
    body = "question\nWhat is a database?\nWhat is a table?\n"
    response = c.post("/exam/question-files/parse", files={"file": ("bank.csv", io.BytesIO(body.encode()), "text/csv")})
    assert response.status_code == 200
    assert response.json() == {"filename": "bank.csv", "questions": ["What is a database?", "What is a table?"]}
    assert db.commits == 0


def test_parsing_refuses_other_file_types(client):
    c, _ = client
    response = c.post("/exam/question-files/parse", files={"file": ("bank.xlsx", io.BytesIO(b"x"), "application/octet-stream")})
    assert response.status_code == 400


def test_the_list_is_saved_in_order_with_key_points(client, monkeypatch):
    c, db = client
    seen = {}

    def append(db_, exam_id, professor_id, questions, key_points=None):
        seen.update(exam=str(exam_id), professor=professor_id, questions=questions, key_points=key_points)
        return len(questions)
    monkeypatch.setattr("backend.app.question_order.append_bank_questions", append)
    response = c.post(f"/exam/templates/{EXAM}/question-list", json={"questions": [
        {"text": "What is a key?", "key_points": "unique"}, {"text": "Why index?"}]})
    assert response.status_code == 201 and response.json()["questions_added"] == 2
    assert seen == {"exam": EXAM, "professor": PROFESSOR["professor_id"],
                    "questions": ["What is a key?", "Why index?"], "key_points": ["unique", None]}
    assert db.commits == 1


@pytest.mark.parametrize("payload", [{"questions": []}, {"questions": [{"text": ""}]},
                                     {"questions": [{"text": "Q?", "extra": 1}]}, {"questions": [{"text": "x" * 2001}]}])
def test_malformed_lists_are_rejected_before_saving(client, payload):
    c, db = client
    assert c.post(f"/exam/templates/{EXAM}/question-list", json=payload).status_code == 422
    assert db.commits == 0
