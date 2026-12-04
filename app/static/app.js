/*
 * Dashboard for the LLM Data Quality API.
 *
 * Plain JavaScript, no framework or build step. The page talks to the same
 * FastAPI endpoints you can see at /docs, using fetch().
 *
 * How it is organised:
 *   1. Helpers      – api() for HTTP calls, esc() to safely show user text, toast()
 *   2. Router       – reads the URL hash (#/datasets/4, #/qc/2) and shows the right view
 *   3. Datasets     – upload, history list, report with tabs (issues, records, judge, agreement)
 *   4. Guideline QC – create guidelines, QC single tasks, pass-rate summary
 */

// ======================================================================
// 1. Helpers
// ======================================================================

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/** Escape text before putting it into HTML, so dataset content can never inject markup or scripts. */
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Call the API. Throws an Error with FastAPI's readable message when the request fails. */
async function api(path, { method = "GET", body, form } = {}) {
  const options = { method, headers: {} };
  if (form) {
    options.body = form; // the browser sets the multipart Content-Type itself
  } else if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.detail;
    let message = `${response.status} ${response.statusText}`;
    if (typeof detail === "string") message = detail;
    else if (Array.isArray(detail)) message = detail.map((e) => `${(e.loc || []).slice(1).join(".")}: ${e.msg}`).join("; ");
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message, type = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${type === "error" ? "error" : ""}`;
  el.textContent = message;
  const box = $("#toasts");
  box.appendChild(el);
  while (box.children.length > 3) box.firstElementChild.remove(); // never stack more than 3
  setTimeout(() => el.remove(), type === "error" ? 6000 : 3000);
}

const fmtDate = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const pct = (fraction) => `${(fraction * 100).toFixed(1)}%`;

/** Colour for a 0–100 score: green is good, amber is so-so, red is bad. */
function tone(score) {
  if (score >= 80) return "good";
  if (score >= 50) return "mid";
  return "bad";
}
const TONE_COLOR = { good: "var(--accent)", mid: "var(--warning)", bad: "var(--error)" };

/** Circular progress ring (SVG). Animates in via animateIn(). */
function ring(score) {
  const r = 24;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);
  return `<svg class="ring" viewBox="0 0 56 56">
    <circle class="track" cx="28" cy="28" r="${r}"/>
    <circle class="bar" cx="28" cy="28" r="${r}" stroke="${TONE_COLOR[tone(score)]}"
      stroke-dasharray="${circumference}" stroke-dashoffset="${circumference}" data-offset="${offset}"/>
  </svg>`;
}

/** Elements start empty (width 0, ring empty) and grow to their real size, which gives a smooth animation. */
function animateIn(root) {
  setTimeout(() => {
    $$("[data-offset]", root).forEach((el) => (el.style.strokeDashoffset = el.dataset.offset));
    $$("[data-width]", root).forEach((el) => (el.style.width = el.dataset.width));
    $$("[data-height]", root).forEach((el) => (el.style.height = el.dataset.height));
  }, 30);
}

function setLoading(button, loading, label) {
  if (loading) {
    button.dataset.label = button.innerHTML;
    button.innerHTML = `<span class="spinner"></span>${label || "Working…"}`;
    button.disabled = true;
  } else {
    button.innerHTML = button.dataset.label;
    button.disabled = false;
  }
}

const loadingHtml = (text = "Loading…") => `<div class="loading"><span class="spinner"></span>${text}</div>`;

function openModal(html) {
  $("#modal-body").innerHTML = html;
  $("#modal").hidden = false;
}
function closeModal() {
  $("#modal").hidden = true;
}
$$("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
document.addEventListener("keydown", (e) => e.key === "Escape" && closeModal());

// ======================================================================
// 2. Router: the part after # in the URL decides what is shown
// ======================================================================

const state = {
  checks: {}, // check name -> { severity, description }, from GET /checks
  datasets: [],
  dataset: null, // the open dataset's summary
  tab: "issues",
  issueFilter: { check: null, severity: null, offset: 0 },
  recordFilter: { valid: null, offset: 0 },
  issuesByRecord: {}, // record_index -> [issues]
  judgements: [], // all judgements of the open dataset
  humanLabels: {}, // record_index -> score
  guidelines: [],
  guideline: null,
  lastQC: null,
};

const ISSUE_PAGE = 25;
const RECORD_PAGE = 10;

function route() {
  const [, view = "datasets", id] = location.hash.split("/");
  const current = view === "qc" ? "qc" : "datasets";
  $("#view-datasets").hidden = current !== "datasets";
  $("#view-qc").hidden = current !== "qc";
  $$(".nav-link[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === current));

  if (current === "datasets") {
    loadDatasets(id ? Number(id) : null);
  } else {
    loadGuidelines(id ? Number(id) : null);
  }
}
window.addEventListener("hashchange", route);

async function checkHealth() {
  const dot = $("#health-dot");
  try {
    await api("/health");
    dot.className = "status-dot ok";
    $("#health-text").textContent = "API online";
  } catch {
    dot.className = "status-dot down";
    $("#health-text").textContent = "API offline";
  }
}

// ======================================================================
// 3. Datasets
// ======================================================================

// ----- Upload -----

let selectedFile = null;

function pickFile(file) {
  selectedFile = file || null;
  const zone = $("#dropzone");
  zone.classList.toggle("has-file", !!selectedFile);
  $("#dropzone-text").innerHTML = selectedFile
    ? `<strong>${esc(selectedFile.name)}</strong> · ${(selectedFile.size / 1024).toFixed(1)} KB`
    : "<strong>Drop a file</strong> or click to browse";
  $("#upload-btn").disabled = !selectedFile;
}

$("#file-input").addEventListener("change", (e) => pickFile(e.target.files[0]));

const dropzone = $("#dropzone");
["dragenter", "dragover"].forEach((type) =>
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    dropzone.classList.add("drag");
  }),
);
["dragleave", "drop"].forEach((type) =>
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag");
  }),
);
dropzone.addEventListener("drop", (e) => pickFile(e.dataTransfer.files[0]));

$("#upload-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selectedFile) return;
  const button = $("#upload-btn");
  const form = new FormData();
  form.append("file", selectedFile);
  const name = $("#upload-name").value.trim();
  if (name) form.append("name", name);
  form.append("prompt_field", $("#prompt-field").value.trim() || "prompt");
  form.append("response_field", $("#response-field").value.trim() || "response");

  setLoading(button, true, "Validating…");
  try {
    const dataset = await api("/datasets", { method: "POST", form });
    toast(`Validated ${dataset.total_records} records · quality ${dataset.quality_score}%`);
    pickFile(null);
    $("#file-input").value = "";
    $("#upload-name").value = "";
    location.hash = `#/datasets/${dataset.id}`;
  } catch (err) {
    toast(err.message, "error");
  } finally {
    setLoading(button, false);
    $("#upload-btn").disabled = !selectedFile;
  }
});

