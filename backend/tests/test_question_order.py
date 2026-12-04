"""Imported author order using synthetic in-memory SQLite, without file uploads."""

from fastapi import HTTPException
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from backend.app.question_order import append_bank_questions


@pytest.fixture
def sessions():
    engine = create_engine("sqlite://")
    with engine.begin() as db:
        db.execute(text("CREATE TABLE exam_templates (id TEXT PRIMARY KEY, professor_id TEXT NOT NULL)"))
        db.execute(text("INSERT INTO exam_templates VALUES ('exam-a', 'professor-a'), ('exam-b', 'professor-b')"))
        db.execute(text("""CREATE TABLE questions (
            id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))), professor_id TEXT NOT NULL,
            exam_template_id TEXT NOT NULL, question_text TEXT NOT NULL,
            avatar_authored_position INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00+00:00',
            UNIQUE (exam_template_id, avatar_authored_position))"""))
    yield sessionmaker(bind=engine)
    engine.dispose()


def ordered(db, exam="exam-a"):
    return db.execute(text("""SELECT question_text, avatar_authored_position, created_at FROM questions
        WHERE exam_template_id = :exam ORDER BY avatar_authored_position, created_at, id"""),
        {"exam": exam}).all()


def test_same_timestamp_batch_preserves_authored_file_order(sessions):
    questions = ["Third alphabetically?", "First alphabetically?", "Second alphabetically?"]
    with sessions.begin() as db:
        assert append_bank_questions(db, "exam-a", "professor-a", questions) == 3
    with sessions() as db:
        rows = ordered(db)
        assert [row[0] for row in rows] == questions
        assert [row[1] for row in rows] == [1, 2, 3]
        assert len({row[2] for row in rows}) == 1


def test_later_batch_appends_after_existing_positions_and_other_exam_is_independent(sessions):
    with sessions.begin() as db:
        append_bank_questions(db, "exam-a", "professor-a", ["Existing first?", "Existing second?"])
    with sessions.begin() as db:
        append_bank_questions(db, "exam-a", "professor-a", ["New first?", "New second?"])
        append_bank_questions(db, "exam-b", "professor-b", ["Other exam first?"])
    with sessions() as db:
        assert [(row[0], row[1]) for row in ordered(db)] == [
            ("Existing first?", 1), ("Existing second?", 2), ("New first?", 3), ("New second?", 4)]
        assert [(row[0], row[1]) for row in ordered(db, "exam-b")] == [("Other exam first?", 1)]


@pytest.mark.parametrize("professor,status", [("professor-b", 404), (None, 403)])
def test_unauthorized_append_does_not_insert_questions(sessions, professor, status):
    with sessions() as db, pytest.raises(HTTPException) as error:
        append_bank_questions(db, "exam-a", professor, ["Unauthorized synthetic question?"])
    assert error.value.status_code == status
    with sessions() as db:
        assert ordered(db) == []


def test_caller_rollback_discards_entire_import(sessions):
    with sessions() as db:
        append_bank_questions(db, "exam-a", "professor-a", ["Synthetic first?", "Synthetic second?"])
        db.rollback()
    with sessions() as db:
        assert ordered(db) == []


# ---- key points (migration 025) ----------------------------------------------------------------

from backend.app.question_order import has_key_points, root_key_points


def add_key_points_column(sessions):
    with sessions.begin() as db:
        db.execute(text("ALTER TABLE questions ADD COLUMN key_points TEXT"))


def test_key_points_are_saved_with_their_own_question(sessions):
    add_key_points_column(sessions)
    with sessions.begin() as db:
        assert append_bank_questions(db, "exam-a", "professor-a", ["What is a key?", "Why index?"],
                                     ["  unique · not null ", None]) == 2
    with sessions() as db:
        rows = db.execute(text("SELECT question_text, key_points FROM questions ORDER BY avatar_authored_position")).all()
    assert [tuple(row) for row in rows] == [("What is a key?", "unique · not null"), ("Why index?", None)]


def test_questions_without_key_points_need_no_migration(sessions):
    with sessions.begin() as db:
        assert not has_key_points(db)
        assert append_bank_questions(db, "exam-a", "professor-a", ["Q1?"], ["   "]) == 1


def test_key_points_without_the_migration_are_refused_not_dropped(sessions):
    with sessions.begin() as db:
        with pytest.raises(HTTPException) as refused:
            append_bank_questions(db, "exam-a", "professor-a", ["Q1?"], ["must show this"])
    assert refused.value.status_code == 503 and "025" in refused.value.detail
    with sessions() as db:
        assert db.execute(text("SELECT count(*) FROM questions")).scalar() == 0


@pytest.mark.parametrize("points", [["a", "b"], [5], ["x" * 2001]])
def test_malformed_key_points_are_rejected(sessions, points):
    add_key_points_column(sessions)
    with sessions.begin() as db:
        with pytest.raises(HTTPException) as refused:
            append_bank_questions(db, "exam-a", "professor-a", ["Q1?"], points)
    assert refused.value.status_code == 400


def test_a_follow_up_finds_its_bank_questions_key_points(sessions):
    add_key_points_column(sessions)
    with sessions.begin() as db:
        append_bank_questions(db, "exam-a", "professor-a", ["What is a key?"], ["unique identifier"])
        db.execute(text("CREATE TABLE interactions (session_id TEXT, sequence_num INTEGER, source_question_id TEXT)"))
        qid = db.execute(text("SELECT id FROM questions")).scalar()
        db.execute(text("INSERT INTO interactions VALUES ('s1', 1, :q), ('s1', 2, NULL)"), {"q": qid})
    with sessions() as db:
        assert root_key_points(db, "s1", 1) == "unique identifier"
        assert root_key_points(db, "s1", 2) is None
