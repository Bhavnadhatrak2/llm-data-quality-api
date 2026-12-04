"""Request and response models for the API."""

from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.judge import MAX_SCORE, MIN_SCORE
from app.qc import QCRules


def _assume_utc(value: datetime) -> datetime:
    # SQLite drops timezone info on read; timestamps are always stored in UTC.
    return value if value.tzinfo else value.replace(tzinfo=UTC)


UTCDatetime = Annotated[datetime, AfterValidator(_assume_utc)]


class DatasetSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    filename: str
    created_at: UTCDatetime
    total_records: int
    valid_records: int
    quality_score: float = Field(description="Percentage of records with no issues")
    issue_counts: dict[str, int] = Field(default_factory=dict)


class IssueOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    record_index: int
    check: str
    severity: str
    message: str


class IssuePage(BaseModel):
    total: int
    items: list[IssueOut]


class RecordOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    record_index: int
    prompt: str | None
    response: str | None
    is_valid: bool


class RecordPage(BaseModel):
    total: int
    items: list[RecordOut]


class JudgeRequest(BaseModel):
    limit: int = Field(20, ge=1, le=500, description="Maximum number of unjudged valid records to score")


class JudgementOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    record_index: int
    judge_model: str
    score: int
    reasoning: str


class JudgeRunOut(BaseModel):
    judge_model: str
    judged: int
    failed: list[int] = Field(description="Record indexes the judge could not score")
    mean_score: float | None
    score_distribution: dict[int, int]
    judgements: list[JudgementOut]


class HumanLabelIn(BaseModel):
    record_index: int
    score: int = Field(ge=MIN_SCORE, le=MAX_SCORE)


class HumanLabelsIn(BaseModel):
    labels: list[HumanLabelIn] = Field(min_length=1)


class AgreementOut(BaseModel):
    judge_model: str
    paired_records: int
    exact_agreement: float
    within_one_agreement: float
    mean_absolute_error: float
    cohen_kappa: float
    quadratic_weighted_kappa: float
    spearman: float | None


class GuidelineCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    content: str = Field(min_length=1, description="The project's guideline document")
    rules: QCRules = Field(default_factory=QCRules)


class GuidelineOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    content: str
    rules: QCRules
    created_at: UTCDatetime


class QCRequest(BaseModel):
    task_id: str | None = Field(None, max_length=255, description="Your own task ID, for tracking")
    prompt: str
    response: str


class ViolationOut(BaseModel):
    source: Literal["rule", "guideline", "score"]
    rule: str
    message: str


class QCResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    guideline_id: int
    task_id: str | None
    verdict: Literal["pass", "fail"]
    score: int
    violations: list[ViolationOut]
    feedback: str
    reviewer: str
    created_at: UTCDatetime


class QCResultPage(BaseModel):
    total: int
    items: list[QCResultOut]


class RuleCount(BaseModel):
    rule: str
    count: int


class QCSummaryOut(BaseModel):
    guideline_id: int
    total: int
    passed: int
    failed: int
    pass_rate: float | None
    top_violations: list[RuleCount]
