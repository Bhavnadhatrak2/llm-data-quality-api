from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.judge import HeuristicJudge
from app.main import app
from app.qc import HeuristicReviewer
from app.routers.evaluation import get_judge
from app.routers.guidelines import get_reviewer

SAMPLE_DIR = Path(__file__).resolve().parent.parent / "sample_data"
SAMPLE_PATH = SAMPLE_DIR / "sft_sample.jsonl"
GUIDELINE_DIR = SAMPLE_DIR / "guidelines"


@pytest.fixture
def client() -> Iterator[TestClient]:
    # One shared in-memory database per test, isolated from the real data file.
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    def override_get_db() -> Iterator[Session]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_judge] = HeuristicJudge
    app.dependency_overrides[get_reviewer] = HeuristicReviewer
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def sample_bytes() -> bytes:
    return SAMPLE_PATH.read_bytes()


@pytest.fixture
def uploaded(client: TestClient, sample_bytes: bytes) -> dict:
    response = client.post("/datasets", files={"file": ("sft_sample.jsonl", sample_bytes)})
    assert response.status_code == 201, response.text
    return response.json()
