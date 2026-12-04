"""Response length outliers, using the interquartile range (IQR) rule."""

import pandas as pd

from app.checks.base import Check, Issue, Severity, parsed_rows


class LengthOutlierCheck(Check):
    name = "length_outlier"
    severity = Severity.WARNING
    description = "Response word count falls outside Q1 - k*IQR .. Q3 + k*IQR."

    def __init__(self, iqr_multiplier: float = 1.5, min_records: int = 8):
        self.iqr_multiplier = iqr_multiplier
        # Quartiles from a handful of records are noise, so skip small datasets.
        self.min_records = min_records

    def run(self, df: pd.DataFrame) -> list[Issue]:
        rows = parsed_rows(df)
        rows = rows[rows["response"].fillna("").str.strip() != ""]
        if len(rows) < self.min_records:
            return []

        lengths = rows["response"].str.split().str.len()
        q1, q3 = lengths.quantile([0.25, 0.75])
        spread = self.iqr_multiplier * (q3 - q1)
        low, high = q1 - spread, q3 + spread

        issues = []
        for idx, words in zip(rows["record_index"], lengths, strict=True):
            if words > high:
                issues.append(self.issue(idx, f"Response is unusually long ({words} words, expected <= {high:.0f})"))
            elif words < low:
                issues.append(self.issue(idx, f"Response is unusually short ({words} words, expected >= {low:.0f})"))
        return issues
