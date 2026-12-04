import json

import pytest
from fastapi import HTTPException

from backend.app.assessment_contracts import DEFAULT_RUBRIC, rubric_criteria, rubric_or_default


PROFESSOR_RUBRIC = {"type": "points", "criteria": [
    {"name": "Explains TCP handshake", "description": "SYN, SYN-ACK, ACK", "max_score": 5}]}


@pytest.mark.parametrize("empty", [None, {}, [], "{}", "[]", {"criteria": []}, {"type": "points", "criteria": []}])
def test_an_exam_without_criteria_gets_the_default(empty):
    assert rubric_or_default(empty) is DEFAULT_RUBRIC


def test_a_professor_rubric_is_never_replaced():
    assert rubric_or_default(PROFESSOR_RUBRIC) is PROFESSOR_RUBRIC
    as_text = json.dumps(PROFESSOR_RUBRIC)
    assert rubric_or_default(as_text) is as_text


def test_an_invalid_professor_rubric_is_kept_so_its_error_still_shows():
    broken = {"criteria": [{"name": "Accuracy", "max_score": -1}]}
    assert rubric_or_default(broken) is broken
    with pytest.raises(HTTPException):
        rubric_criteria(rubric_or_default(broken))
    weighted = {"weights": {"a": 1}}
    assert rubric_or_default(weighted) is weighted


def test_the_default_passes_the_same_validation_grading_uses():
    criteria = rubric_criteria(DEFAULT_RUBRIC)
    assert [c["name"] for c in criteria] == ["Accuracy", "Understanding", "Completeness", "Clarity"]
    assert sum(c["max_score"] for c in criteria) == 10
    assert rubric_criteria(json.dumps(DEFAULT_RUBRIC)) == criteria


def test_the_default_says_it_is_the_default():
    assert "Default rubric" in DEFAULT_RUBRIC["description"]


def test_the_editor_and_the_fallback_share_one_default():
    from backend.app import grading
    assert [(c["name"], c["max_score"]) for c in grading.DEFAULT_CRITERIA] == \
        [(c["name"], c["max_score"]) for c in DEFAULT_RUBRIC["criteria"]]
    assert grading.rubric_defaults({"professor_id": "p"}) == {"criteria": grading.DEFAULT_CRITERIA}
    # Saving the defaults explicitly passes the editor's own validation.
    grading.RubricRequest(criteria=grading.DEFAULT_CRITERIA)
