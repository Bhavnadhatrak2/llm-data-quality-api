def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_root_serves_dashboard(client):
    response = client.get("/")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert "/static/app.js" in response.text
    assert client.get("/static/app.js").status_code == 200
    assert client.get("/static/styles.css").status_code == 200


def test_docs_page_and_dark_swagger(client):
    docs = client.get("/docs")
    assert docs.status_code == 200
    assert "/static/docs.js" in docs.text
    assert client.get("/static/docs.js").status_code == 200
    assert client.get("/static/docs.css").status_code == 200

    swagger = client.get("/swagger")
    assert swagger.status_code == 200
    assert "/static/docs-dark.css" in swagger.text
    assert 'href="/docs"' in swagger.text

    spec = client.get("/openapi.json").json()
    assert spec["tags"][0]["name"] == "datasets"
    assert spec["paths"]["/datasets"]["post"]["summary"] == "Upload a dataset"


def test_list_checks(client):
    names = [c["name"] for c in client.get("/checks").json()]
    assert names == ["malformed", "empty_field", "duplicate", "length_outlier", "pii"]


def test_upload_sample_reports_every_issue_type(uploaded):
    assert uploaded["total_records"] == 16
    assert uploaded["issue_counts"] == {
        "duplicate": 3,  # record 2 duplicates 0; records 1 and 7 conflict
        "empty_field": 1,  # record 3
        "length_outlier": 2,  # record 8 (long) and 15 (short refusal)
        "malformed": 2,  # records 5 and 6
        "pii": 2,  # records 4 and 9
    }
    # Error-level records: 3 (empty), 4 and 9 (PII), 5 and 6 (malformed).
    assert uploaded["valid_records"] == 11


def test_get_and_list(client, uploaded):
    dataset_id = uploaded["id"]
    assert client.get(f"/datasets/{dataset_id}").json() == uploaded
    assert [d["id"] for d in client.get("/datasets").json()] == [dataset_id]


def test_filter_and_paginate_issues(client, uploaded):
    url = f"/datasets/{uploaded['id']}/issues"
    pii = client.get(url, params={"check": "pii"}).json()
    assert pii["total"] == 2
    assert {i["record_index"] for i in pii["items"]} == {4, 9}

    errors = client.get(url, params={"severity": "error"}).json()
    assert all(i["severity"] == "error" for i in errors["items"])

    page = client.get(url, params={"limit": 2, "offset": 2}).json()
    assert page["total"] == 10
    assert len(page["items"]) == 2


def test_list_records_with_validity_filter(client, uploaded):
    url = f"/datasets/{uploaded['id']}/records"
    everything = client.get(url).json()
    assert everything["total"] == 16
    assert everything["items"][0]["prompt"] == "What is the capital of France?"

    invalid = client.get(url, params={"valid": False}).json()
    assert {r["record_index"] for r in invalid["items"]} == {3, 4, 5, 6, 9}
    assert client.get(url, params={"valid": True}).json()["total"] == 11

    page = client.get(url, params={"limit": 3, "offset": 15}).json()
    assert [r["record_index"] for r in page["items"]] == [15]


def test_upload_with_custom_fields(client):
    content = b'{"instruction": "Say hi", "output": "Hi there!"}\n'
    response = client.post(
        "/datasets",
        files={"file": ("alpaca.jsonl", content)},
        data={"prompt_field": "instruction", "response_field": "output", "name": "alpaca"},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "alpaca"
    assert body["valid_records"] == 1
    assert body["quality_score"] == 100.0


def test_upload_rejects_unsupported_file(client):
    response = client.post("/datasets", files={"file": ("notes.txt", b"hello")})
    assert response.status_code == 422
    assert "Unsupported file type" in response.json()["detail"]


def test_missing_dataset_is_404(client):
    assert client.get("/datasets/999").status_code == 404
    assert client.get("/datasets/999/issues").status_code == 404
    assert client.post("/datasets/999/judge").status_code == 404


def test_judge_scores_only_valid_records_once(client, uploaded):
    url = f"/datasets/{uploaded['id']}/judge"
    first = client.post(url, json={"limit": 500}).json()
    assert first["judge_model"] == "heuristic-v1"
    assert first["judged"] == uploaded["valid_records"]
    assert first["failed"] == []
    judged = {j["record_index"] for j in first["judgements"]}
    assert judged.isdisjoint({3, 4, 5, 6, 9})
    assert sum(first["score_distribution"].values()) == first["judged"]

    assert client.post(url).json()["judged"] == 0
    assert len(client.get(f"/datasets/{uploaded['id']}/judgements").json()) == first["judged"]


def test_judge_respects_limit(client, uploaded):
    assert client.post(f"/datasets/{uploaded['id']}/judge", json={"limit": 3}).json()["judged"] == 3


def test_agreement_between_humans_and_judge(client, uploaded):
    dataset_id = uploaded["id"]
    judgements = client.post(f"/datasets/{dataset_id}/judge", json={"limit": 500}).json()["judgements"]

    # Humans agree with the judge on every record except one, where they are one point apart.
    labels = [{"record_index": j["record_index"], "score": j["score"]} for j in judgements]
    labels[0]["score"] = 4 if labels[0]["score"] != 4 else 5
    assert client.put(f"/datasets/{dataset_id}/human-labels", json={"labels": labels}).status_code == 204

    result = client.get(f"/datasets/{dataset_id}/agreement").json()
    assert result["paired_records"] == len(labels)
    assert result["exact_agreement"] == round((len(labels) - 1) / len(labels), 4)
    assert result["within_one_agreement"] == 1.0
    assert 0 < result["quadratic_weighted_kappa"] <= 1


def test_human_labels_are_upserted_and_validated(client, uploaded):
    url = f"/datasets/{uploaded['id']}/human-labels"
    assert client.put(url, json={"labels": [{"record_index": 0, "score": 2}]}).status_code == 204
    assert client.put(url, json={"labels": [{"record_index": 0, "score": 5}]}).status_code == 204
    assert client.put(url, json={"labels": [{"record_index": 0, "score": 6}]}).status_code == 422
    assert client.get(url).json() == [{"record_index": 0, "score": 5}]

    unknown = client.put(url, json={"labels": [{"record_index": 999, "score": 3}]})
    assert unknown.status_code == 422
    assert "999" in unknown.json()["detail"]


def test_agreement_without_pairs_is_404(client, uploaded):
    assert client.get(f"/datasets/{uploaded['id']}/agreement").status_code == 404


def test_delete_dataset(client, uploaded):
    dataset_id = uploaded["id"]
    assert client.delete(f"/datasets/{dataset_id}").status_code == 204
    assert client.get(f"/datasets/{dataset_id}").status_code == 404
