"""Application settings, read from environment variables."""

import os
from dataclasses import dataclass, field
from functools import lru_cache


def _env(name: str, default: str) -> str:
    return os.getenv(name, default)


@dataclass(frozen=True)
class Settings:
    database_url: str = field(default_factory=lambda: _env("DATABASE_URL", "sqlite:///./data/quality.db"))
    # "heuristic" runs offline with no API key; "claude" uses the Anthropic API.
    judge_provider: str = field(default_factory=lambda: _env("JUDGE_PROVIDER", "heuristic"))
    judge_model: str = field(default_factory=lambda: _env("JUDGE_MODEL", "claude-opus-5-5"))
    max_upload_mb: int = field(default_factory=lambda: int(_env("MAX_UPLOAD_MB", "20")))


@lru_cache
def get_settings() -> Settings:
    return Settings()
