# LLM Data Quality & Evaluation API

![CI](https://github.com/Bhavnadhatrak2/llm-data-quality-api/actions/workflows/ci.yml/badge.svg)
![Python](https://img.shields.io/badge/python-3.11%20%7C%203.12-blue)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688)

A FastAPI service that checks **LLM fine-tuning datasets** (SFT / RLHF prompt–response pairs) before they reach training. It finds broken, duplicate, empty, outlier and PII-containing records, scores the clean ones with an **LLM-as-judge**, and measures how closely that judge agrees with **human reviewers**.

It also does **guideline-based QC**: a project lead uploads the project's guideline document and rules, a tasker pastes a finished task, and the API returns **PASS or FAIL**, listing which guideline was broken and what to fix.

> **Why it exists:** bad training data shows up as bad model behaviour, so it's cheapest to catch it before training. While working on LLM post-training projects, I saw that most dataset problems repeat (duplicates, empty answers, leaked emails and phone numbers, contradictory answers to the same prompt) and can be caught automatically. That leaves human reviewers more time for the judgement calls that need a person.

---

## Features

| Area | What it does |
|---|---|
| **Ingestion** | Upload `.jsonl`, `.json` (array) or `.csv`. Custom field names (e.g. `instruction` / `output`). A bad line never fails the whole upload; it's reported as an issue instead. |
| **Validation checks** | `malformed` · `empty_field` · `duplicate` (exact + *conflicting* answers to the same prompt) · `length_outlier` (IQR rule) · `pii` (email, phone, card number with Luhn check, Aadhaar, PAN, IPv4) |
| **Reporting** | Quality score, count of training-safe records, issue counts per check, filterable and paginated issue list. PII is **masked** in reports. |
| **LLM-as-judge** | Rubric-based 1–5 scoring of valid records. Use the offline `heuristic` judge (no key needed) or the `claude` judge, which returns structured output checked against a Pydantic schema. Records are judged only once per judge model. |
| **Human–AI agreement** | Store human labels and compare them with judge scores: exact and within-one agreement, MAE, Cohen's κ, **quadratic-weighted κ**, Spearman ρ. |
| **Web dashboard** | Dark-themed single-page UI at `/`: drag-and-drop upload, animated quality report, clickable issue breakdown, record browser with 1–5 human scoring, AI-judge histogram and plain-language agreement metrics, and a guideline QC workspace. Plain HTML/CSS/JS served by FastAPI, with no build step. |
| **API reference** | Custom docs page at `/docs`, generated from `openapi.json`: searchable endpoint list, field tables with types and limits, example responses, cURL / Python / JavaScript samples and a live **Try it** console. Swagger UI (same black theme) stays at `/swagger`. |
| **Guideline QC** | Upload a project's guideline document (`.md` / `.txt`) with machine-checkable rules (word limits, banned and required phrases, pass score). QC any single task to get **PASS / FAIL**, the score, each broken rule or guideline section, and feedback for the tasker. A summary shows the pass rate and the rules taskers break most often. |
| **Engineering** | Modular object-oriented check design, SQLAlchemy 2.0 + SQLite, 70 Pytest tests (97% coverage), Ruff, Docker, GitHub Actions CI. |

## Architecture

```mermaid
flowchart LR
    U[Client] -->|upload file| API[FastAPI routers]
    API --> L[Loader<br/>JSONL / JSON / CSV → DataFrame]
    L --> V[DatasetValidator]
    V --> C1[MalformedRecordCheck]
    V --> C2[EmptyFieldCheck]
    V --> C3[DuplicateCheck]
    V --> C4[LengthOutlierCheck]
    V --> C5[PIICheck]
    V -->|issues + scores| DB[(SQLite via SQLAlchemy)]
    API -->|/judge| J{Judge}
    J --> H[HeuristicJudge]
    J --> CL[ClaudeJudge]
    J --> DB
    API -->|/agreement| M[metrics.py<br/>κ, weighted κ, Spearman]
    M --> DB
    API -->|/guidelines/id/qc| Q[run_qc]
    Q --> R1[Rule checks<br/>words, phrases, empty, PII]
    Q --> R2{Reviewer<br/>reads guideline}
    Q -->|PASS / FAIL| DB
```

Every check is a subclass of one abstract `Check` class with a single `run(df) -> list[Issue]` method, so adding a new check (for example toxicity or language detection) means writing one class and registering it in `default_checks()`.

```
app/
├── main.py            # FastAPI app, dashboard at /, /health, /checks
├── static/            # dashboard (index.html, app.js), API reference (docs.html, docs.js), shared styles.css
├── config.py          # settings from environment variables
├── database.py        # engine, session, get_db dependency
├── models.py          # ORM: Dataset, Record, IssueRow, Judgement, HumanLabel
├── schemas.py         # Pydantic request/response models
├── loader.py          # file parsing → normalised DataFrame
├── validator.py       # runs checks, builds ValidationReport
├── judge.py           # Judge interface, HeuristicJudge, ClaudeJudge
├── metrics.py         # agreement metrics (NumPy)
├── qc.py              # guideline QC: rules, reviewers, PASS/FAIL verdict
├── checks/            # one module per check family
└── routers/           # datasets.py, evaluation.py, guidelines.py
```

## Quick start

### Local

```bash
git clone https://github.com/Bhavnadhatrak2/llm-data-quality-api.git
cd llm-data-quality-api
make install          # creates .venv and installs dependencies
make run              # dashboard: http://localhost:8000  ·  API reference: /docs  ·  Swagger: /swagger
```

### Docker

```bash
docker compose up --build
```

The dashboard is at **http://localhost:8000** and the interactive API docs are at **http://localhost:8000/docs**.

### Using Claude as the judge (optional)

```bash
cp .env.example .env
# set JUDGE_PROVIDER=claude and ANTHROPIC_API_KEY=...
```

## Walkthrough with the sample dataset

`sample_data/sft_sample.jsonl` has 16 records with known problems planted in them.

```bash
curl -F file=@sample_data/sft_sample.jsonl localhost:8000/datasets
```

```json
{
  "id": 1,
  "total_records": 16,
  "valid_records": 11,
  "quality_score": 37.5,
  "issue_counts": { "duplicate": 3, "empty_field": 1, "length_outlier": 2, "malformed": 2, "pii": 2 }
}
```

```bash
# Inspect issues (filter by check or severity, paginate with limit/offset)
curl "localhost:8000/datasets/1/issues?check=pii"
# → "Possible email in response: p*********************om"
# → "Possible phone in prompt: 9********10"

# Score valid records with the judge
curl -X POST localhost:8000/datasets/1/judge -H 'content-type: application/json' -d '{"limit": 50}'

# Add human labels, then measure agreement
curl -X PUT localhost:8000/datasets/1/human-labels -H 'content-type: application/json' \
     -d '{"labels": [{"record_index": 0, "score": 5}, {"record_index": 1, "score": 4}]}'
curl localhost:8000/datasets/1/agreement
```

## Guideline QC walkthrough

`sample_data/guidelines/` has a made-up project guideline (*Project Atlas: Python Tutor*), its rules and three sample tasks.

```bash
# 1. Project lead uploads the guideline and its rules
curl -F file=@sample_data/guidelines/python_tutor_guidelines.md \
     -F "rules=$(cat sample_data/guidelines/python_tutor_rules.json)" \
     localhost:8000/guidelines/upload

# 2. A tasker submits a task for QC
curl -X POST localhost:8000/guidelines/1/qc -H 'content-type: application/json' -d '{
  "task_id": "ATLAS-002",
  "prompt": "How do I reverse a list in Python?",
  "response": "As an AI, I think you should use numbers[::-1] to reverse the list."
}'
```

```json
{
  "task_id": "ATLAS-002",
  "verdict": "fail",
  "score": 3,
  "violations": [
    {"source": "rule", "rule": "min_words", "message": "Response has 13 words; minimum is 60"},
    {"source": "rule", "rule": "banned_phrase", "message": "Response contains banned phrase 'as an ai'"},
    {"source": "rule", "rule": "required_phrase", "message": "Response is missing required text '```python'"},
    {"source": "score", "rule": "pass_score", "message": "Quality score 3 is below the pass score 4"}
  ],
  "feedback": "..."
}
```

```bash
# 3. Lead checks the pass rate and the most-broken rules
curl localhost:8000/guidelines/1/qc-summary
```

A task **passes only if** it breaks no rule check, the reviewer reports no guideline violation, and its score is at least `pass_score`.

| Reviewer | Rule checks | Reads the guideline document | Needs API key |
|---|---|---|---|
| `heuristic` (default) | ✅ | ❌ (scores general quality only) | No |
| `claude` (`JUDGE_PROVIDER=claude`) | ✅ | ✅ cites the broken section, e.g. *"5.2: says 'As an AI'"* | Yes |

With the Claude reviewer, the guideline document is sent as a cached system-prompt block. Every task in a project uses the same guideline, so repeated QC requests reuse the cache instead of paying for the full document each time.

## API reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Liveness check |
| `GET` | `/checks` | Lists the validation checks and their severities |
| `POST` | `/datasets` | Upload and validate a dataset (`file`, optional `name`, `prompt_field`, `response_field`) |
| `GET` | `/datasets` | Lists datasets with their summaries |
| `GET` | `/datasets/{id}` | Dataset summary |
| `GET` | `/datasets/{id}/issues` | Issues, filterable by `check` and `severity`, paginated |
| `GET` | `/datasets/{id}/records` | Stored prompt/response text, filterable by `valid`, paginated |
| `DELETE` | `/datasets/{id}` | Deletes a dataset and everything linked to it |
| `POST` | `/datasets/{id}/judge` | Scores unjudged valid records (`limit`) |
| `GET` | `/datasets/{id}/judgements` | Stored judge scores |
| `PUT` | `/datasets/{id}/human-labels` | Adds or updates human 1–5 scores |
| `GET` | `/datasets/{id}/human-labels` | Stored human scores |
| `GET` | `/datasets/{id}/agreement` | Human vs judge agreement metrics |
| `POST` | `/guidelines` | Creates a guideline from JSON (`name`, `content`, `rules`) |
| `POST` | `/guidelines/upload` | Creates a guideline from a `.md` / `.txt` file plus `rules` JSON |
| `GET` | `/guidelines` · `/guidelines/{id}` | Lists guidelines / gets one |
| `DELETE` | `/guidelines/{id}` | Deletes a guideline and its QC results |
| `POST` | `/guidelines/{id}/qc` | QCs one task, returning **PASS / FAIL**, score, violations and feedback |
| `GET` | `/guidelines/{id}/qc-results` | QC history, filterable by `verdict` and `task_id` |
| `GET` | `/guidelines/{id}/qc-summary` | Pass rate and the most-broken rules |

## Design decisions

- **Errors vs warnings.** `error` means the record must not go to training (malformed, empty, PII). `warning` means a human should look (duplicates, length outliers). `valid_records` counts records with no errors; `quality_score` is the share with no issues at all.
- **Partial failure is normal.** One bad line in a 100k-line file shouldn't reject the whole upload, so the loader keeps going and records a `parse_error` for that line.
- **Conflicting duplicates.** The same prompt with two different answers gives the model contradictory targets. That is often worse than an exact duplicate, so it's reported separately.
- **Quadratic-weighted kappa.** Scores are ordinal: a judge giving 4 where a human gave 5 is much closer than giving 1. Plain agreement and unweighted κ treat both as equally wrong, so weighted κ is reported too.
- **The judge is swappable.** `Judge` is an abstract class. Tests and CI use the deterministic `HeuristicJudge`, so they need no network or API key. `ClaudeJudge` is tested with a fake client.
- **QC rules vs guideline review.** Rules that a program can check exactly (word counts, banned phrases) never go to the LLM: they're free, instant and never wrong. The LLM handles what needs judgement ("is the tone warm?", "is the code correct?"). Any violation from either side fails the task, so one strict rule set is applied to every tasker.
- **PII masking.** Reports never repeat the full PII value. Otherwise the quality report would itself leak the data.

## Testing

```bash
make test    # 70 tests, ~97% coverage
make lint
```

## Roadmap

- Batch QC of a whole uploaded dataset against a guideline
- PDF / DOCX guideline upload
- Near-duplicate detection with MinHash / embeddings
- Background jobs for large files and batch judging
- Multi-turn chat format (`messages: [...]`) support
- Export a cleaned dataset with failing records removed
- PostgreSQL support and Alembic migrations

## License

MIT
