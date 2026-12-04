"""Project guidelines and per-task quality control (QC)."""

from collections import Counter
from pathlib import PurePath

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.judge import JudgeError
from app.models import Guideline, QCResult
from app.qc import QCRules, Reviewer, build_reviewer, run_qc
from app.schemas import (
    GuidelineCreate,
    GuidelineOut,
    QCRequest,
    QCResultOut,
    QCResultPage,
    QCSummaryOut,
    RuleCount,
)

router = APIRouter(prefix="/guidelines", tags=["quality control"])

GUIDELINE_EXTENSIONS = (".md", ".txt")


def get_reviewer() -> Reviewer:
    return build_reviewer(get_settings())


def get_guideline_or_404(guideline_id: int, db: Session) -> Guideline:
    guideline = db.get(Guideline, guideline_id)
    if guideline is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Guideline {guideline_id} not found")
    return guideline


def save_guideline(db: Session, name: str, content: str, rules: QCRules) -> Guideline:
    guideline = Guideline(name=name, content=content, rules=rules.model_dump())
    db.add(guideline)
    db.commit()
    return guideline


@router.post("", summary="Create a guideline", response_model=GuidelineOut, status_code=status.HTTP_201_CREATED)
def create_guideline(body: GuidelineCreate, db: Session = Depends(get_db)) -> Guideline:
    """Create a project's guideline from pasted text, with optional machine-checkable rules."""
    return save_guideline(db, body.name, body.content, body.rules)


@router.post(
    "/upload", summary="Upload a guideline file", response_model=GuidelineOut, status_code=status.HTTP_201_CREATED
)
async def upload_guideline(
    file: UploadFile = File(..., description="Guideline document as .md or .txt"),
    name: str | None = Form(None),
    rules: str | None = Form(
        None, description='QCRules as JSON, e.g. {"min_words": 50, "banned_phrases": ["as an ai"]}'
    ),
    db: Session = Depends(get_db),
) -> Guideline:
    """Create a project's guideline from an uploaded document."""
    filename = file.filename or ""
    if PurePath(filename).suffix.lower() not in GUIDELINE_EXTENSIONS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Guideline must be one of {GUIDELINE_EXTENSIONS}")
    try:
        content = (await file.read()).decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Guideline is not valid UTF-8 text") from exc
    if not content.strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Guideline document is empty")

    try:
        parsed_rules = QCRules.model_validate_json(rules) if rules else QCRules()
    except ValidationError as exc:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, f"Invalid rules: {exc.errors(include_url=False)}"
        ) from exc

    return save_guideline(db, name or PurePath(filename).stem, content, parsed_rules)


@router.get(
    "",
    summary="List guidelines",
    description="All project guidelines, newest first.",
    response_model=list[GuidelineOut],
)
def list_guidelines(db: Session = Depends(get_db)) -> list[Guideline]:
    return list(db.scalars(select(Guideline).order_by(Guideline.created_at.desc())))


@router.get(
    "/{guideline_id}",
    summary="Get a guideline",
    description="One guideline with its document and machine-checkable rules.",
    response_model=GuidelineOut,
)
def get_guideline(guideline_id: int, db: Session = Depends(get_db)) -> Guideline:
    return get_guideline_or_404(guideline_id, db)


@router.delete(
    "/{guideline_id}",
    summary="Delete a guideline",
    description="Deletes the guideline and all of its QC results.",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_guideline(guideline_id: int, db: Session = Depends(get_db)) -> None:
    db.delete(get_guideline_or_404(guideline_id, db))
    db.commit()


@router.post("/{guideline_id}/qc", summary="QC a task", response_model=QCResultOut, status_code=status.HTTP_201_CREATED)
def qc_task(
    guideline_id: int,
    task: QCRequest,
    db: Session = Depends(get_db),
    reviewer: Reviewer = Depends(get_reviewer),
) -> QCResult:
    """Check one task against the project's guideline and rules, returning PASS or FAIL with reasons."""
    guideline = get_guideline_or_404(guideline_id, db)
    try:
        outcome = run_qc(guideline.content, QCRules(**guideline.rules), task.prompt, task.response, reviewer)
    except JudgeError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Reviewer failed: {exc}") from exc

    result = QCResult(
        guideline_id=guideline_id,
        task_id=task.task_id,
        prompt=task.prompt,
        response=task.response,
        verdict=outcome.verdict,
        score=outcome.score,
        violations=outcome.violations_as_dicts(),
        feedback=outcome.feedback,
        reviewer=outcome.reviewer,
    )
    db.add(result)
    db.commit()
    return result


@router.get(
    "/{guideline_id}/qc-results",
    summary="List QC results",
    description="QC history for this guideline, newest first. Filter by `verdict` or `task_id`.",
    response_model=QCResultPage,
)
def list_qc_results(
    guideline_id: int,
    verdict: str | None = Query(None, pattern="^(pass|fail)$"),
    task_id: str | None = None,
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
) -> QCResultPage:
    get_guideline_or_404(guideline_id, db)
    query = select(QCResult).where(QCResult.guideline_id == guideline_id)
    if verdict:
        query = query.where(QCResult.verdict == verdict)
    if task_id:
        query = query.where(QCResult.task_id == task_id)

    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.scalars(query.order_by(QCResult.id.desc()).limit(limit).offset(offset)).all()
    return QCResultPage(total=total or 0, items=[QCResultOut.model_validate(r) for r in rows])


@router.get("/{guideline_id}/qc-summary", summary="QC summary", response_model=QCSummaryOut)
def qc_summary(guideline_id: int, db: Session = Depends(get_db)) -> QCSummaryOut:
    """Pass rate and the rules taskers break most often, to show what to retrain them on."""
    get_guideline_or_404(guideline_id, db)
    results = db.execute(
        select(QCResult.verdict, QCResult.violations).where(QCResult.guideline_id == guideline_id)
    ).all()

    passed = sum(1 for verdict, _ in results if verdict == "pass")
    rule_counts = Counter(v["rule"] for _, violations in results for v in violations)
    return QCSummaryOut(
        guideline_id=guideline_id,
        total=len(results),
        passed=passed,
        failed=len(results) - passed,
        pass_rate=round(passed / len(results), 4) if results else None,
        top_violations=[RuleCount(rule=rule, count=count) for rule, count in rule_counts.most_common(10)],
    )
