"""Upload, inspect and delete datasets."""

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.loader import DatasetFormatError, load_dataset
from app.models import Dataset, IssueRow, Record
from app.schemas import DatasetSummary, IssueOut, IssuePage, RecordOut, RecordPage
from app.validator import DatasetValidator

router = APIRouter(prefix="/datasets", tags=["datasets"])


def get_dataset_or_404(dataset_id: int, db: Session) -> Dataset:
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Dataset {dataset_id} not found")
    return dataset


def to_summary(db: Session, dataset: Dataset) -> DatasetSummary:
    counts = db.execute(
        select(IssueRow.check, func.count()).where(IssueRow.dataset_id == dataset.id).group_by(IssueRow.check)
    ).all()
    summary = DatasetSummary.model_validate(dataset)
    summary.issue_counts = {check: count for check, count in counts}
    return summary


@router.post(
    "",
    summary="Upload a dataset",
    description=(
        "Upload a `.jsonl`, `.json` (array) or `.csv` file. Every record runs through all validation checks "
        "and the report is stored. A broken line never fails the upload: it is reported as a `malformed` "
        "issue instead."
    ),
    response_model=DatasetSummary,
    status_code=status.HTTP_201_CREATED,
)
async def upload_dataset(
    file: UploadFile = File(..., description="JSONL, JSON array or CSV file"),
    name: str | None = Form(None),
    prompt_field: str = Form("prompt"),
    response_field: str = Form("response"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DatasetSummary:
    content = await file.read()
    if len(content) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"File exceeds {settings.max_upload_mb} MB")

    filename = file.filename or ""
    try:
        df = load_dataset(content, filename, prompt_field, response_field)
    except DatasetFormatError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc

    report = DatasetValidator().validate(df)
    invalid = report.error_record_indexes

    dataset = Dataset(
        name=name or filename,
        filename=filename,
        total_records=report.total_records,
        valid_records=report.valid_records,
        quality_score=report.quality_score,
    )
    dataset.records = [
        Record(
            record_index=row.record_index,
            prompt=row.prompt,
            response=row.response,
            is_valid=row.record_index not in invalid,
        )
        for row in df.itertuples()
    ]
    dataset.issues = [
        IssueRow(record_index=i.record_index, check=i.check, severity=i.severity.value, message=i.message)
        for i in report.issues
    ]
    db.add(dataset)
    db.commit()
    return to_summary(db, dataset)


@router.get(
    "",
    summary="List datasets",
    description="All uploaded datasets, newest first, each with its quality summary.",
    response_model=list[DatasetSummary],
)
def list_datasets(db: Session = Depends(get_db)) -> list[DatasetSummary]:
    datasets = db.scalars(select(Dataset).order_by(Dataset.created_at.desc())).all()
    return [to_summary(db, d) for d in datasets]


@router.get(
    "/{dataset_id}",
    summary="Get a dataset",
    description="The quality summary of one dataset: record counts, quality score and issue counts per check.",
    response_model=DatasetSummary,
)
def get_dataset(dataset_id: int, db: Session = Depends(get_db)) -> DatasetSummary:
    return to_summary(db, get_dataset_or_404(dataset_id, db))


@router.get(
    "/{dataset_id}/issues",
    summary="List issues",
    description=(
        "Every problem found in the dataset, ordered by record. Filter by `check` or `severity`, "
        "paginate with `limit` and `offset`. PII is masked in messages."
    ),
    response_model=IssuePage,
)
def list_issues(
    dataset_id: int,
    check: str | None = Query(None, description="Filter by check name, e.g. pii"),
    severity: str | None = Query(None, pattern="^(error|warning)$"),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
) -> IssuePage:
    get_dataset_or_404(dataset_id, db)
    query = select(IssueRow).where(IssueRow.dataset_id == dataset_id)
    if check:
        query = query.where(IssueRow.check == check)
    if severity:
        query = query.where(IssueRow.severity == severity)

    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.scalars(query.order_by(IssueRow.record_index, IssueRow.id).limit(limit).offset(offset)).all()
    return IssuePage(total=total or 0, items=[IssueOut.model_validate(r) for r in rows])


@router.get("/{dataset_id}/records", summary="List records", response_model=RecordPage)
def list_records(
    dataset_id: int,
    valid: bool | None = Query(None, description="Only valid (true) or only invalid (false) records"),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
) -> RecordPage:
    """The stored prompt/response text of each record, for reviewing and labelling."""
    get_dataset_or_404(dataset_id, db)
    query = select(Record).where(Record.dataset_id == dataset_id)
    if valid is not None:
        query = query.where(Record.is_valid == valid)

    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.scalars(query.order_by(Record.record_index).limit(limit).offset(offset)).all()
    return RecordPage(total=total or 0, items=[RecordOut.model_validate(r) for r in rows])


@router.delete(
    "/{dataset_id}",
    summary="Delete a dataset",
    description="Deletes the dataset together with its records, issues, judge scores and human labels.",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_dataset(dataset_id: int, db: Session = Depends(get_db)) -> None:
    db.delete(get_dataset_or_404(dataset_id, db))
    db.commit()