// ----- History list -----

async function loadDatasets(openId) {
  try {
    state.datasets = await api("/datasets");
  } catch (err) {
    toast(`Could not load datasets: ${err.message}`, "error");
    return;
  }
  renderDatasetList(openId);
  if (openId) {
    if (state.dataset?.id !== openId) openDataset(openId);
  } else {
    state.dataset = null;
    $("#dataset-detail").innerHTML = $("#dataset-detail").dataset.empty;
  }
}

function renderDatasetList(activeId) {
  $("#dataset-count").textContent = state.datasets.length ? `${state.datasets.length} total` : "";
  const list = $("#dataset-list");
  if (!state.datasets.length) {
    list.innerHTML = `<div class="list-empty">No datasets yet. Upload one above.</div>`;
    return;
  }
  list.innerHTML = state.datasets
    .map(
      (d) => `
      <a class="list-item ${d.id === activeId ? "active" : ""}" href="#/datasets/${d.id}">
        <div class="list-item-main">
          <div class="list-item-title">${esc(d.name)}</div>
          <div class="list-item-sub">#${d.id} · ${d.total_records} records · ${fmtDate(d.created_at)}</div>
        </div>
        <span class="score-pill tone-${tone(d.quality_score)}">${d.quality_score.toFixed(0)}%</span>
      </a>`,
    )
    .join("");
}

// ----- Dataset report -----

async function openDataset(id) {
  const detail = $("#dataset-detail");
  detail.innerHTML = loadingHtml("Loading report…");
  state.tab = "issues";
  state.issueFilter = { check: null, severity: null, offset: 0 };
  state.recordFilter = { valid: null, offset: 0 };
  try {
    const [dataset, issues, judgements, labels] = await Promise.all([
      api(`/datasets/${id}`),
      api(`/datasets/${id}/issues?limit=500`),
      api(`/datasets/${id}/judgements`),
      api(`/datasets/${id}/human-labels`),
    ]);
    state.dataset = dataset;
    state.issuesByRecord = {};
    issues.items.forEach((i) => (state.issuesByRecord[i.record_index] ||= []).push(i));
    state.judgements = judgements;
    state.humanLabels = Object.fromEntries(labels.map((l) => [l.record_index, l.score]));
    renderDataset();
  } catch (err) {
    detail.innerHTML = `<div class="empty-state"><h3>Could not open dataset</h3><p class="muted">${esc(err.message)}</p></div>`;
  }
}

