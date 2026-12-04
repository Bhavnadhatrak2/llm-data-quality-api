"""Base class shared by every data quality check."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import StrEnum

import pandas as pd


class Severity(StrEnum):
    # An error makes the record unusable for training; a warning needs a human look.
    ERROR = "error"
    WARNING = "warning"


@dataclass(frozen=True)
class Issue:
    record_index: int
    check: str
    severity: Severity
    message: str


class Check(ABC):
    name: str
    severity: Severity
    description: str

    @abstractmethod
    def run(self, df: pd.DataFrame) -> list[Issue]:
        """Return the issues found in ``df`` (columns: record_index, prompt, response, parse_error)."""

    def issue(self, record_index: int, message: str, severity: Severity | None = None) -> Issue:
        return Issue(int(record_index), self.name, severity or self.severity, message)


def parsed_rows(df: pd.DataFrame) -> pd.DataFrame:
    """Rows that loaded cleanly; malformed rows are only reported by the malformed check."""
    return df[df["parse_error"].isna()]
