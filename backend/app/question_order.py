"""Append imported bank questions in file order inside the caller's transaction."""

from fastapi import HTTPException
from sqlalchemy import text

KEY_POINTS_MAX = 2000


def has_key_points(db) -> bool:
    """Whether migration 025 (questions.key_points) has been applied to this database."""
    if not hasattr(db, "get_bind"):  # not a SQLAlchemy session, e.g. a test double: no column to read
        return False
    if db.get_bind().dialect.name == "sqlite":
        return any(row[1] == "key_points" for row in db.execute(text("PRAGMA table_info(questions)")))
    return bool(db.execute(text("""SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'questions' AND column_name = 'key_points'""")).first())


def append_bank_questions(db, exam_id, professor_id, questions, key_points=None) -> int:
    """Append `questions` after the exam's last authored position. `key_points`, if given, has one
    entry per question (None or blank for none) and needs migration 025."""
    if not professor_id:
        raise HTTPException(403, "This account is not linked to a professor.")
    if isinstance(questions, (str, bytes)):
        raise HTTPException(400, "Questions must be a list of nonempty text entries.")
    entries = list(questions)
    if not entries or any(not isinstance(value, str) or not value.strip() for value in entries):
        raise HTTPException(400, "Questions must be a list of nonempty text entries.")
    points = [None] * len(entries) if key_points is None else list(key_points)
    if len(points) != len(entries) or any(value is not None and not isinstance(value, str) for value in points):
        raise HTTPException(400, "Key points must be one text entry per question.")
    points = [value.strip() or None if isinstance(value, str) else None for value in points]
    if any(value and len(value) > KEY_POINTS_MAX for value in points):
        raise HTTPException(400, f"Key points must be {KEY_POINTS_MAX} characters or fewer.")
    with_points = any(points)
    if with_points and not has_key_points(db):
        raise HTTPException(503, "Saving key points needs database/migrations/025_question_key_points.sql. "
                                 "Apply it, or save the questions without key points.")
    # Serializing appends on the owning exam prevents concurrent batches sharing positions.
    lock = " FOR UPDATE" if db.get_bind().dialect.name == "postgresql" else ""
    owner = db.execute(text("""SELECT id FROM exam_templates
        WHERE id = :exam_id AND professor_id = :professor_id""" + lock),
        {"exam_id": str(exam_id), "professor_id": str(professor_id)}).first()
    if owner is None:
        raise HTTPException(404, "Exam not found or you do not have permission to edit it.")
    position = db.execute(text("""SELECT COALESCE(MAX(avatar_authored_position), 0)
        FROM questions WHERE exam_template_id = :exam_id"""), {"exam_id": str(exam_id)}).scalar_one()
    columns, values = ("professor_id, exam_template_id, question_text, avatar_authored_position",
                       ":professor_id, :exam_id, :question_text, :position")
    if with_points:
        columns, values = columns + ", key_points", values + ", :key_points"
    db.execute(text(f"INSERT INTO questions ({columns}) VALUES ({values})"), [
        {"professor_id": str(professor_id), "exam_id": str(exam_id),
         "question_text": question.strip(), "position": int(position) + offset, "key_points": point}
        for offset, (question, point) in enumerate(zip(entries, points), 1)
    ])
    return len(entries)


def root_key_points(db, session_id, root_sequence):
    """The key points of the bank question a follow-up would follow, or None. Only a hint for the
    follow-up prompt, so a database without migration 025 simply gets None."""
    if not has_key_points(db):
        return None
    return db.execute(text("""SELECT q.key_points FROM interactions i JOIN questions q ON q.id = i.source_question_id
        WHERE i.session_id = :sid AND i.sequence_num = :seq"""), {"sid": str(session_id), "seq": int(root_sequence)}).scalar()