function renderDataset() {
  const d = state.dataset;
  const issueTotal = Object.values(d.issue_counts).reduce((a, b) => a + b, 0);
  const invalid = d.total_records - d.valid_records;
  const maxCount = Math.max(1, ...Object.values(d.issue_counts));

  // Sort checks: errors first, then by count.
  const checks = Object.entries(d.issue_counts).sort((a, b) => {
    const sa = state.checks[a[0]]?.severity === "error" ? 0 : 1;
    const sb = state.checks[b[0]]?.severity === "error" ? 0 : 1;
    return sa - sb || b[1] - a[1];
  });

  $("#dataset-detail").innerHTML = `
    <div class="card fade-in">
      <div class="detail-head">
        <div>
          <h2>${esc(d.name)}</h2>
          <div class="muted small">${esc(d.filename)} · uploaded ${fmtDate(d.created_at)} · id ${d.id}</div>
        </div>
        <div class="detail-actions">
          <button class="btn btn-sm btn-danger" id="delete-dataset">Delete</button>
        </div>
      </div>
    </div>

    <div class="stats fade-in">
      <div class="stat">
        ${ring(d.quality_score)}
        <div>
          <div class="stat-label">Quality score</div>
          <div class="stat-value">${d.quality_score.toFixed(1)}%</div>
          <div class="stat-hint">no issues at all</div>
        </div>
      </div>
      <div class="stat"><div>
        <div class="stat-label">Total records</div>
        <div class="stat-value">${d.total_records}</div>
        <div class="stat-hint">rows in the file</div>
      </div></div>
      <div class="stat"><div>
        <div class="stat-label">Training-safe</div>
        <div class="stat-value" style="color:var(--accent)">${d.valid_records}</div>
        <div class="stat-hint">no error-level issue</div>
      </div></div>
      <div class="stat"><div>
        <div class="stat-label">Issues found</div>
        <div class="stat-value" style="color:${issueTotal ? "var(--error)" : "var(--accent)"}">${issueTotal}</div>
        <div class="stat-hint">${invalid} record${invalid === 1 ? "" : "s"} unusable</div>
      </div></div>
    </div>

    <div class="card fade-in">
      <div class="card-head">
        <h2 class="card-title">Issues by check</h2>
        <span class="muted small">click a check to filter</span>
      </div>
      ${
        checks.length
          ? `<div class="breakdown">${checks
              .map(([name, count]) => {
                const severity = state.checks[name]?.severity || "warning";
                return `
                <button class="bar-row ${state.issueFilter.check === name ? "active" : ""}" data-check="${esc(name)}"
                  title="${esc(state.checks[name]?.description || "")}">
                  <span><span class="badge badge-${severity}">${esc(name)}</span></span>
                  <span class="bar-track"><span class="bar-fill" style="width:0;background:var(--${severity})"
                    data-width="${(count / maxCount) * 100}%"></span></span>
                  <span class="bar-count">${count}</span>
                </button>`;
              })
              .join("")}</div>`
          : `<div class="callout">No issues found. Every record passed every check.</div>`
      }
    </div>

    <div class="card fade-in">
      <div class="tabs">
        ${tabButton("issues", "Issues", issueTotal)}
        ${tabButton("records", "Records", d.total_records)}
        ${tabButton("judge", "AI judge", state.judgements.length)}
        ${tabButton("agreement", "Human vs AI", Object.keys(state.humanLabels).length)}
      </div>
      <div id="tab-body"></div>
    </div>`;

  animateIn($("#dataset-detail"));

  $("#delete-dataset").onclick = deleteDataset;
  $$(".bar-row").forEach((row) =>
    row.addEventListener("click", () => {
      const check = row.dataset.check;
      state.issueFilter.check = state.issueFilter.check === check ? null : check;
      state.issueFilter.offset = 0;
      $$(".bar-row").forEach((r) => r.classList.toggle("active", r.dataset.check === state.issueFilter.check));
      switchTab("issues");
    }),
  );
  $$(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));
  switchTab(state.tab);
}

function tabButton(id, label, count) {
  return `<button class="tab ${state.tab === id ? "active" : ""}" data-tab="${id}">${label}<span class="count">${count}</span></button>`;
}

function switchTab(tab) {
  state.tab = tab;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  const renderers = { issues: renderIssuesTab, records: renderRecordsTab, judge: renderJudgeTab, agreement: renderAgreementTab };
  renderers[tab]();
}

async function deleteDataset() {
  const d = state.dataset;
  if (!confirm(`Delete "${d.name}" and all its results? This cannot be undone.`)) return;
  try {
    await api(`/datasets/${d.id}`, { method: "DELETE" });
    toast("Dataset deleted");
    state.dataset = null;
    location.hash = "#/datasets";
  } catch (err) {
    toast(err.message, "error");
  }
}

// ----- Tab: Issues (server-side filter + pagination) -----

