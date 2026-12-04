"""Personally identifiable information (PII) detection with regular expressions.

Patterns run from most to least specific, and a span already claimed by one
pattern is not reported again (so a card number isn't also flagged as a phone).
"""

import re

import pandas as pd

from app.checks.base import Check, Issue, Severity, parsed_rows

# Digit-group patterns must not start or end inside a longer number such as "4111 1111 1111 1112".
_NO_DIGIT_BEFORE = r"(?<!\d)(?<!\d[ -])"
_NO_DIGIT_AFTER = r"(?![ -]?\d)"

PII_PATTERNS: dict[str, re.Pattern[str]] = {
    "email": re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
    "credit_card": re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)"),
    "aadhaar": re.compile(rf"{_NO_DIGIT_BEFORE}[2-9]\d{{3}}[ -]?\d{{4}}[ -]?\d{{4}}{_NO_DIGIT_AFTER}"),
    "phone": re.compile(
        rf"{_NO_DIGIT_BEFORE}(?<!\+)(?:\+\d{{1,3}}[ -]?)?"
        rf"(?:\(?\d{{3}}\)?[ -]?\d{{3}}[ -]?\d{{4}}|\d{{5}}[ -]?\d{{5}}){_NO_DIGIT_AFTER}"
    ),
    "pan": re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b"),
    "ipv4": re.compile(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b"),
}


def luhn_valid(number: str) -> bool:
    digits = [int(d) for d in number if d.isdigit()]
    checksum = 0
    for i, digit in enumerate(reversed(digits)):
        if i % 2 == 1:
            digit *= 2
            if digit > 9:
                digit -= 9
        checksum += digit
    return checksum % 10 == 0


def mask(value: str) -> str:
    """Keep just enough of the value to locate it without leaking it into reports."""
    if len(value) <= 4:
        return "*" * len(value)
    return f"{value[0]}{'*' * (len(value) - 3)}{value[-2:]}"


def find_pii(text: str) -> list[tuple[str, str]]:
    """Return (pii_type, matched_text) pairs found in ``text``."""
    found: list[tuple[str, str]] = []
    claimed: list[tuple[int, int]] = []
    for pii_type, pattern in PII_PATTERNS.items():
        for match in pattern.finditer(text):
            start, end = match.span()
            if any(start < c_end and end > c_start for c_start, c_end in claimed):
                continue
            if pii_type == "credit_card" and not luhn_valid(match.group()):
                continue
            claimed.append((start, end))
            found.append((pii_type, match.group()))
    return found


class PIICheck(Check):
    name = "pii"
    severity = Severity.ERROR
    description = "Emails, phone numbers, card numbers, Aadhaar, PAN and IP addresses in prompt or response."

    def run(self, df: pd.DataFrame) -> list[Issue]:
        issues = []
        for row in parsed_rows(df).itertuples():
            for field in ("prompt", "response"):
                text = getattr(row, field)
                if not isinstance(text, str):
                    continue
                for pii_type, value in find_pii(text):
                    issues.append(self.issue(row.record_index, f"Possible {pii_type} in {field}: {mask(value)}"))
        return issues
