from app.checks.base import Check, Issue, Severity
from app.checks.basic import EmptyFieldCheck, MalformedRecordCheck
from app.checks.duplicates import DuplicateCheck
from app.checks.length import LengthOutlierCheck
from app.checks.pii import PIICheck


def default_checks() -> list[Check]:
    return [MalformedRecordCheck(), EmptyFieldCheck(), DuplicateCheck(), LengthOutlierCheck(), PIICheck()]


__all__ = [
    "Check",
    "DuplicateCheck",
    "EmptyFieldCheck",
    "Issue",
    "LengthOutlierCheck",
    "MalformedRecordCheck",
    "PIICheck",
    "Severity",
    "default_checks",
]