async function renderIssuesTab() {
  const body = $("#tab-body");
  const f = state.issueFilter;
  body.innerHTML = loadingHtml();

  const params = new URLSearchParams({ limit: ISSUE_PAGE, offset: f.offset });
  if (f.check) params.set("check", f.check);
  if (f.severity) params.set("severity", f.severity);

  let page;
  try {
    page = await api(`/datasets/${state.dataset.id}/issues?${params}`);
  } catch (err) {
    body.innerHTML = `<div class="callout warn">${esc(err.message)}</div>`;
    return;
  }

  const chip = (value, label) =>
    `<button class="chip ${f.severity === value ? "active" : ""}" data-severity="${value ?? ""}">${label}</button>`;

  body.innerHTML = `
    <div class="toolbar">
      ${chip(null, "All")}${chip("error", "Errors")}${chip("warning", "Warnings")}
      ${f.check ? `<button class="chip active" id="clear-check">check: ${esc(f.check)} ✕</button>` : ""}
      <span class="spacer"></span>
      <span class="muted small">${page.total} issue${page.total === 1 ? "" : "s"}</span>
    </div>
    ${
      page.items.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>Record</th><th>Check</th><th>Severity</th><th>Message</th></tr></thead>
            <tbody>${page.items
              .map(
                (i) => `<tr>
                  <td><button class="link" data-record="${i.record_index}">#${i.record_index}</button></td>
                  <td><span class="badge badge-plain">${esc(i.check)}</span></td>
                  <td><span class="badge badge-${esc(i.severity)}">${esc(i.severity)}</span></td>
                  <td>${esc(i.message)}</td>
                </tr>`,
              )
              .join("")}</tbody>
          </table></div>
          ${pager(page.total, f.offset, ISSUE_PAGE)}`
        : `<div class="list-empty">No issues match this filter.</div>`
    }`;

  $$("[data-severity]", body).forEach((c) =>
    c.addEventListener("click", () => {
      f.severity = c.dataset.severity || null;
      f.offset = 0;
      renderIssuesTab();
    }),
  );
  $("#clear-check", body)?.addEventListener("click", () => {
    f.check = null;
    f.offset = 0;
    $$(".bar-row").forEach((r) => r.classList.remove("active"));
    renderIssuesTab();
  });
  $$("[data-record]", body).forEach((b) => b.addEventListener("click", () => showRecord(Number(b.dataset.record))));
  wirePager(body, (offset) => {
    f.offset = offset;
    renderIssuesTab();
  });
}

function pager(total, offset, size) {
  if (total <= size) return "";
  const end = Math.min(offset + size, total);
  return `<div class="pager">
    <span>${offset + 1}–${end} of ${total}</span>
    <span>
      <button class="btn btn-sm" data-page="${offset - size}" ${offset === 0 ? "disabled" : ""}>← Prev</button>
      <button class="btn btn-sm" data-page="${offset + size}" ${end >= total ? "disabled" : ""}>Next →</button>
    </span>
  </div>`;
}

function wirePager(root, go) {
  $$("[data-page]", root).forEach((b) => b.addEventListener("click", () => go(Math.max(0, Number(b.dataset.page)))));
}

// ----- Tab: Records (read each record, label it with a human score) -----

/** Latest AI-judge score per record. */
function judgeByRecord() {
  const map = {};
  state.judgements.forEach((j) => (map[j.record_index] = j));
  return map;
}

function recordCard(record, judged) {
  const issues = state.issuesByRecord[record.record_index] || [];
  const human = state.humanLabels[record.record_index];
  const textBlock = (value) =>
    value === null || value === undefined || !value.trim()
      ? `<div class="text-block empty">${value === null || value === undefined ? "missing" : "empty"}</div>`
      : `<div class="text-block">${esc(value)}</div>`;

  return `
    <div class="record" id="record-${record.record_index}">
      <div class="record-head">
        <span class="record-index">#${record.record_index}</span>
        ${record.is_valid ? `<span class="badge badge-ok">valid</span>` : `<span class="badge badge-error">invalid</span>`}
        ${issues.map((i) => `<span class="badge badge-${esc(i.severity)}">${esc(i.check)}</span>`).join("")}
        <span class="spacer"></span>
        ${judged ? `<span class="judge-tag" title="${esc(judged.reasoning)}">AI judge ${judged.score}/5</span>` : ""}
      </div>
      <div><div class="field-name">Prompt</div>${textBlock(record.prompt)}</div>
      <div><div class="field-name">Response</div>${textBlock(record.response)}</div>
      ${
        issues.length
          ? `<div class="issue-lines">${issues
              .map((i) => `<div class="issue-line"><span class="badge badge-${esc(i.severity)}">${esc(i.check)}</span><span class="muted">${esc(i.message)}</span></div>`)
              .join("")}</div>`
          : ""
      }
      <div class="label-row">
        <span class="muted">Your score</span>
        <span class="score-buttons">
          ${[1, 2, 3, 4, 5]
            .map((s) => `<button class="score-btn ${human === s ? "active" : ""}" data-label="${record.record_index}" data-score="${s}">${s}</button>`)
            .join("")}
        </span>
      </div>
    </div>`;
}

/** Save a human score (PUT /human-labels) and update every score button for that record on screen. */
async function saveLabel(recordIndex, score) {
  try {
    await api(`/datasets/${state.dataset.id}/human-labels`, {
      method: "PUT",
      body: { labels: [{ record_index: recordIndex, score }] },
    });
    state.humanLabels[recordIndex] = score;
    $$(`[data-label="${recordIndex}"]`).forEach((b) => b.classList.toggle("active", Number(b.dataset.score) === score));
    const count = $('.tab[data-tab="agreement"] .count');
    if (count) count.textContent = Object.keys(state.humanLabels).length;
    toast(`Record #${recordIndex} scored ${score}/5`);
  } catch (err) {
    toast(err.message, "error");
  }
}

