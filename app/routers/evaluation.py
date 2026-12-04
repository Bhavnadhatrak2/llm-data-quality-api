"""LLM-as-judge scoring, human labels and human-AI agreement."""

from collections import Counter
from statistics import mean

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.judge import MAX_SCORE, MIN_SCORE, Judge, JudgeError, build_judge
from app.metrics import cohen_kappa, mean_absolute_error, percent_agreement, spearman, within_one_agreement
from app.models import HumanLabel, Judgement, Record
from app.routers.datasets import get_dataset_or_404
from app.schemas import AgreementOut, HumanLabelIn, HumanLabelsIn, JudgementOut, JudgeRequest, JudgeRunOut

router = APIRouter(prefix="/datasets/{dataset_id}", tags=["evaluation"])


def get_judge() -> Judge:
    return build_judge(get_settings())


@router.post("/judge", summary="Run the LLM judge", response_model=JudgeRunOut)
def run_judge(
    dataset_id: int,
    request: JudgeRequest | None = None,
    db: Session = Depends(get_db),
    judge: Judge = Depends(get_judge),
) -> JudgeRunOut:
    """Score valid records that this judge model hasn't scored yet."""
    get_dataset_or_404(dataset_id, db)
    limit = (request or JudgeRequest()).limit

    already_judged = select(Judgement.record_index).where(
        Judgement.dataset_id == dataset_id, Judgement.judge_model == judge.model_name
    )
    pending = db.scalars(
        select(Record)
        .where(Record.dataset_id == dataset_id, Record.is_valid, Record.record_index.not_in(already_judged))
        .order_by(Record.record_index)
        .limit(limit)
    ).all()

    judgements, failed = [], []
    for record in pending:
        try:
            result = judge.score(record.prompt or "", record.response or "")
        except JudgeError:
            failed.append(record.record_index)
            continue
        judgements.append(
            Judgement(
                dataset_id=dataset_id,
                record_index=record.record_index,
                judge_model=judge.model_name,
                score=result.score,
                reasoning=result.reasoning,
            )
        )
    db.add_all(judgements)
    db.commit()

    scores = [j.score for j in judgements]
    return JudgeRunOut(
        judge_model=judge.model_name,
        judged=len(judgements),
        failed=failed,
        mean_score=round(mean(scores), 3) if scores else None,
        score_distribution=dict(sorted(Counter(scores).items())),
        judgements=[JudgementOut.model_validate(j) for j in judgements],
    )


@router.get(
    "/judgements",
    summary="List judge scores",
    description="Stored 1–5 judge scores with the judge's reasoning. Filter by `judge_model`.",
    response_model=list[JudgementOut],
)
def list_judgements(
    dataset_id: int,
    judge_model: str | None = None,
    db: Session = Depends(get_db),
) -> list[JudgementOut]:
    get_dataset_or_404(dataset_id, db)
    query = select(Judgement).where(Judgement.dataset_id == dataset_id)
    if judge_model:
        query = query.where(Judgement.judge_model == judge_model)
    rows = db.scalars(query.order_by(Judgement.record_index)).all()
    return [JudgementOut.model_validate(r) for r in rows]


@router.put("/human-labels", summary="Save human scores", status_code=status.HTTP_204_NO_CONTENT)
def upsert_human_labels(dataset_id: int, body: HumanLabelsIn, db: Session = Depends(get_db)) -> None:
    """Store human quality scores (1-5); re-sending a record index overwrites its score."""
    get_dataset_or_404(dataset_id, db)
    indexes = [label.record_index for label in body.labels]
    known = set(
        db.scalars(select(Record.record_index).where(Record.dataset_id == dataset_id, Record.record_index.in_(indexes)))
    )
    unknown = sorted(set(indexes) - known)
    if unknown:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown record indexes: {unknown}")

    existing_rows = db.scalars(
        select(HumanLabel).where(HumanLabel.dataset_id == dataset_id, HumanLabel.record_index.in_(indexes))
    )
    existing = {h.record_index: h for h in existing_rows}
    for label in body.labels:
        if label.record_index in existing:
            existing[label.record_index].score = label.score
        else:
            row = HumanLabel(dataset_id=dataset_id, record_index=label.record_index, score=label.score)
            db.add(row)
            existing[label.record_index] = row
    db.commit()


@router.get(
    "/human-labels",
    summary="List human scores",
    description="The human 1–5 scores stored for this dataset.",
    response_model=list[HumanLabelIn],
)
def list_human_labels(dataset_id: int, db: Session = Depends(get_db)) -> list[HumanLabelIn]:
    get_dataset_or_404(dataset_id, db)
    rows = db.scalars(select(HumanLabel).where(HumanLabel.dataset_id == dataset_id).order_by(HumanLabel.record_index))
    return [HumanLabelIn(record_index=r.record_index, score=r.score) for r in rows]


@router.get("/agreement", summary="Human vs judge agreement", response_model=AgreementOut)
def agreement(
    dataset_id: int,
    judge_model: str | None = Query(None, description="Defaults to the configured judge"),
    db: Session = Depends(get_db),
    judge: Judge = Depends(get_judge),
) -> AgreementOut:
    """Compare human labels with judge scores on the records that have both."""
    get_dataset_or_404(dataset_id, db)
    model = judge_model or judge.model_name
    pairs = db.execute(
        select(HumanLabel.score, Judgement.score)
        .join(
            Judgement,
            (Judgement.dataset_id == HumanLabel.dataset_id) & (Judgement.record_index == HumanLabel.record_index),
        )
        .where(HumanLabel.dataset_id == dataset_id, Judgement.judge_model == model)
    ).all()
    if not pairs:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"No records have both a human label and a '{model}' judgement")

    human = [h for h, _ in pairs]
    ai = [a for _, a in pairs]
    labels = range(MIN_SCORE, MAX_SCORE + 1)
    rho = spearman(human, ai)
    return AgreementOut(
        judge_model=model,
        paired_records=len(pairs),
        exact_agreement=round(percent_agreement(human, ai), 4),
        within_one_agreement=round(within_one_agreement(human, ai), 4),
        mean_absolute_error=round(mean_absolute_error(human, ai), 4),
        cohen_kappa=round(cohen_kappa(human, ai, labels), 4),
        quadratic_weighted_kappa=round(cohen_kappa(human, ai, labels, weights="quadratic"), 4),
        spearman=round(rho, 4) if rho is not None else None,
    )
