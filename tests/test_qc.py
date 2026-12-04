import json
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.judge import JudgeError
from app.qc import (
    QC_INSTRUCTIONS,
    ClaudeReviewer,
    QCRules,
    Review,
    Reviewer,
    Violation,
    _GuidelineViolation,
    _QCVerdict,
    check_rules,
    run_qc,
)
from app.routers.guidelines import get_reviewer
from tests.conftest import GUIDELINE_DIR

GUIDELINE_TEXT = (GUIDELINE_DIR / "python_tutor_guidelines.md").read_text()
RULES = json.loads((GUIDELINE_DIR / "python_tutor_rules.json").read_text())
TASKS = {t["task_id"]: t for t in json.loads((GUIDELINE_DIR / "qc_tasks.json").read_text())}


class StubReviewer(Reviewer):
    name = "stub"

    def __init__(self, score: int = 5, violations: list[Violation] | None = None):
        self.score = score
        self.violations = violations or []

    def review(self, guideline: str, prompt: str, response: str) -> Review:
        return Review(self.score, self.violations, "stub feedback")


class FailingReviewer(Reviewer):
    name = "failing"

    def review(self, guideline: str, prompt: str, response: str) -> Review:
        raise JudgeError("Rate limited by the Anthropic API")


# --- rule checks ---------------------------------------------------------------------------------


def test_word_limits():
    rules = QCRules(min_words=3, max_words=5)
    assert [v.rule for v in check_rules("q", "one two", rules)] == ["min_words"]
    assert [v.rule for v in check_rules("q", "one two three four five six", rules)] == ["max_words"]
    assert check_rules("q", "one two three", rules) == []


def test_phrases_are_case_insensitive():
    rules = QCRules(banned_phrases=["As an AI"], required_phrases=["```python"])
    violations = check_rules("q", "as an ai, here you go", rules)
    assert [v.rule for v in violations] == ["banned_phrase", "required_phrase"]
    assert check_rules("q", "Here:\n```PYTHON\nprint(1)\n```", rules) == []


def test_generic_checks_also_apply():
    violations = check_rules("", "call 98765 43210", QCRules())
    assert {v.rule for v in violations} == {"empty_field", "pii"}
    assert all(v.source == "rule" for v in violations)


def test_rules_reject_inverted_word_range():
    with pytest.raises(ValidationError, match="min_words cannot be greater"):
        QCRules(min_words=10, max_words=5)


# --- verdict -------------------------------------------------------------------------------------


def test_clean_task_passes():
    outcome = run_qc("guide", QCRules(), "q", "a fine answer", StubReviewer(score=5))
    assert outcome.verdict == "pass"
    assert outcome.violations == []


def test_guideline_violation_fails_even_with_high_score():
    violation = Violation("guideline", "5.4", "Uses an emoji")
    outcome = run_qc("guide", QCRules(), "q", "answer", StubReviewer(score=5, violations=[violation]))
    assert outcome.verdict == "fail"
    assert outcome.violations == [violation]


def test_low_score_fails():
    outcome = run_qc("guide", QCRules(pass_score=4), "q", "answer", StubReviewer(score=3))
    assert outcome.verdict == "fail"
    assert [(v.source, v.rule) for v in outcome.violations] == [("score", "pass_score")]


def test_sample_tasks_with_offline_reviewer():
    from app.qc import HeuristicReviewer

    rules = QCRules(**RULES)
    verdicts = {
        task_id: run_qc(GUIDELINE_TEXT, rules, t["prompt"], t["response"], HeuristicReviewer())
        for task_id, t in TASKS.items()
    }
    assert verdicts["ATLAS-001"].verdict == "pass"
    assert {v.rule for v in verdicts["ATLAS-002"].violations} >= {"min_words", "banned_phrase", "required_phrase"}
    assert [v.rule for v in verdicts["ATLAS-003"].violations] == ["pii"]


# --- Claude reviewer -----------------------------------------------------------------------------