function wireLabelButtons(root) {
  $$("[data-label]", root).forEach((b) =>
    b.addEventListener("click", () => saveLabel(Number(b.dataset.label), Number(b.dataset.score))),
  );
}

async function renderRecordsTab() {
  const body = $("#tab-body");
  const f = state.recordFilter;
  body.innerHTML = loadingHtml();

  const params = new URLSearchParams({ limit: RECORD_PAGE, offset: f.offset });
  if (f.valid !== null) params.set("valid", f.valid);
  let page;
  try {
    page = await api(`/datasets/${state.dataset.id}/records?${params}`);
  } catch (err) {
    body.innerHTML = `<div class="callout warn">${esc(err.message)}</div>`;
    return;
  }

  const judged = judgeByRecord();
  const chip = (value, label) =>
    `<button class="chip ${f.valid === value ? "active" : ""}" data-valid="${value}">${label}</button>`;

  body.innerHTML = `
    <div class="toolbar">
      ${chip(null, "All")}${chip(true, "Valid")}${chip(false, "Invalid")}
      <span class="spacer"></span>
      <span class="muted small">Score records 1–5 to compare yourself with the AI judge</span>
    </div>
    <div class="records">${page.items.map((r) => recordCard(r, judged[r.record_index])).join("") || `<div class="list-empty">No records.</div>`}</div>
    ${pager(page.total, f.offset, RECORD_PAGE)}`;

  $$("[data-valid]", body).forEach((c) =>
    c.addEventListener("click", () => {
      f.valid = c.dataset.valid === "null" ? null : c.dataset.valid === "true";
      f.offset = 0;
      renderRecordsTab();
    }),
  );
  wireLabelButtons(body);
  wirePager(body, (offset) => {
    f.offset = offset;
    renderRecordsTab();
    $("#tab-body").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

/** Popup with one record. Records are numbered 0..n-1, so offset = record_index finds it. */
async function showRecord(index) {
  openModal(loadingHtml());
  try {
    const page = await api(`/datasets/${state.dataset.id}/records?offset=${index}&limit=1`);
    const record = page.items[0];
    openModal(`<h3>Record #${index}</h3>${recordCard(record, judgeByRecord()[index])}`);
    wireLabelButtons($("#modal-body"));
  } catch (err) {
    openModal(`<div class="callout warn">${esc(err.message)}</div>`);
  }
}

// ----- Tab: AI judge -----

function renderJudgeTab() {
  const body = $("#tab-body");
  const scores = state.judgements.map((j) => j.score);
  const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const distribution = [1, 2, 3, 4, 5].map((s) => scores.filter((x) => x === s).length);
  const maxBar = Math.max(1, ...distribution);
  const models = [...new Set(state.judgements.map((j) => j.judge_model))];

  body.innerHTML = `
    <div class="toolbar">
      <span class="muted small">Scores each <strong>valid</strong> record from 1 to 5 against a quality rubric. Records are judged only once.</span>
      <span class="spacer"></span>
      <label class="muted small">Max records
        <input class="input" id="judge-limit" type="number" min="1" max="500" value="50" style="width:80px;display:inline-block;margin-left:6px">
      </label>
      <button class="btn btn-primary btn-sm" id="run-judge">Run judge</button>
    </div>
    ${
      scores.length
        ? `<div class="split">
            <div>
              <div class="stat-label">Mean score</div>
              <div class="big-number" style="color:${TONE_COLOR[tone((mean / 5) * 100)]}">${mean.toFixed(2)}<span class="muted" style="font-size:20px"> / 5</span></div>
              <div class="muted small" style="margin-top:8px">${scores.length} records judged · ${models.map(esc).join(", ")}</div>
            </div>
            <div class="histogram">
              ${distribution
                .map(
                  (count, i) => `<div class="histo-col">
                    <span class="histo-val">${count}</span>
                    <div class="histo-bar ${count ? "" : "zero"}" style="height:0" data-height="${count ? (count / maxBar) * 100 : 2}%"></div>
                    <span class="histo-label">${i + 1}</span>
                  </div>`,
                )
                .join("")}
            </div>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>Record</th><th>Score</th><th>Reasoning</th></tr></thead>
            <tbody>${state.judgements
              .map(
                (j) => `<tr>
                  <td><button class="link" data-record="${j.record_index}">#${j.record_index}</button></td>
                  <td><span class="score-pill tone-${tone((j.score / 5) * 100)}">${j.score}/5</span></td>
                  <td class="muted">${esc(j.reasoning)}</td>
                </tr>`,
              )
              .join("")}</tbody>
          </table></div>`
        : `<div class="empty-state" style="padding:36px 20px">
            <h3>Not judged yet</h3>
            <p class="muted">Click <strong>Run judge</strong> to score the training-safe records.</p>
          </div>`
    }`;

  animateIn(body);
  $$("[data-record]", body).forEach((b) => b.addEventListener("click", () => showRecord(Number(b.dataset.record))));

  $("#run-judge").addEventListener("click", async (e) => {
    const button = e.currentTarget;
    const limit = Math.max(1, Math.min(500, Number($("#judge-limit").value) || 50));
    setLoading(button, true, "Judging…");
    try {
      const run = await api(`/datasets/${state.dataset.id}/judge`, { method: "POST", body: { limit } });
      if (run.judged === 0 && !run.failed.length) toast("Every valid record is already judged");
      else toast(`Judged ${run.judged} records${run.failed.length ? ` · ${run.failed.length} failed` : ""}`);
      state.judgements = await api(`/datasets/${state.dataset.id}/judgements`);
      $('.tab[data-tab="judge"] .count').textContent = state.judgements.length;
      renderJudgeTab();
    } catch (err) {
      toast(err.message, "error");
      setLoading(button, false);
    }
  });
}

// ----- Tab: Human vs AI agreement -----

function kappaMeaning(k) {
  if (k < 0) return ["worse than chance", "bad"];
  if (k < 0.2) return ["slight agreement", "bad"];
  if (k < 0.4) return ["fair agreement", "mid"];
  if (k < 0.6) return ["moderate agreement", "mid"];
  if (k < 0.8) return ["substantial agreement", "good"];
  return ["almost perfect agreement", "good"];
}

async function renderAgreementTab() {
  const body = $("#tab-body");
  const labelled = Object.keys(state.humanLabels).length;
  body.innerHTML = loadingHtml();

  let result;
  try {
    result = await api(`/datasets/${state.dataset.id}/agreement`);
  } catch (err) {
    if (err.status !== 404) {
      body.innerHTML = `<div class="callout warn">${esc(err.message)}</div>`;
      return;
    }
    body.innerHTML = `
      <div class="callout warn">
        <strong>Nothing to compare yet.</strong> Agreement needs records that have <em>both</em> an AI-judge score and your score.<br>
        You have scored <strong>${labelled}</strong> record${labelled === 1 ? "" : "s"}; the AI judge has scored <strong>${state.judgements.length}</strong>.
      </div>
      <div class="toolbar">
        ${state.judgements.length ? "" : `<button class="btn btn-sm" data-goto="judge">1. Run the AI judge</button>`}
        <button class="btn btn-sm btn-primary" data-goto="records">${state.judgements.length ? "" : "2. "}Score records yourself</button>
      </div>`;
    $$("[data-goto]", body).forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.goto === "records") state.recordFilter = { valid: true, offset: 0 };
        switchTab(b.dataset.goto);
      }),
    );
    return;
  }

  const [meaning, meaningTone] = kappaMeaning(result.quadratic_weighted_kappa);
  const metric = (label, value, desc, toneName) => `
    <div class="metric">
      <div class="stat-label">${label}</div>
      <div class="metric-value" ${toneName ? `style="color:${TONE_COLOR[toneName]}"` : ""}>${value}</div>
      <div class="metric-desc">${desc}</div>
    </div>`;

  body.innerHTML = `
    <div class="callout">
      Compared <strong>${result.paired_records}</strong> records scored by both you and <span class="mono">${esc(result.judge_model)}</span>.
      Weighted kappa is <strong>${result.quadratic_weighted_kappa.toFixed(2)}</strong>: <strong>${meaning}</strong>.
      ${meaningTone === "good" ? "The judge can be trusted to pre-screen data like this." : "The judge's rubric needs work before it can replace human review."}
    </div>
    <div class="metrics">
      ${metric("Weighted kappa (κw)", result.quadratic_weighted_kappa.toFixed(3), "Best metric for 1–5 scales. Chance-corrected, and a 4-vs-5 counts less than 1-vs-5.", meaningTone)}
      ${metric("Cohen's kappa (κ)", result.cohen_kappa.toFixed(3), "Agreement after removing what you'd get by luck. 1 = perfect, 0 = random.", kappaMeaning(result.cohen_kappa)[1])}
      ${metric("Exact agreement", pct(result.exact_agreement), "How often you and the judge gave the same score.")}
      ${metric("Within ±1", pct(result.within_one_agreement), "How often the scores were at most one point apart.")}
      ${metric("Mean absolute error", result.mean_absolute_error.toFixed(2), "Average distance between the two scores, in points.")}
      ${metric("Spearman ρ", result.spearman === null ? "n/a" : result.spearman.toFixed(3), "Do you both rank records in the same order? (n/a when all scores are equal)")}
    </div>`;
}

