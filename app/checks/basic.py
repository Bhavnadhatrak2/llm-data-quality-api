"""Structural checks: malformed records and empty fields."""

import pandas as pd

from app.checks.base import Check, Issue, Severity, parsed_rows


class MalformedRecordCheck(Check):
    name = "malformed"
    severity = Severity.ERROR
    description = "Record is not valid JSON, not an object, missing fields or has non-string fields."

    def run(self, df: pd.DataFrame) -> list[Issue]:
        bad = df[df["parse_error"].notna()]
        return [self.issue(row.record_index, row.parse_error) for row in bad.itertuples()]


class EmptyFieldCheck(Check):
    name = "empty_field"
    severity = Severity.ERROR
    description = "Prompt or response is null, empty or whitespace only."

    def run(self, df: pd.DataFrame) -> list[Issue]:
        rows = parsed_rows(df)
        issues = []
        for field in ("prompt", "response"):
            blank = rows[field].fillna("").str.strip() == ""
            issues.extend(self.issue(idx, f"'{field}' is empty") for idx in rows.loc[blank, "record_index"])
        return issues
