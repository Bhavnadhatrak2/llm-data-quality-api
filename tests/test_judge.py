from types import SimpleNamespace

import pytest

from app.config import Settings
from app.judge import ClaudeJudge, HeuristicJudge, JudgeError, _Verdict, build_judge


def test_heuristic_scores_stay_in_range():
    judge = HeuristicJudge()
    for prompt, response in [("q", ""), ("Explain Docker containers", "x " * 100), ("hi", "I'm sorry, I cannot")]:
        assert 1 <= judge.score(prompt, response).score <= 5


def test_heuristic_prefers_relevant_detailed_answers():
    judge = HeuristicJudge()
    prompt = "Explain what Docker containers are used for"
    good = judge.score(prompt, "Docker containers package an application with its dependencies so it is used " * 2)
    bad = judge.score(prompt, "I'm sorry, I cannot help.")
    assert good.score > bad.score
    assert "refusal" in bad.reasoning


class FakeMessages:
    def __init__(self, result):
        self.result = result
        self.calls = []

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        return self.result


def fake_client(parsed_output, stop_reason="end_turn"):
    return SimpleNamespace(messages=FakeMessages(SimpleNamespace(parsed_output=parsed_output, stop_reason=stop_reason)))


def test_claude_judge_parses_and_clamps_verdict():
    client = fake_client(_Verdict(score=9, reasoning="excellent"))
    result = ClaudeJudge(model="claude-opus-5-5", client=client).score("What is 2+2?", "4")

    assert result.score == 5
    assert result.reasoning == "excellent"
    call = client.messages.calls[0]
    assert call["model"] == "claude-opus-5-5"
    assert call["output_format"] is _Verdict
    assert "<prompt>\nWhat is 2+2?\n</prompt>" in call["messages"][0]["content"]


def test_claude_judge_raises_on_refusal():
    client = fake_client(None, stop_reason="refusal")
    with pytest.raises(JudgeError, match="declined"):
        ClaudeJudge(model="claude-opus-5-5", client=client).score("q", "a")


def test_build_judge_defaults_to_heuristic():
    assert isinstance(build_judge(Settings(judge_provider="heuristic")), HeuristicJudge)