// ======================================================================
// 4. Guideline QC
// ======================================================================

const splitList = (text) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

// Load the guideline text from a .md/.txt file into the textarea, so it can be reviewed before saving.
$("#g-file").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    $("#g-content").value = reader.result;
    if (!$("#g-name").value) $("#g-name").value = file.name.replace(/\.(md|txt)$/i, "");
    $("#g-file-text").textContent = `Loaded ${file.name}`;
  };
  reader.readAsText(file);
});

$("#guideline-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = $("button", e.currentTarget);
  const numberOrNull = (id) => ($(id).value === "" ? null : Number($(id).value));
  const body = {
    name: $("#g-name").value.trim(),
    content: $("#g-content").value,
    rules: {
      min_words: numberOrNull("#g-min"),
      max_words: numberOrNull("#g-max"),
      banned_phrases: splitList($("#g-banned").value),
      required_phrases: splitList($("#g-required").value),
      pass_score: Number($("#g-pass").value),
    },
  };
  setLoading(button, true, "Saving…");
  try {
    const guideline = await api("/guidelines", { method: "POST", body });
    toast(`Guideline "${guideline.name}" created`);
    e.target.reset();
    $("#g-file-text").textContent = "Load guideline from .md / .txt";
    location.hash = `#/qc/${guideline.id}`;
  } catch (err) {
    toast(err.message, "error");
  } finally {
    setLoading(button, false);
  }
});

