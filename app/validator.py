"""Run a set of checks over a dataset and summarise the result."""

from collections import Counter
from dataclasses import dataclass

import pandas as pd

from app.checks import Check, Issue, Severity, default_checks


@dataclass
class ValidationReport:
    total_records: int
    issues: list[Issue]

    @property
    def error_record_indexes(self) -> set[int]:
        return {i.record_index for i in self.issues if i.severity == Severity.ERROR}

    @property
    def valid_records(self) -> int:
        """Records with no error-level issue, i.e. safe to train on."""
        return self.total_records - len(self.error_record_indexes)

    @property
    def quality_score(self) -> float:
        """Percentage of records with no issues at all."""
        flagged = {i.record_index for i in self.issues}
        return round(100 * (self.total_records - len(flagged)) / self.total_records, 2)

    @property
    def issue_counts(self) -> dict[str, int]:
        return dict(Counter(i.check for i in self.issues))


class DatasetValidator:
    def __init__(self, checks: list[Check] | None = None):
        self.checks = checks if checks is not None else default_checks()

    def validate(self, df: pd.DataFrame) -> ValidationReport:
        issues = [issue for check in self.checks for issue in check.run(df)]
        issues.sort(key=lambda i: (i.record_index, i.check))
        return ValidationReport(total_records=len(df), issues=issues)
