"""Parse uploaded JSONL / JSON / CSV files into a normalised DataFrame.

Parsing never fails on a single bad record: lines that can't be parsed, or that
lack the expected fields, are kept with a ``parse_error`` so the malformed-record
check can report them alongside every other issue.
"""

import csv
import io
import json
from pathlib import PurePath
from typing import Any

import pandas as pd

SUPPORTED_EXTENSIONS = (".jsonl", ".json", ".csv")
COLUMNS = ["record_index", "prompt", "response", "parse_error"]


class DatasetFormatError(ValueError):
    """The file as a whole can't be read (wrong type, bad encoding, no records)."""


def load_dataset(
    content: bytes,
    filename: str,
    prompt_field: str = "prompt",
    response_field: str = "response",
) -> pd.DataFrame:
    extension = PurePath(filename).suffix.lower()
    if extension not in SUPPORTED_EXTENSIONS:
        raise DatasetFormatError(f"Unsupported file type '{extension or filename}'. Use one of {SUPPORTED_EXTENSIONS}.")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise DatasetFormatError("File is not valid UTF-8 text") from exc

    if extension == ".jsonl":
        raw_rows = _read_jsonl(text)
    elif extension == ".json":
        raw_rows = _read_json(text)
    else:
        raw_rows = _read_csv(text)

    if not raw_rows:
        raise DatasetFormatError("Dataset contains no records")

    records = [
        _normalise(index, obj, error, prompt_field, response_field) for index, (obj, error) in enumerate(raw_rows)
    ]
    return pd.DataFrame(records, columns=COLUMNS)


def _read_jsonl(text: str) -> list[tuple[Any, str | None]]:
    rows: list[tuple[Any, str | None]] = []
    for line_no, line in enumerate(text.splitlines(), start=1):
        if not line.strip():
            continue
        try:
            rows.append((json.loads(line), None))
        except json.JSONDecodeError as exc:
            rows.append((None, f"Invalid JSON on line {line_no}: {exc.msg}"))
    return rows


def _read_json(text: str) -> list[tuple[Any, str | None]]:
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise DatasetFormatError(f"Invalid JSON: {exc.msg}") from exc
    if not isinstance(data, list):
        raise DatasetFormatError("A .json dataset must be a top-level array of records")
    return [(item, None) for item in data]


def _read_csv(text: str) -> list[tuple[Any, str | None]]:
    return [(row, None) for row in csv.DictReader(io.StringIO(text))]


def _normalise(
    index: int,
    obj: Any,
    error: str | None,
    prompt_field: str,
    response_field: str,
) -> dict[str, Any]:
    record: dict[str, Any] = {"record_index": index, "prompt": None, "response": None, "parse_error": error}
    if error:
        return record
    if not isinstance(obj, dict):
        record["parse_error"] = "Record is not a JSON object"
        return record

    missing = [f for f in (prompt_field, response_field) if f not in obj]
    if missing:
        record["parse_error"] = f"Missing field(s): {', '.join(missing)}"
        return record

    for column, source in (("prompt", prompt_field), ("response", response_field)):
        value = obj[source]
        if value is not None and not isinstance(value, str):
            record["parse_error"] = f"Field '{source}' must be a string, got {type(value).__name__}"
            record["prompt"] = record["response"] = None
            return record
        record[column] = value
    return record