async function loadGuidelines(openId) {
  try {
    state.guidelines = await api("/guidelines");
  } catch (err) {
    toast(`Could not load guidelines: ${err.message}`, "error");
    return;
  }
  $("#guideline-count").textContent = state.guidelines.length ? `${state.guidelines.length} total` : "";
  $("#guideline-list").innerHTML = state.guidelines.length
    ? state.guidelines
        .map(
          (g) => `
          <a class="list-item ${g.id === openId ? "active" : ""}" href="#/qc/${g.id}">
            <div class="list-item-main">
              <div class="list-item-title">${esc(g.name)}</div>
              <div class="list-item-sub">#${g.id} · ${fmtDate(g.created_at)}</div>
            </div>
          </a>`,
        )
        .join("")
    : `<div class="list-empty">No guidelines yet. Create one above.</div>`;

  if (openId) {
    if (state.guideline?.id !== openId) {
      state.lastQC = null;
      openGuideline(openId);
    }
  } else {
    state.guideline = null;
    $("#guideline-detail").innerHTML = $("#guideline-detail").dataset.empty;
  }
}

async function openGuideline(id) {
  const detail = $("#guideline-detail");
  detail.innerHTML = loadingHtml();
  try {
    const [guideline, summary, results] = await Promise.all([
      api(`/guidelines/${id}`),
      api(`/guidelines/${id}/qc-summary`),
      api(`/guidelines/${id}/qc-results?limit=20`),
    ]);
    state.guideline = guideline;
    renderGuideline(summary, results);
  } catch (err) {
    detail.innerHTML = `<div class="empty-state"><h3>Could not open guideline</h3><p class="muted">${esc(err.message)}</p></div>`;
  }
}

function rulesSummary(rules) {
  const parts = [];
  if (rules.min_words !== null || rules.max_words !== null) parts.push(`${rules.min_words ?? 0}–${rules.max_words ?? "∞"} words`);
  rules.banned_phrases.forEach((p) => parts.push(`no “${p}”`));
  rules.required_phrases.forEach((p) => parts.push(`must include “${p}”`));
  parts.push(`pass score ≥ ${rules.pass_score}`);
  return parts.map((p) => `<span class="badge badge-plain">${esc(p)}</span>`).join(" ");
}

function verdictCard(result) {
  return `
    <div class="verdict ${result.verdict}">
      <div class="verdict-word">${result.verdict.toUpperCase()}</div>
      <div>
        <div><strong>Score ${result.score}/5</strong> <span class="muted small">· reviewer ${esc(result.reviewer)}${result.task_id ? ` · task ${esc(result.task_id)}` : ""}</span></div>
        <div class="muted small">${result.violations.length} violation${result.violations.length === 1 ? "" : "s"}</div>
      </div>
    </div>
    ${
      result.violations.length
        ? `<div class="violations">${result.violations
            .map((v) => {
              const cls = { rule: "error", guideline: "warning", score: "plain" }[v.source];
              return `<div class="violation"><span class="badge badge-${cls}">${esc(v.source)} · ${esc(v.rule)}</span><span>${esc(v.message)}</span></div>`;
            })
            .join("")}</div>`
        : ""
    }
    ${result.feedback ? `<div class="callout"><div class="field-name">Feedback for the tasker</div>${esc(result.feedback)}</div>` : ""}`;
}

