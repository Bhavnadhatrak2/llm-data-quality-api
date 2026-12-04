import pandas as pd

from app.checks import (
    DuplicateCheck,
    EmptyFieldCheck,
    LengthOutlierCheck,
    MalformedRecordCheck,
    PIICheck,
    Severity,
)
from app.checks.pii import find_pii, luhn_valid, mask
from app.loader import COLUMNS
from app.validator import DatasetValidator


def make_df(pairs: list[tuple[str | None, str | None]], errors: dict[int, str] | None = None) -> pd.DataFrame:
    errors = errors or {}
    rows = [[i, p, r, errors.get(i)] for i, (p, r) in enumerate(pairs)]
    return pd.DataFrame(rows, columns=COLUMNS)


def test_malformed_reports_parse_errors_only():
    df = make_df([("a", "b"), (None, None)], errors={1: "Invalid JSON on line 2"})
    issues = MalformedRecordCheck().run(df)
    assert [(i.record_index, i.message) for i in issues] == [(1, "Invalid JSON on line 2")]


def test_empty_field_detects_null_blank_and_whitespace():
    df = make_df([("ok", "ok"), ("", "x"), ("x", None), ("x", "  \n ")])
    issues = EmptyFieldCheck().run(df)
    assert sorted((i.record_index, i.message) for i in issues) == [
        (1, "'prompt' is empty"),
        (2, "'response' is empty"),
        (3, "'response' is empty"),
    ]


def test_duplicate_ignores_case_and_whitespace():
    df = make_df([("Hello  World", "Hi"), ("hello world", "hi"), ("other", "x")])
    issues = DuplicateCheck().run(df)
    assert [(i.record_index, i.message) for i in issues] == [(1, "Exact duplicate of record 0")]
    assert issues[0].severity == Severity.WARNING


def test_duplicate_flags_conflicting_responses():
    df = make_df([("q", "answer one"), ("q", "answer two"), ("q", "answer one")])
    messages = sorted((i.record_index, i.message) for i in DuplicateCheck().run(df))
    assert messages == [
        (0, "Prompt appears elsewhere with a different response"),
        (1, "Prompt appears elsewhere with a different response"),
        (2, "Exact duplicate of record 0"),
    ]


def test_length_outlier_flags_long_and_short():
    normal = " ".join(["word"] * 10)
    pairs = [(f"p{i}", normal) for i in range(10)] + [("long", " ".join(["w"] * 200)), ("short", "w")]
    issues = LengthOutlierCheck().run(make_df(pairs))
    flagged = {i.record_index: i.message for i in issues}
    assert set(flagged) == {10, 11}
    assert "unusually long" in flagged[10]
    assert "unusually short" in flagged[11]


def test_length_outlier_skips_small_datasets():
    pairs = [("a", "one"), ("b", " ".join(["w"] * 500))]
    assert LengthOutlierCheck().run(make_df(pairs)) == []


def test_find_pii_types():
    text = (
        "Mail a.b@test.io, call +91 98765 43210, card 4111 1111 1111 1111, "
        "aadhaar 2345 6789 0123, PAN ABCDE1234F, server 192.168.1.10"
    )
    assert sorted(t for t, _ in find_pii(text)) == ["aadhaar", "credit_card", "email", "ipv4", "pan", "phone"]


def test_card_number_requires_luhn():
    assert luhn_valid("4111111111111111")
    assert not luhn_valid("4111111111111112")
    assert find_pii("order 4111 1111 1111 1112") == []


def test_pii_messages_are_masked():
    df = make_df([("hi", "write to someone@example.com")])
    issues = PIICheck().run(df)
    assert len(issues) == 1
    assert "someone@example.com" not in issues[0].message
    assert issues[0].message == f"Possible email in response: {mask('someone@example.com')}"


def test_clean_text_has_no_pii():
    assert find_pii("Python 3.12 was released in 2023 and costs nothing.") == []


def test_validator_scores():
    df = make_df([("a", "b"), ("", "x"), ("c", "d"), ("c", "d")])
    report = DatasetValidator().validate(df)
    assert report.total_records == 4
    assert report.error_record_indexes == {1}
    assert report.valid_records == 3
    assert report.quality_score == 50.0  # records 1 (empty) and 3 (duplicate) are flagged
    assert report.issue_counts == {"empty_field": 1, "duplicate": 1}
