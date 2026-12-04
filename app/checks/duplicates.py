"""Duplicate and conflicting-record detection."""

import pandas as pd

from app.checks.base import Check, Issue, Severity, parsed_rows


def normalise_text(series: pd.Series) -> pd.Series:
    """Lowercase and collapse whitespace so trivial formatting differences still match."""
    return series.fillna("").str.lower().str.split().str.join(" ")


class DuplicateCheck(Check):
    name = "duplicate"
    severity = Severity.WARNING
    description = "Exact duplicate pairs, and prompts that appear with different responses."

    def run(self, df: pd.DataFrame) -> list[Issue]:
        rows = parsed_rows(df).copy()
        rows["_prompt"] = normalise_text(rows["prompt"])
        rows["_response"] = normalise_text(rows["response"])
        rows = rows[rows["_prompt"] != ""]
        key = ["_prompt", "_response"]

        issues = []
        is_repeat = rows.duplicated(subset=key, keep="first")
        first_index = rows.groupby(key)["record_index"].transform("first")
        for idx, first in zip(rows.loc[is_repeat, "record_index"], first_index[is_repeat], strict=True):
            issues.append(self.issue(idx, f"Exact duplicate of record {first}"))

        # The same prompt with different answers gives the model contradictory targets.
        unique_pairs = rows.drop_duplicates(subset=key)
        answers_per_prompt = unique_pairs.groupby("_prompt")["_response"].transform("nunique")
        for idx in unique_pairs.loc[answers_per_prompt > 1, "record_index"]:
            issues.append(self.issue(idx, "Prompt appears elsewhere with a different response"))
        return issues