def test_claude_reviewer_caches_guideline_and_maps_violations():
    verdict = _QCVerdict(
        score=2,
        violations=[_GuidelineViolation(rule="5.2", issue="Says 'As an AI'")],
        feedback="Remove the self-reference.",
    )
    calls = []

    def parse(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(parsed_output=verdict, stop_reason="end_turn")

    client = SimpleNamespace(messages=SimpleNamespace(parse=parse))
    review = ClaudeReviewer(model="claude-opus-5-5", client=client).review(GUIDELINE_TEXT, "q", "a")

    assert review.score == 2
    assert review.violations == [Violation("guideline", "5.2", "Says 'As an AI'")]
    assert review.feedback == "Remove the self-reference."

    system = calls[0]["system"]
    assert system[0]["text"] == QC_INSTRUCTIONS
    assert GUIDELINE_TEXT in system[1]["text"]
    assert system[1]["cache_control"] == {"type": "ephemeral"}
    assert calls[0]["messages"][0]["content"] == "<prompt>\nq\n</prompt>\n\n<response>\na\n</response>"


# --- API -----------------------------------------------------------------------------------------


@pytest.fixture
def guideline(client) -> dict:
    response = client.post(
        "/guidelines/upload",
        files={"file": ("python_tutor_guidelines.md", GUIDELINE_TEXT.encode())},
        data={"rules": json.dumps(RULES)},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_upload_guideline(guideline):
    assert guideline["name"] == "python_tutor_guidelines"
    assert guideline["rules"]["banned_phrases"] == RULES["banned_phrases"]
    assert guideline["created_at"].endswith("Z")


def test_create_guideline_from_json(client):
    body = {"name": "Short answers", "content": "Answers must be short.", "rules": {"max_words": 20}}
    response = client.post("/guidelines", json=body)
    assert response.status_code == 201
    assert response.json()["rules"]["max_words"] == 20
    assert response.json()["rules"]["pass_score"] == 4


@pytest.mark.parametrize(
    ("filename", "content", "rules", "message"),
    [
        ("guide.pdf", b"text", None, "must be one of"),
        ("guide.md", b"   ", None, "empty"),
        ("guide.md", b"text", '{"min_words": 10, "max_words": 1}', "min_words cannot be greater"),
        ("guide.md", b"text", "not json", "Invalid rules"),
    ],
)
def test_upload_guideline_rejects_bad_input(client, filename, content, rules, message):
    data = {"rules": rules} if rules else {}
    response = client.post("/guidelines/upload", files={"file": (filename, content)}, data=data)
    assert response.status_code == 422
    assert message in response.json()["detail"]


def test_qc_pass_and_fail(client, guideline):
    url = f"/guidelines/{guideline['id']}/qc"

    passed = client.post(url, json=TASKS["ATLAS-001"])
    assert passed.status_code == 201
    assert passed.json()["verdict"] == "pass"
    assert passed.json()["task_id"] == "ATLAS-001"
    assert passed.json()["violations"] == []

    failed = client.post(url, json=TASKS["ATLAS-002"]).json()
    assert failed["verdict"] == "fail"
    rules = {v["rule"] for v in failed["violations"]}
    assert {"min_words", "banned_phrase", "required_phrase"} <= rules
    banned = next(v for v in failed["violations"] if v["rule"] == "banned_phrase")
    assert banned == {
        "source": "rule",
        "rule": "banned_phrase",
        "message": "Response contains banned phrase 'as an ai'",
    }


def test_qc_results_and_summary(client, guideline):
    base = f"/guidelines/{guideline['id']}"
    for task in TASKS.values():
        client.post(f"{base}/qc", json=task)

    failed = client.get(f"{base}/qc-results", params={"verdict": "fail"}).json()
    assert failed["total"] == 2
    assert {r["task_id"] for r in failed["items"]} == {"ATLAS-002", "ATLAS-003"}
    assert client.get(f"{base}/qc-results", params={"task_id": "ATLAS-001"}).json()["total"] == 1

    summary = client.get(f"{base}/qc-summary").json()
    assert summary["total"] == 3
    assert summary["passed"] == 1
    assert summary["failed"] == 2
    assert summary["pass_rate"] == round(1 / 3, 4)
    assert {"rule": "pii", "count": 1} in summary["top_violations"]


def test_qc_summary_with_no_results(client, guideline):
    summary = client.get(f"/guidelines/{guideline['id']}/qc-summary").json()
    assert summary["total"] == 0
    assert summary["pass_rate"] is None


def test_reviewer_failure_returns_502(client, guideline):
    from app.main import app

    app.dependency_overrides[get_reviewer] = FailingReviewer
    response = client.post(f"/guidelines/{guideline['id']}/qc", json=TASKS["ATLAS-001"])
    assert response.status_code == 502
    assert "Rate limited" in response.json()["detail"]


def test_missing_guideline_is_404(client):
    assert client.get("/guidelines/999").status_code == 404
    assert client.post("/guidelines/999/qc", json={"prompt": "q", "response": "a"}).status_code == 404
    assert client.get("/guidelines/999/qc-summary").status_code == 404


def test_delete_guideline_removes_results(client, guideline):
    base = f"/guidelines/{guideline['id']}"
    client.post(f"{base}/qc", json=TASKS["ATLAS-001"])
    assert client.delete(base).status_code == 204
    assert client.get(base).status_code == 404
    assert client.get("/guidelines").json() == []
