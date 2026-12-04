"""FastAPI application entry point."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from app import models  # noqa: F401  (registers tables on Base.metadata)
from app.checks import default_checks
from app.database import Base, engine
from app.routers import datasets, evaluation, guidelines

STATIC_DIR = Path(__file__).resolve().parent / "static"

TAGS = [
    {"name": "datasets", "description": "Upload a dataset to validate it, then browse its issues and records."},
    {"name": "evaluation", "description": "Score records with the LLM judge and compare it with human labels."},
    {"name": "quality control", "description": "Check single tasks against a project's guideline: PASS or FAIL."},
    {"name": "meta", "description": "Service health and the list of validation checks."},
]

# Top bar added to the Swagger page at /swagger.
SWAGGER_NAV = """
<nav class="dq-nav">
  <a class="dq-brand" href="/"><span class="dq-mark">DQ</span>Data Quality</a>
  <span class="dq-sep"></span>
  <a href="/">Dashboard</a>
  <a href="/docs">API docs</a>
  <a href="/swagger" class="active">Swagger</a>
  <a href="/openapi.json" target="_blank">openapi.json</a>
</nav>
"""


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    Base.metadata.create_all(engine)
    yield


app = FastAPI(
    title="LLM Data Quality & Evaluation API",
    description=(
        "Validate LLM training datasets, score them with an LLM judge, measure human-AI agreement "
        "and QC single tasks against a project's guidelines."
    ),
    version="1.0.0",
    lifespan=lifespan,
    openapi_tags=TAGS,
    docs_url=None,  # /docs is our own documentation page; Swagger UI lives at /swagger
)
app.include_router(datasets.router)
app.include_router(evaluation.router)
app.include_router(guidelines.router)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def dashboard() -> FileResponse:
    """The web dashboard."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/docs", include_in_schema=False)
def api_docs() -> FileResponse:
    """API reference page, built in the browser from /openapi.json (see static/docs.js)."""
    return FileResponse(STATIC_DIR / "docs.html")


@app.get("/swagger", include_in_schema=False)
def swagger_ui() -> HTMLResponse:
    """Swagger UI with the dashboard's black theme layered on top of the default styles."""
    page = get_swagger_ui_html(
        openapi_url=app.openapi_url,
        title=f"{app.title} · Swagger",
        swagger_favicon_url="/static/favicon.svg",
        swagger_ui_parameters={
            "syntaxHighlight": {"theme": "obsidian"},
            "docExpansion": "list",
            "defaultModelsExpandDepth": 0,
            "displayRequestDuration": True,
            "filter": True,
            "tryItOutEnabled": True,
        },
    )
    html = page.body.decode()
    html = html.replace("</head>", '<link rel="stylesheet" href="/static/docs-dark.css"></head>', 1)
    html = html.replace("<body>", f"<body>{SWAGGER_NAV}", 1)
    return HTMLResponse(html)


@app.get(
    "/health",
    summary="Health check",
    description='Returns `{"status": "ok"}` while the service is running.',
    tags=["meta"],
)
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/checks", summary="List validation checks", tags=["meta"])
def list_checks() -> list[dict[str, str]]:
    """Describe every validation check that runs on upload."""
    return [{"name": c.name, "severity": c.severity.value, "description": c.description} for c in default_checks()]
