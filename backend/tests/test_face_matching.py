from backend.app.face_matching import face_check_decision, frame_set_matches


def test_sface_frame_set_requires_two_of_three_thresholds():
    assert frame_set_matches([0.4, 0.37, 0.1])
    assert not frame_set_matches([0.4, 0.2, 0.1])
    assert not frame_set_matches([0.9, 0.9])


def test_face_check_allows_a_match_without_professor_flag():
    result = face_check_decision(matched=True, attempts_so_far=0)

    assert result == {
        "attempt": 1,
        "allowed": True,
        "matched": True,
        "review_required": False,
        "status": "matched",
    }


def test_face_check_blocks_all_mismatches_and_requests_help_after_third():
    first = face_check_decision(matched=False, attempts_so_far=0)
    second = face_check_decision(matched=False, attempts_so_far=1)
    third = face_check_decision(matched=False, attempts_so_far=2)

    assert not first["allowed"] and not first["review_required"]
    assert not second["allowed"] and not second["review_required"]
    assert not third["allowed"] and third["review_required"]
    assert third["status"] == "no_match"
    assert third["attempt"] == 3


def test_face_check_resets_the_counter_on_a_repeat_match():
    # attempt_count is CHECK (attempt_count BETWEEN 0 AND 3); a fourth match
    # in the recent window previously wrote 4 and raised an IntegrityError.
    assert face_check_decision(matched=True, attempts_so_far=3)["attempt"] == 1
    assert face_check_decision(matched=True, attempts_so_far=2)["attempt"] == 1
    assert face_check_decision(matched=True, attempts_so_far=3)["allowed"] is True


def test_face_check_still_blocks_after_three_non_matches_following_a_match():
    after_match = face_check_decision(matched=True, attempts_so_far=2)["attempt"]
    assert after_match == 1
    nxt = face_check_decision(matched=False, attempts_so_far=after_match)
    assert nxt["attempt"] == 2 and not nxt["review_required"]
    third = face_check_decision(matched=False, attempts_so_far=2)
    assert third["attempt"] == 3 and third["review_required"]


def test_face_check_never_exceeds_the_column_limit_for_legacy_rows():
    # Rows written before this fix can hold attempt_count 3 with status matched.
    for prior in (3, 4, 9):
        assert face_check_decision(matched=False, attempts_so_far=prior)["attempt"] <= 3
        assert face_check_decision(matched=True, attempts_so_far=prior)["attempt"] == 1
    assert face_check_decision(matched=False, attempts_so_far=3)["review_required"] is True
