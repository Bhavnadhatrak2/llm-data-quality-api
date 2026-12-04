.PHONY: install run test lint format docker

install:
	@if command -v uv >/dev/null 2>&1; then \
		uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r requirements-dev.txt; \
	else \
		python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt; \
	fi

run:
	.venv/bin/uvicorn app.main:app --reload

test:
	.venv/bin/pytest --cov=app --cov-report=term-missing

lint:
	.venv/bin/ruff check . && .venv/bin/ruff format --check .

format:
	.venv/bin/ruff check --fix . && .venv/bin/ruff format .

docker:
	docker compose up --build
