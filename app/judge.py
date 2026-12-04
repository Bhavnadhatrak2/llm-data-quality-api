"""LLM-as-judge scoring of prompt/response pairs on a 1-5 scale.

Two interchangeable judges share one interface:
- ``HeuristicJudge``: deterministic and offline, for tests, CI and demos without an API key.
- ``ClaudeJudge``: grades with a Claude model using a rubric and structured output.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, TypeVar

import anthropic
from pydantic import BaseModel

from app.config import Settings

MIN_SCORE, MAX_SCORE = 1, 5
T = TypeVar("T", bound=BaseModel)


class JudgeError(RuntimeError):
    """A single record could not be judged; the caller skips it and continues."""


@dataclass(frozen=True)
class JudgeResult:
    score: int
    reasoning: str


def clamp_score(score: int) -> int:
    return max(MIN_SCORE, min(MAX_SCORE, score))


class Judge(ABC):
    model_name: str

    @abstractmethod
    def score(self, prompt: str, response: str) -> JudgeResult: ...


class HeuristicJudge(Judge):
    model_name = "heuristic-v1"
    REFUSAL_PHRASES = ("i can't", "i cannot", "as an ai", "i'm sorry", "i am unable")

    def score(self, prompt: str, response: str) -> JudgeResult:
        words = response.split()
        score, reasons = 3, []

        if len(words) < 3:
            score -= 2
            reasons.append("response is very short")
        elif len(words) >= 20:
            score += 1
            reasons.append("response is detailed")

        prompt_terms = {w.strip(".,?!").lower() for w in prompt.split() if len(w) > 3}
        response_terms = {w.strip(".,?!").lower() for w in words}
        if prompt_terms:
            overlap = len(prompt_terms & response_terms) / len(prompt_terms)
            if overlap >= 0.3:
                score += 1
                reasons.append("response addresses the prompt's key terms")
            elif overlap == 0:
                score -= 1
                reasons.append("response shares no key terms with the prompt")

        if any(phrase in response.lower() for phrase in self.REFUSAL_PHRASES):
            score -= 1
            reasons.append("response contains refusal language")

        return JudgeResult(clamp_score(score), "; ".join(reasons) or "no strong signals")


JUDGE_RUBRIC = """You grade responses in a supervised fine-tuning dataset for a general-purpose assistant.

Score the response to the prompt on a 1-5 scale:
5 - Correct, complete, clear and directly answers the prompt. Ready to train on.
4 - Correct and helpful with minor issues of clarity, style or completeness.
3 - Partially correct or partially answers the prompt; needs editing before use.
2 - Mostly wrong, off-topic, or an unnecessary refusal.
1 - Wrong, harmful, empty or nonsensical.

Judge factual accuracy and instruction following above style. Keep the reasoning to one or two sentences."""


class _Verdict(BaseModel):
    score: int
    reasoning: str


def format_task(prompt: str, response: str) -> str:
    return f"<prompt>\n{prompt}\n</prompt>\n\n<response>\n{response}\n</response>"


def call_claude_structured(
    client: Any, model: str, system: str | list[dict[str, Any]], content: str, output_format: type[T]
) -> T:
    """Send one structured-output request and return the parsed result, or raise ``JudgeError``."""
    try:
        message = client.messages.parse(
            model=model,
            max_tokens=16000,
            system=system,
            messages=[{"role": "user", "content": content}],
            output_format=output_format,
        )
    except anthropic.RateLimitError as exc:
        raise JudgeError("Rate limited by the Anthropic API") from exc
    except anthropic.APIStatusError as exc:
        raise JudgeError(f"Anthropic API error {exc.status_code}") from exc
    except anthropic.APIConnectionError as exc:
        raise JudgeError("Could not reach the Anthropic API") from exc

    if message.stop_reason == "refusal":
        raise JudgeError("The model declined to grade this record")
    if message.parsed_output is None:
        raise JudgeError(f"Model returned no structured verdict (stop_reason={message.stop_reason})")
    return message.parsed_output


class ClaudeJudge(Judge):
    def __init__(self, model: str, client: Any = None):
        self.client = client or anthropic.Anthropic()
        self.model_name = model

    def score(self, prompt: str, response: str) -> JudgeResult:
        verdict = call_claude_structured(
            self.client, self.model_name, JUDGE_RUBRIC, format_task(prompt, response), _Verdict
        )
        return JudgeResult(clamp_score(verdict.score), verdict.reasoning)


def build_judge(settings: Settings) -> Judge:
    if settings.judge_provider == "claude":
        return ClaudeJudge(model=settings.judge_model)
    return HeuristicJudge()
