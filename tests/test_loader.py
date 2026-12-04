import pytest

from app.loader import DatasetFormatError, load_dataset


def test_jsonl_keeps_bad_lines_as_parse_errors():
    content = b'{"prompt": "a", "response": "b"}\nnot json\n\n{"prompt": "c"}\n[1, 2]\n'
    df = load_dataset(content, "data.jsonl")

    assert list(df["record_index"]) == [0, 1, 2, 3]
    assert df.loc[0, "parse_error"] is None
    assert "Invalid JSON on line 2" in df.loc[1, "parse_error"]
    assert df.loc[2, "parse_error"] == "Missing field(s): response"
    assert df.loc[3, "parse_error"] == "Record is not a JSON object"


def test_non_string_field_is_malformed():
    df = load_dataset(b'{"prompt": "a", "response": 42}\n', "data.jsonl")
    assert df.loc[0, "parse_error"] == "Field 'response' must be a string, got int"


def test_null_field_is_kept_for_empty_check():
    df = load_dataset(b'{"prompt": "a", "response": null}\n', "data.jsonl")
    assert df.loc[0, "parse_error"] is None
    assert df.loc[0, "response"] is None


def test_custom_field_names():
    df = load_dataset(b'[{"instruction": "q", "output": "a"}]', "data.json", "instruction", "output")
    assert df.loc[0, "prompt"] == "q"
    assert df.loc[0, "response"] == "a"


def test_csv():
    df = load_dataset(b"prompt,response\nhello,world\n", "data.csv")
    assert df.loc[0, "prompt"] == "hello"
    assert df.loc[0, "response"] == "world"


@pytest.mark.parametrize(
    ("content", "filename", "message"),
    [
        (b"{}", "data.txt", "Unsupported file type"),
        (b'{"a": 1}', "data.json", "top-level array"),
        (b"", "data.jsonl", "no records"),
        (b"\xff\xfe\x00", "data.jsonl", "UTF-8"),
    ],
)
def test_whole_file_errors(content, filename, message):
    with pytest.raises(DatasetFormatError, match=message):
        load_dataset(content, filename)