function renderGuideline(summary, results) {
  const g = state.guideline;
  const passRate = summary.pass_rate === null ? null : summary.pass_rate * 100;
  const maxViolation = Math.max(1, ...summary.top_violations.map((v) => v.count));

  $("#guideline-detail").innerHTML = `
    <div class="card fade-in">
      <div class="detail-head">
        <div>
          <h2>${esc(g.name)}</h2>
          <div class="muted small">created ${fmtDate(g.created_at)} · id ${g.id}</div>
        </div>
        <button class="btn btn-sm btn-danger" id="delete-guideline">Delete</button>
      </div>
      <div>${rulesSummary(g.rules)}</div>
      <details class="advanced"><summary>Show guideline document</summary><pre class="guideline-text">${esc(g.content)}</pre></details>
    </div>

    <div class="stats fade-in">
      <div class="stat">
        ${ring(passRate ?? 0)}
        <div>
          <div class="stat-label">Pass rate</div>
          <div class="stat-value">${passRate === null ? "—" : `${passRate.toFixed(0)}%`}</div>
        </div>
      </div>
      <div class="stat"><div><div class="stat-label">Tasks checked</div><div class="stat-value">${summary.total}</div></div></div>
      <div class="stat"><div><div class="stat-label">Passed</div><div class="stat-value" style="color:var(--accent)">${summary.passed}</div></div></div>
      <div class="stat"><div><div class="stat-label">Failed</div><div class="stat-value" style="color:var(--error)">${summary.failed}</div></div></div>
    </div>

    <form class="card fade-in" id="qc-form">
      <h2 class="card-title">Check a task</h2>
      <input class="input" id="qc-task-id" placeholder="Task ID (optional), e.g. ATLAS-001">
      <textarea class="input" id="qc-prompt" rows="2" placeholder="Prompt" required></textarea>
      <textarea class="input" id="qc-response" rows="7" placeholder="Tasker's response" required></textarea>
      <button class="btn btn-primary">Run QC</button>
      <div id="qc-result">${state.lastQC ? verdictCard(state.lastQC) : ""}</div>
    </form>

    ${
      summary.top_violations.length
        ? `<div class="card fade-in">
            <h2 class="card-title">Most broken rules</h2>
            <div class="breakdown">${summary.top_violations
              .map(
                (v) => `<div class="bar-row" style="cursor:default">
                  <span class="mono small">${esc(v.rule)}</span>
                  <span class="bar-track"><span class="bar-fill" style="width:0;background:var(--error)" data-width="${(v.count / maxViolation) * 100}%"></span></span>
                  <span class="bar-count">${v.count}</span>
                </div>`,
              )
              .join("")}</div>
          </div>`
        : ""
    }

    <div class="card fade-in">
      <div class="card-head"><h2 class="card-title">Recent results</h2><span class="muted small">${results.total} total</span></div>
      ${
        results.items.length
          ? `<div class="table-wrap"><table>
              <thead><tr><th>Task</th><th>Verdict</th><th>Score</th><th>Violations</th><th>When</th></tr></thead>
              <tbody>${results.items
                .map(
                  (r, i) => `<tr style="cursor:pointer" data-result="${i}">
                    <td class="mono nowrap">${esc(r.task_id || `#${r.id}`)}</td>
                    <td><span class="badge badge-${r.verdict === "pass" ? "ok" : "error"}">${r.verdict}</span></td>
                    <td class="mono">${r.score}/5</td>
                    <td class="muted">${r.violations.map((v) => esc(v.rule)).join(", ") || "—"}</td>
                    <td class="muted small nowrap">${fmtDate(r.created_at)}</td>
                  </tr>`,
                )
                .join("")}</tbody>
            </table></div>`
          : `<div class="list-empty">No tasks checked yet.</div>`
      }
    </div>`;

  animateIn($("#guideline-detail"));

  $$("[data-result]").forEach((row) =>
    row.addEventListener("click", () => {
      const r = results.items[Number(row.dataset.result)];
      openModal(`<h3>${esc(r.task_id || `Result #${r.id}`)}</h3>${verdictCard(r)}`);
    }),
  );

  $("#delete-guideline").onclick = async () => {
    if (!confirm(`Delete guideline "${g.name}" and its QC results?`)) return;
    try {
      await api(`/guidelines/${g.id}`, { method: "DELETE" });
      toast("Guideline deleted");
      state.guideline = null;
      location.hash = "#/qc";
    } catch (err) {
      toast(err.message, "error");
    }
  };

  $("#qc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $("button", e.currentTarget);
    setLoading(button, true, "Checking…");
    try {
      const result = await api(`/guidelines/${g.id}/qc`, {
        method: "POST",
        body: {
          task_id: $("#qc-task-id").value.trim() || null,
          prompt: $("#qc-prompt").value,
          response: $("#qc-response").value,
        },
      });
      state.lastQC = result;
      toast(`QC ${result.verdict.toUpperCase()} · score ${result.score}/5`, result.verdict === "pass" ? "ok" : "error");
      await openGuideline(g.id); // refresh summary + history; the verdict card stays on screen
    } catch (err) {
      toast(err.message, "error");
      setLoading(button, false);
    }
  });
}

// ======================================================================
// Start
// ======================================================================

async function init() {
  // Remember the "nothing selected" placeholders so they can be shown again later.
  $("#dataset-detail").dataset.empty = $("#dataset-detail").innerHTML;
  $("#guideline-detail").dataset.empty = $("#guideline-detail").innerHTML;

  checkHealth();
  setInterval(checkHealth, 15000);
  try {
    const checks = await api("/checks");
    state.checks = Object.fromEntries(checks.map((c) => [c.name, c]));
  } catch {
    /* the page still works; issue bars just use the default colour */
  }
  if (!location.hash) location.hash = "#/datasets";
  else route();
}

init();
