/*
 * API reference page (/docs).
 *
 * Everything on this page is generated from /openapi.json, the description of the API
 * that FastAPI writes automatically from the routes and Pydantic models. Add an endpoint
 * in Python and it shows up here with no extra work.
 *
 *   1. Helpers           – escaping, copy-to-clipboard, toasts
 *   2. Schema tools      – resolve $refs, describe types, build example values
 *   3. Syntax colouring  – tiny highlighters for JSON, bash, Python and JavaScript
 *   4. Code samples      – cURL / Python / JavaScript for every endpoint
 *   5. Rendering         – intro, quick start, conventions and one section per endpoint
 *   6. Try-it console    – send real requests from the page
 *   7. Navigation        – search, scroll-spy, deep links
 */

// ======================================================================
// 1. Helpers
// ======================================================================

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const BASE = location.origin;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Very small markdown: `code` and **bold**, applied after escaping. */
function md(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function toast(message, type = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${type === "error" ? "error" : ""}`;
  el.textContent = message;
  const box = $("#toasts");
  box.appendChild(el);
  while (box.children.length > 3) box.firstElementChild.remove();
  setTimeout(() => el.remove(), 2500);
}

const COPY_ICON = `<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>`;

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied to clipboard");
  } catch {
    toast("Could not copy", "error");
  }
}

// Remember the last dataset / guideline created from this page, to pre-fill the next request.
const memory = {
  get: (key) => localStorage.getItem(`dq-docs:${key}`),
  set: (key, value) => localStorage.setItem(`dq-docs:${key}`, value),
};

// ======================================================================
// 2. Schema tools
// ======================================================================

let SPEC = null;

function resolve(schema) {
  let s = schema || {};
  let guard = 0;
  while (s.$ref && guard++ < 10) s = SPEC.components.schemas[s.$ref.split("/").pop()] || {};
  return s;
}
const refName = (schema) => (schema?.$ref ? schema.$ref.split("/").pop() : null);

/** Split `anyOf: [X, null]` into (X, nullable). */
function unwrap(schema) {
  if (schema?.anyOf) {
    const nonNull = schema.anyOf.filter((s) => s.type !== "null");
    const nullable = nonNull.length < schema.anyOf.length;
    if (nonNull.length === 1) return { schema: { ...schema, ...nonNull[0], anyOf: undefined }, nullable };
    return { schema, nullable };
  }
  return { schema: schema || {}, nullable: false };
}

/** Human-readable type, e.g. "integer", "string | null", "array of IssueOut". */
function typeLabel(raw) {
  const { schema, nullable } = unwrap(raw);
  let label;
  if (schema.$ref) label = refName(schema);
  else if (schema.anyOf) label = schema.anyOf.map(typeLabel).join(" | ");
  else if (schema.type === "array") label = `array of ${typeLabel(schema.items)}`;
  else if (schema.type === "object" && schema.additionalProperties) label = `object<string, ${typeLabel(schema.additionalProperties)}>`;
  else if (schema.format === "binary" || schema.contentMediaType) label = "file";
  else if (schema.format === "date-time") label = "datetime";
  else if (schema.enum) label = "enum";
  else label = schema.type || "any";
  return nullable ? `${label} | null` : label;
}

/** Small chips for limits, defaults and allowed values. */
function constraints(raw) {
  const { schema } = unwrap(raw);
  const out = [];
  const choices = schema.enum || schema.pattern?.match(/^\^\(([^)]+)\)\$$/)?.[1].split("|");
  if (choices) out.push(`one of: ${choices.join(", ")}`);
  if (schema.const !== undefined) out.push(`always ${JSON.stringify(schema.const)}`);
  if (schema.minimum !== undefined) out.push(`min ${schema.minimum}`);
  if (schema.maximum !== undefined) out.push(`max ${schema.maximum}`);
  if (schema.minLength !== undefined) out.push(`min length ${schema.minLength}`);
  if (schema.maxLength !== undefined) out.push(`max length ${schema.maxLength}`);
  if (schema.minItems !== undefined) out.push(`min items ${schema.minItems}`);
  if (raw?.default !== undefined) out.push(`default ${JSON.stringify(raw.default)}`);
  return out;
}

/** Object schema behind a field (directly, via $ref, or as array items), for nested field lists. */
function nestedObject(raw) {
  const { schema } = unwrap(raw);
  const target = schema.type === "array" ? resolve(schema.items) : resolve(schema);
  return target.properties ? target : null;
}

// Realistic example values by field name, used when the type matches.
const EXAMPLES = {
  id: 1, dataset_id: 1, guideline_id: 1, record_index: 4,
  name: "sft_sample.jsonl", filename: "sft_sample.jsonl", created_at: "2026-12-04T06:50:45Z",
  total_records: 16, valid_records: 11, quality_score: 37.5,
  issue_counts: { duplicate: 3, empty_field: 1, length_outlier: 2, malformed: 2, pii: 2 },
  check: "pii", severity: "error", message: "Possible email in response: p*********om", total: 10,
  prompt: "What is the capital of France?", response: "The capital of France is Paris.", is_valid: true,
  judge_model: "heuristic-v1", score: 4, reasoning: "response addresses the prompt's key terms",
  judged: 11, failed: [], mean_score: 4.182, score_distribution: { 1: 1, 4: 5, 5: 5 },
  paired_records: 10, exact_agreement: 0.4, within_one_agreement: 0.8, mean_absolute_error: 0.8,
  cohen_kappa: 0.118, quadratic_weighted_kappa: 0.352, spearman: 0.41,
  content: "# Project Atlas guidelines\n4.1 Responses must be 60-300 words.", min_words: 60, max_words: 300,
  banned_phrases: ["as an ai", "i'm sorry"], required_phrases: ["```python"], pass_score: 4,
  task_id: "ATLAS-002", verdict: "fail", source: "rule", rule: "banned_phrase",
  feedback: "Remove 'As an AI' and add a ```python example.", reviewer: "heuristic-v1",
  passed: 1, pass_rate: 0.3333, count: 2, status: "ok",
};

const OVERRIDES = {
  "GET /health": { status: "ok" },
  "GET /checks": [{ name: "pii", severity: "error", description: "Personal data such as emails, phone numbers, Aadhaar or PAN." }],
  "POST /guidelines": {
    name: "Project Atlas",
    content: "# Project Atlas guidelines\n4.1 Responses must be 60-300 words.\n5.2 Do not say 'As an AI'.",
    rules: { min_words: 60, max_words: 300, banned_phrases: ["as an ai"], required_phrases: ["```python"], pass_score: 4 },
  },
  "PUT /datasets/{dataset_id}/human-labels": { labels: [{ record_index: 0, score: 5 }, { record_index: 15, score: 1 }] },
  "POST /guidelines/{guideline_id}/qc": {
    task_id: "ATLAS-002",
    prompt: "How do I reverse a list in Python?",
    response: "As an AI, I think you should use numbers[::-1] to reverse the list.",
  },
};

function matchesType(value, schema) {
  const t = schema.type;
  if (t === "array") return Array.isArray(value);
  if (t === "object") return value && typeof value === "object" && !Array.isArray(value);
  if (t === "integer") return Number.isInteger(value);
  if (t === "number") return typeof value === "number";
  if (t === "string") return typeof value === "string";
  if (t === "boolean") return typeof value === "boolean";
  return false;
}

/** Build an example value for a schema. */
function example(raw, key, depth = 0) {
  if (depth > 6) return null;
  const { schema: unwrapped } = unwrap(raw);
  const schema = unwrapped.$ref ? { ...resolve(unwrapped), default: raw?.default } : unwrapped;
  if (key && key in EXAMPLES && matchesType(EXAMPLES[key], schema)) return EXAMPLES[key];
  if (raw?.default !== undefined && raw.default !== null) return raw.default;
  const choices = schema.enum || schema.pattern?.match(/^\^\(([^)]+)\)\$$/)?.[1].split("|");
  if (choices) return choices[0];
  if (schema.anyOf) return example(schema.anyOf[0], key, depth + 1);
  switch (schema.type) {
    case "object":
      if (schema.properties) {
        return Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, example(v, k, depth + 1)]));
      }
      if (schema.additionalProperties) return { key: example(schema.additionalProperties, null, depth + 1) };
      return {};
    case "array":
      return [example(schema.items, key, depth + 1)];
    case "integer":
      return schema.minimum ?? 1;
    case "number":
      return schema.minimum ?? 1.5;
    case "boolean":
      return true;
    case "string":
      if (schema.format === "date-time") return "2026-12-04T06:50:45Z";
      if (schema.format === "binary") return "(file)";
      return "string";
    default:
      return null;
  }
}

// ======================================================================
// 3. Syntax colouring
// ======================================================================

function highlightJSON(value) {
  const text = esc(typeof value === "string" ? value : JSON.stringify(value, null, 2));
  return text.replace(
    /(&quot;(?:\\.|(?!&quot;).)*?&quot;)(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (match, str, colon, bool) => {
      if (str) return colon ? `<span class="t-key">${str}</span>${colon}` : `<span class="t-str">${str}</span>`;
      if (bool) return `<span class="t-bool">${match}</span>`;
      if (match === "null") return `<span class="t-null">${match}</span>`;
      return `<span class="t-num">${match}</span>`;
    },
  );
}

const KEYWORDS = {
  bash: ["curl"],
  python: ["import", "from", "as", "with", "open", "print", "for", "in", "None", "True", "False"],
  js: ["const", "let", "await", "new", "async", "function", "return"],
};

/** Tokenise code into comments, strings, flags and keywords; everything else is escaped as plain text. */
function highlightCode(code, lang) {
  const kw = KEYWORDS[lang] || [];
  const pattern = /(#[^\n]*|\/\/[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\s-[A-Za-z]\b|\s--[a-z-]+)|\b([A-Za-z_]+)\b/g;
  let html = "";
  let last = 0;
  for (const m of code.matchAll(pattern)) {
    html += esc(code.slice(last, m.index));
    const [whole, comment, str, flag, word] = m;
    if (comment && !(lang === "bash" && comment.startsWith("//"))) html += `<span class="t-com">${esc(comment)}</span>`;
    else if (str) html += `<span class="t-str">${esc(str)}</span>`;
    else if (flag && lang === "bash") html += `<span class="t-flag">${esc(flag)}</span>`;
    else if (word && kw.includes(word)) html += `<span class="t-kw">${esc(word)}</span>`;
    else html += esc(whole);
    last = m.index + whole.length;
  }
  return html + esc(code.slice(last));
}

// ======================================================================
// 4. Code samples
// ======================================================================

const LANGS = [
  ["curl", "cURL", "bash"],
  ["python", "Python", "python"],
  ["js", "JavaScript", "js"],
];
let currentLang = localStorage.getItem("dq-docs:lang") || "curl";

const exampleFile = (path) => (path.startsWith("/guidelines") ? "guidelines.md" : "sft_sample.jsonl");
const examplePath = (path) => path.replace(/\{[^}]+\}/g, "1");

function requestBodyInfo(op, key) {
  const content = op.requestBody?.content || {};
  const media = Object.keys(content)[0];
  if (!media) return null;
  const schema = content[media].schema;
  const resolved = resolve(unwrap(schema).schema);
  const value = key in OVERRIDES ? OVERRIDES[key] : example(schema);
  return { media, schema, resolved, value, required: !!op.requestBody.required };
}

function samples(ep) {
  const { method, path, op, key } = ep;
  const url = `${BASE}${examplePath(path)}`;
  const body = requestBodyInfo(op, key);
  const M = method.toUpperCase();
  const isForm = body?.media === "multipart/form-data";
  const formFields = isForm
    ? Object.entries(body.resolved.properties || {}).filter(([k]) => (body.resolved.required || []).includes(k))
    : [];
  const json = body && !isForm ? JSON.stringify(body.value, null, 2) : null;
  const pyFn = method.toLowerCase();

  const curl = [`curl${M === "GET" ? "" : ` -X ${M}`} ${url}`];
  if (isForm) formFields.forEach(([k, v]) => curl.push(`  -F "${k}=${typeLabel(v) === "file" ? `@${exampleFile(path)}` : example(v, k)}"`));
  if (json) curl.push(`  -H "Content-Type: application/json"`, `  -d '${JSON.stringify(body.value)}'`);

  const py = ["import requests", "", `BASE = "${BASE}"`, ""];
  let pyArgs = `f"{BASE}${examplePath(path)}"`;
  if (isForm) {
    const files = formFields.filter(([, v]) => typeLabel(v) === "file").map(([k]) => `"${k}": open("${exampleFile(path)}", "rb")`);
    pyArgs += `, files={${files.join(", ")}}`;
  }
  if (json) pyArgs += `, json=${pythonLiteral(body.value)}`;
  py.push(`r = requests.${pyFn}(${pyArgs})`);
  py.push(ep.noContent ? "print(r.status_code)  # 204 = done, no body" : "print(r.status_code, r.json())");

  const js = [];
  if (isForm) {
    js.push("const form = new FormData();");
    formFields.forEach(([k, v]) =>
      js.push(typeLabel(v) === "file" ? `form.append("${k}", fileInput.files[0]);  // an <input type="file">` : `form.append("${k}", "${example(v, k)}");`),
    );
    js.push("");
  }
  const opts = [];
  if (M !== "GET") opts.push(`method: "${M}"`);
  if (json) opts.push(`headers: { "Content-Type": "application/json" }`, `body: JSON.stringify(${JSON.stringify(body.value, null, 2).replace(/\n/g, "\n  ")})`);
  if (isForm) opts.push("body: form");
  js.push(opts.length ? `const res = await fetch("${url}", {\n  ${opts.join(",\n  ")},\n});` : `const res = await fetch("${url}");`);
  js.push(ep.noContent ? "console.log(res.status);  // 204 = done, no body" : "console.log(await res.json());");

  return { curl: curl.join(" \\\n"), python: py.join("\n"), js: js.join("\n") };
}

function pythonLiteral(value, indent = "") {
  if (value === null) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (Array.isArray(value)) return `[${value.map((v) => pythonLiteral(v, indent)).join(", ")}]`;
  if (typeof value === "object") {
    const inner = indent + "    ";
    const entries = Object.entries(value).map(([k, v]) => `${inner}"${k}": ${pythonLiteral(v, inner)}`);
    return entries.length > 1 ? `{\n${entries.join(",\n")},\n${indent}}` : `{${Object.entries(value).map(([k, v]) => `"${k}": ${pythonLiteral(v, indent)}`).join("")}}`;
  }
  return JSON.stringify(value);
}

function codePanel(ep) {
  const code = samples(ep);
  ep.samples = code;
  return `
    <div class="code-panel" data-samples>
      <div class="code-head">
        <span class="code-title"><span class="${`c-${ep.method}`} mono">${ep.method.toUpperCase()}</span> ${esc(ep.path)}</span>
        ${LANGS.map(([id, label]) => `<button class="code-tab ${id === currentLang ? "active" : ""}" data-lang="${id}">${label}</button>`).join("")}
        <button class="copy-btn" data-copy-sample title="Copy">${COPY_ICON}</button>
      </div>
      ${LANGS.map(([id, , hl]) => `<pre class="code" data-lang-body="${id}" ${id === currentLang ? "" : "hidden"}>${highlightCode(code[id], hl)}</pre>`).join("")}
    </div>`;
}

// ======================================================================
// 5. Rendering
// ======================================================================

const STATUS_TEXT = { 200: "OK", 201: "Created", 204: "No content", 404: "Not found", 413: "Too large", 422: "Validation error", 502: "Upstream error" };

function fieldList(schema, depth = 0) {
  const props = Object.entries(schema.properties || {});
  if (!props.length) return `<div class="fields"><div class="field"><span class="muted small">No fields.</span></div></div>`;
  const required = schema.required || [];
  return `<div class="fields">${props
    .map(([name, field]) => {
      const nested = depth < 3 ? nestedObject(field) : null;
      const chips = constraints(field);
      return `
        <div class="field">
          <div class="field-top">
            <span class="field-name">${esc(name)}</span>
            <span class="field-type">${esc(typeLabel(field))}</span>
            ${required.includes(name) ? `<span class="req">required</span>` : ""}
          </div>
          ${field.description || resolve(field).description ? `<p class="field-desc">${md(field.description || resolve(field).description)}</p>` : ""}
          ${chips.length ? `<div class="constraints">${chips.map((c) => `<span class="constraint">${esc(c)}</span>`).join("")}</div>` : ""}
          ${nested ? `<details class="nested"><summary>${esc(refName(unwrap(field).schema) || refName(unwrap(field).schema.items) || "fields")}</summary>${fieldList(nested, depth + 1)}</details>` : ""}
        </div>`;
    })
    .join("")}</div>`;
}

function paramList(params) {
  return `<div class="fields">${params
    .map((p) => {
      const chips = constraints(p.schema);
      return `
        <div class="field">
          <div class="field-top">
            <span class="field-name">${esc(p.name)}</span>
            <span class="field-type">${esc(typeLabel(p.schema))}</span>
            <span class="field-in">${p.in}</span>
            ${p.required ? `<span class="req">required</span>` : `<span class="opt">optional</span>`}
          </div>
          ${p.description ? `<p class="field-desc">${md(p.description)}</p>` : ""}
          ${chips.length ? `<div class="constraints">${chips.map((c) => `<span class="constraint">${esc(c)}</span>`).join("")}</div>` : ""}
        </div>`;
    })
    .join("")}</div>`;
}

/** Responses from the spec, plus the 404 that FastAPI can't know about (raised with HTTPException). */
function responseList(ep) {
  const entries = Object.entries(ep.op.responses);
  if (/\{\w+_id\}/.test(ep.path) && !ep.op.responses["404"]) entries.push(["404", { description: "The id in the path doesn't exist." }]);
  entries.sort((a, b) => Number(a[0]) - Number(b[0]));
  return `<div class="responses">${entries
    .map(([code, resp]) => {
      const schema = resp.content?.["application/json"]?.schema;
      const resolved = schema ? resolve(unwrap(schema).schema) : null;
      const cls = `s${code[0]}`;
      let body = "";
      if (code === "422") {
        body = `<p class="field-desc" style="margin:0 0 10px">The request didn't pass validation. <code>detail</code> lists each problem with its location, e.g.</p>
          <pre class="code" style="padding:0">${highlightJSON({ detail: [{ loc: ["body", "limit"], msg: "Input should be less than or equal to 500", type: "less_than_equal" }] })}</pre>`;
      } else if (code === "404") {
        body = `<pre class="code" style="padding:0">${highlightJSON({ detail: `${ep.path.includes("guideline") ? "Guideline" : "Dataset"} 1 not found` })}</pre>`;
      } else if (resolved?.properties) {
        body = fieldList(resolved);
      } else if (resolved?.type === "array" && resolve(resolved.items).properties) {
        body = `<p class="field-desc" style="margin:0 0 10px">A JSON array. Each item:</p>${fieldList(resolve(resolved.items))}`;
      } else if (code === "204") {
        body = `<p class="field-desc" style="margin:0">Success with an empty body.</p>`;
      }
      const description = resp.description && resp.description !== "Successful Response" ? resp.description : STATUS_TEXT[code] || "";
      return `
        <details class="response-item" ${code.startsWith("2") ? "open" : ""}>
          <summary>
            <span class="status-code ${cls}">${code}</span>
            <span class="resp-desc">${esc(description)}</span>
            ${schema ? `<span class="field-type">${esc(typeLabel(schema))}</span>` : ""}
            <span class="chev">▶</span>
          </summary>
          ${body ? `<div class="response-body">${body}</div>` : ""}
        </details>`;
    })
    .join("")}</div>`;
}

function successExample(ep) {
  if (ep.key in OVERRIDES && ep.method === "get") return OVERRIDES[ep.key];
  const code = Object.keys(ep.op.responses).find((c) => c.startsWith("2"));
  const schema = ep.op.responses[code]?.content?.["application/json"]?.schema;
  return { code, value: schema ? example(schema) : null };
}

function pathHtml(path) {
  return esc(path).replace(/\{([^}]+)\}/g, '<span class="path-param">{$1}</span>');
}

const slug = (method, path) => `${method}-${path.replace(/[{}]/g, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`;

function endpointHtml(ep) {
  const { method, path, op } = ep;
  const params = (op.parameters || []).slice().sort((a, b) => (a.in === b.in ? 0 : a.in === "path" ? -1 : 1));
  const body = requestBodyInfo(op, ep.key);
  const success = successExample(ep);
  const exampleValue = success.value !== undefined ? success.value : success;
  const successCode = success.code || "200";

  return `
    <section class="endpoint" id="${ep.id}" data-endpoint="${ep.id}">
      <h3 class="ep-title">${esc(op.summary || path)} <a class="anchor" href="#${ep.id}" title="Link to this endpoint">#</a></h3>
      <div class="ep-line">
        <span class="method m-${method}">${method.toUpperCase()}</span>
        <span class="ep-path">${pathHtml(path)}</span>
        <button class="copy-btn" data-copy="${esc(BASE + path)}" title="Copy URL">${COPY_ICON}</button>
        <span class="spacer"></span>
        <button class="btn btn-sm btn-primary" data-try="${ep.id}">
          <svg viewBox="0 0 24 24" style="width:14px;height:14px"><path d="M6 4l14 8-14 8z"/></svg> Try it
        </button>
      </div>
      ${op.description ? `<p class="ep-desc">${md(op.description)}</p>` : ""}
      <div class="console-slot"></div>

      <div class="ep-grid">
        <div class="ep-doc">
          ${params.length ? `<div><div class="doc-h">Parameters</div>${paramList(params)}</div>` : ""}
          ${
            body
              ? `<div><div class="doc-h">Request body <span class="media">${esc(body.media)}</span>${body.required ? "" : `<span class="opt">optional</span>`}</div>
                 ${body.resolved.properties ? fieldList(body.resolved) : `<p class="muted">${esc(typeLabel(body.schema))}</p>`}</div>`
              : ""
          }
          <div><div class="doc-h">Responses</div>${responseList(ep)}</div>
        </div>
        <div class="ep-side">
          ${codePanel(ep)}
          ${
            ep.noContent
              ? ""
              : `<div class="code-panel compact">
                  <div class="code-head">
                    <span class="code-title"><span class="status-code s2">${successCode}</span> Example response</span>
                    <button class="copy-btn" data-copy-json title="Copy">${COPY_ICON}</button>
                  </div>
                  <pre class="code" data-json>${highlightJSON(exampleValue)}</pre>
                </div>`
          }
        </div>
      </div>
    </section>`;
}

function introHtml() {
  const info = SPEC.info;
  const curl = (code) => `<div class="code-panel compact"><pre class="code">${highlightCode(code, "bash")}</pre></div>`;
  const statuses = [
    ["200", "OK: the response body has the data."],
    ["201", "Created: a dataset, guideline or QC result was stored."],
    ["204", "Done: nothing to return (deletes, saving human scores)."],
    ["404", "The id in the URL doesn't exist."],
    ["413", "Uploaded file is larger than MAX_UPLOAD_MB (20 MB by default)."],
    ["422", "The request is invalid: wrong type, missing field, bad file or value out of range."],
    ["502", "The Claude judge or reviewer failed (only when JUDGE_PROVIDER=claude)."],
  ];

  return `
    <section class="doc-block hero" id="introduction">
      <div class="eyebrow">API reference</div>
      <h1>${esc(info.title)} <span class="version">v${esc(info.version)}</span><span class="version accent">OpenAPI ${esc(SPEC.openapi)}</span></h1>
      <p class="lead">${md(info.description || "")}</p>
      <div class="base-url">
        <span class="label">Base URL</span><code>${esc(BASE)}</code>
        <button class="copy-btn" data-copy="${esc(BASE)}">${COPY_ICON}</button>
      </div>
      <div class="hero-actions">
        <a class="btn btn-primary" href="#quick-start">Quick start</a>
        <a class="btn" href="/">Open dashboard</a>
        <a class="btn" href="/openapi.json" target="_blank">openapi.json</a>
      </div>
    </section>

    <section class="doc-block" id="quick-start">
      <h2 class="section-title">Quick start</h2>
      <p class="section-lead">Three requests from raw file to quality report. Every endpoint below has a <strong>Try it</strong> button too.</p>
      <div class="steps">
        <div class="step">
          <span class="step-num">1</span>
          <h3>Upload a dataset</h3>
          <p>Send a JSONL, JSON or CSV file. The response includes the dataset <code>id</code> and its quality score.</p>
          ${curl(`curl -X POST ${BASE}/datasets \\\n  -F "file=@sft_sample.jsonl"`)}
        </div>
        <div class="step">
          <span class="step-num">2</span>
          <h3>Read the issues</h3>
          <p>Every broken, duplicate, outlier or PII record, with the reason. Filter with <code>?check=pii</code>.</p>
          ${curl(`curl ${BASE}/datasets/1/issues`)}
        </div>
        <div class="step">
          <span class="step-num">3</span>
          <h3>Score with the judge</h3>
          <p>Rate each training-safe record from 1 to 5, then compare with human scores via <code>/agreement</code>.</p>
          ${curl(`curl -X POST ${BASE}/datasets/1/judge`)}
        </div>
      </div>
    </section>

    <section class="doc-block" id="conventions">
      <h2 class="section-title">Conventions & errors</h2>
      <p class="section-lead">Rules that hold for every endpoint.</p>
      <div class="conventions">
        <div class="convention"><h3>JSON in, JSON out</h3><p>Request and response bodies are JSON, except file uploads, which use <code>multipart/form-data</code>. No authentication is needed.</p></div>
        <div class="convention"><h3>Pagination</h3><p>List endpoints that can grow take <code>limit</code> and <code>offset</code> and return <code>{"total": 120, "items": [...]}</code>, so you know how many pages there are.</p></div>
        <div class="convention"><h3>Record numbers</h3><p><code>record_index</code> is the record's position in the uploaded file, starting at 0. Blank lines in a JSONL file are skipped.</p></div>
        <div class="convention"><h3>Errors</h3><p>Every error has a <code>detail</code> field: a message string, or for validation errors a list of problems with their location.</p></div>
      </div>
      <div class="table-wrap" style="margin-top:16px">
        <table class="status-table">
          <thead><tr><th>Status</th><th>Meaning</th></tr></thead>
          <tbody>${statuses.map(([c, t]) => `<tr><td class="status-code s${c[0]}">${c}</td><td class="muted">${t}</td></tr>`).join("")}</tbody>
        </table>
      </div>
    </section>`;
}

// ======================================================================
// 6. Try-it console
// ======================================================================

function idMemoryKey(name) {
  return name.endsWith("_id") ? name : null;
}

function consoleHtml(ep) {
  const params = ep.op.parameters || [];
  const pathParams = params.filter((p) => p.in === "path");
  const queryParams = params.filter((p) => p.in === "query");
  const body = requestBodyInfo(ep.op, ep.key);

  const input = (p) => {
    const remembered = idMemoryKey(p.name) && memory.get(p.name);
    const { schema } = unwrap(p.schema);
    const choices = schema.pattern?.match(/^\^\(([^)]+)\)\$$/)?.[1].split("|") || (schema.type === "boolean" ? ["true", "false"] : null);
    const control = choices
      ? `<select class="input" data-param="${p.name}" data-in="${p.in}"><option value="">(not set)</option>${choices.map((c) => `<option>${c}</option>`).join("")}</select>`
      : `<input class="input" data-param="${p.name}" data-in="${p.in}" value="${esc(p.in === "path" ? remembered || "1" : "")}" placeholder="${esc(p.schema.default ?? "")}">`;
    return `<div class="console-field"><label>${esc(p.name)} <span class="hint">${esc(typeLabel(p.schema))}${p.required ? " · required" : ""}</span></label>${control}</div>`;
  };

  let bodyHtml = "";
  if (body?.media === "multipart/form-data") {
    bodyHtml = `<div class="group-label">Form fields</div>${Object.entries(body.resolved.properties || {})
      .map(([k, v]) => {
        const req = (body.resolved.required || []).includes(k);
        const field =
          typeLabel(v) === "file"
            ? `<input class="input" type="file" data-form="${k}" data-file>`
            : k === "rules"
              ? `<textarea class="input" data-form="${k}" rows="4" placeholder='{"min_words": 60, "banned_phrases": ["as an ai"]}'></textarea>`
              : `<input class="input" data-form="${k}" value="${esc(v.default ?? "")}" placeholder="${req ? "" : "optional"}">`;
        return `<div class="console-field"><label>${esc(k)} <span class="hint">${esc(typeLabel(v))}${req ? " · required" : ""}</span></label>${field}</div>`;
      })
      .join("")}`;
  } else if (body) {
    bodyHtml = `<div class="group-label">JSON body</div>
      <div class="console-field"><textarea class="input" data-json-body spellcheck="false">${esc(JSON.stringify(body.value, null, 2))}</textarea></div>`;
  }

  return `
    <div class="console">
      <div class="console-head">
        <span class="method m-${ep.method}" style="min-width:auto;padding:2px 8px;font-size:11px">${ep.method.toUpperCase()}</span>
        <strong>${esc(ep.op.summary || ep.path)}</strong>
        <span class="spacer" style="flex:1"></span>
        <button class="icon-btn" data-close-console title="Close">✕</button>
      </div>
      <div class="console-grid">
        <form class="console-form">
          ${pathParams.length ? `<div class="group-label">Path</div>${pathParams.map(input).join("")}` : ""}
          ${queryParams.length ? `<div class="group-label">Query</div>${queryParams.map(input).join("")}` : ""}
          ${bodyHtml}
          ${!pathParams.length && !queryParams.length && !body ? `<p class="muted small">This endpoint takes no input.</p>` : ""}
          <div class="console-url" data-url></div>
          <div class="console-actions">
            <button class="btn btn-primary" type="submit">Send request</button>
            ${body && body.media !== "multipart/form-data" ? `<button class="btn" type="button" data-reset-body>Reset body</button>` : ""}
          </div>
        </form>
        <div class="console-out">
          <div class="out-head" data-out-head>Response</div>
          <div class="out-body" data-out-body><div class="out-empty">Press <strong>Send request</strong> to call the live API.</div></div>
        </div>
      </div>
    </div>`;
}

function buildRequest(ep, root) {
  let path = ep.path;
  const query = new URLSearchParams();
  $$("[data-param]", root).forEach((el) => {
    const value = el.value.trim();
    if (el.dataset.in === "path") path = path.replace(`{${el.dataset.param}}`, encodeURIComponent(value));
    else if (value !== "") query.set(el.dataset.param, value);
  });
  const qs = query.toString();
  return { path: qs ? `${path}?${qs}` : path };
}

function updateUrlPreview(ep, root) {
  const { path } = buildRequest(ep, root);
  $("[data-url]", root).innerHTML = `<span class="c-${ep.method}">${ep.method.toUpperCase()}</span> <span class="c-host">${esc(BASE)}</span>${esc(path)}`;
}

function openConsole(ep) {
  const section = document.getElementById(ep.id);
  const slot = $(".console-slot", section);
  if (slot.innerHTML) {
    slot.innerHTML = "";
    return;
  }
  slot.innerHTML = consoleHtml(ep);
  const root = slot.firstElementChild;
  updateUrlPreview(ep, root);
  $$("[data-param]", root).forEach((el) => el.addEventListener("input", () => updateUrlPreview(ep, root)));
  $("[data-close-console]", root).addEventListener("click", () => (slot.innerHTML = ""));
  $("[data-reset-body]", root)?.addEventListener("click", () => {
    $("[data-json-body]", root).value = JSON.stringify(requestBodyInfo(ep.op, ep.key).value, null, 2);
  });
  $("form", root).addEventListener("submit", (e) => {
    e.preventDefault();
    send(ep, root, e.submitter || $("button[type=submit]", root));
  });
  root.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function send(ep, root, button) {
  const { path } = buildRequest(ep, root);
  const options = { method: ep.method.toUpperCase(), headers: {} };
  const jsonBox = $("[data-json-body]", root);
  const formInputs = $$("[data-form]", root);
  const head = $("[data-out-head]", root);
  const out = $("[data-out-body]", root);

  try {
    if (jsonBox) {
      const text = jsonBox.value.trim();
      if (text) {
        JSON.parse(text); // fail early with a clear message
        options.headers["Content-Type"] = "application/json";
        options.body = text;
      }
    } else if (formInputs.length) {
      const form = new FormData();
      formInputs.forEach((el) => {
        if (el.type === "file") {
          if (el.files[0]) form.append(el.dataset.form, el.files[0]);
        } else if (el.value.trim() !== "") form.append(el.dataset.form, el.value.trim());
      });
      options.body = form;
    }
  } catch (err) {
    head.innerHTML = `<span class="status-pill s4">Invalid JSON</span>`;
    out.innerHTML = `<div class="out-empty">${esc(err.message)}</div>`;
    return;
  }

  button.disabled = true;
  const label = button.innerHTML;
  button.innerHTML = `<span class="spinner"></span>Sending…`;
  const started = performance.now();
  try {
    const res = await fetch(path, options);
    const ms = Math.round(performance.now() - started);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    const cls = `s${String(res.status)[0]}`;
    head.innerHTML = `
      <span class="status-pill ${cls} status-code">${res.status} ${esc(res.statusText || STATUS_TEXT[res.status] || "")}</span>
      <span>${ms} ms</span><span>·</span><span>${text.length} bytes</span>
      <span style="flex:1"></span>
      ${text ? `<button class="copy-btn" data-copy-out>${COPY_ICON} Copy</button>` : ""}`;
    out.innerHTML = text
      ? `<pre class="code">${typeof data === "string" ? esc(data) : highlightJSON(data)}</pre>`
      : `<div class="out-empty">No content. The request succeeded with an empty body.</div>`;
    $("[data-copy-out]", head)?.addEventListener("click", () => copy(typeof data === "string" ? data : JSON.stringify(data, null, 2)));

    // Remember new ids so the next request is pre-filled with them.
    if (res.ok && data && typeof data === "object" && !Array.isArray(data) && data.id) {
      if (ep.path === "/datasets") memory.set("dataset_id", data.id);
      if (ep.path.startsWith("/guidelines") && ep.method === "post" && !ep.path.includes("qc")) memory.set("guideline_id", data.id);
    }
  } catch (err) {
    head.innerHTML = `<span class="status-pill s5">Network error</span>`;
    out.innerHTML = `<div class="out-empty">${esc(err.message)}. Is the server running?</div>`;
  } finally {
    button.disabled = false;
    button.innerHTML = label;
  }
}

// ======================================================================
// 7. Navigation, search and start-up
// ======================================================================

const ENDPOINTS = [];

function navHtml(groups) {
  const start = `
    <div class="nav-group" data-group>
      <div class="nav-group-title">Getting started</div>
      <a class="nav-item" href="#introduction" data-nav="introduction" data-search="introduction overview base url">Introduction</a>
      <a class="nav-item" href="#quick-start" data-nav="quick-start" data-search="quick start example curl">Quick start</a>
      <a class="nav-item" href="#conventions" data-nav="conventions" data-search="conventions errors status codes pagination">Conventions & errors</a>
    </div>`;
  return (
    start +
    groups
      .map(
        (g) => `
      <div class="nav-group" data-group>
        <div class="nav-group-title">${esc(g.name)}</div>
        ${g.endpoints
          .map(
            (ep) => `<a class="nav-item" href="#${ep.id}" data-nav="${ep.id}" data-search="${esc(`${ep.method} ${ep.path} ${ep.op.summary || ""} ${g.name}`.toLowerCase())}">
              <span class="mini-method c-${ep.method}">${ep.method === "delete" ? "DEL" : ep.method.toUpperCase()}</span>${esc(ep.op.summary || ep.path)}</a>`,
          )
          .join("")}
      </div>`,
      )
      .join("") +
    `<div class="nav-empty" id="nav-empty" hidden>No endpoint matches.</div>`
  );
}

function wireSearch() {
  const input = $("#search");
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    let any = false;
    $$("[data-group]").forEach((group) => {
      let visible = 0;
      $$("[data-search]", group).forEach((item) => {
        const show = !q || item.dataset.search.includes(q) || item.textContent.toLowerCase().includes(q);
        item.hidden = !show;
        if (show) visible++;
      });
      group.hidden = visible === 0;
      if (visible) any = true;
    });
    $("#nav-empty").hidden = any;
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const first = $$("[data-search]").find((i) => !i.hidden && !i.closest("[data-group]").hidden);
      if (first) location.hash = first.getAttribute("href");
    }
    if (e.key === "Escape") {
      input.value = "";
      input.dispatchEvent(new Event("input"));
      input.blur();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
      e.preventDefault();
      input.focus();
    }
  });
}

/** Highlight the nav entry for the section currently on screen. */
function wireScrollSpy() {
  const items = Object.fromEntries($$("[data-nav]").map((a) => [a.dataset.nav, a]));
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        $$(".nav-item.active").forEach((a) => a.classList.remove("active"));
        const item = items[entry.target.id];
        if (item) {
          item.classList.add("active");
          item.scrollIntoView({ block: "nearest" });
        }
      });
    },
    { rootMargin: "-15% 0px -75% 0px" },
  );
  $$("#docs-main section[id]").forEach((s) => observer.observe(s));
}

function wireEvents() {
  const main = $("#docs-main");
  main.addEventListener("click", (e) => {
    const t = e.target.closest("button, a");
    if (!t) return;
    if (t.dataset.try) openConsole(ENDPOINTS.find((ep) => ep.id === t.dataset.try));
    else if (t.dataset.copy) copy(t.dataset.copy);
    else if (t.dataset.lang) setLang(t.dataset.lang);
    else if (t.hasAttribute("data-copy-sample")) {
      const ep = ENDPOINTS.find((x) => x.id === t.closest("[data-endpoint]").dataset.endpoint);
      copy(ep.samples[currentLang]);
    } else if (t.hasAttribute("data-copy-json")) {
      copy(t.closest(".code-panel").querySelector("[data-json]").textContent);
    }
  });
}

/** Switch every code panel on the page to the same language. */
function setLang(lang) {
  currentLang = lang;
  localStorage.setItem("dq-docs:lang", lang);
  $$("[data-samples]").forEach((panel) => {
    $$(".code-tab", panel).forEach((t) => t.classList.toggle("active", t.dataset.lang === lang));
    $$("[data-lang-body]", panel).forEach((pre) => (pre.hidden = pre.dataset.langBody !== lang));
  });
}

async function checkHealth() {
  try {
    const res = await fetch("/health");
    if (!res.ok) throw new Error();
    $("#health-dot").className = "status-dot ok";
    $("#health-text").textContent = "API online";
  } catch {
    $("#health-dot").className = "status-dot down";
    $("#health-text").textContent = "API offline";
  }
}

async function init() {
  checkHealth();
  setInterval(checkHealth, 15000);
  try {
    SPEC = await (await fetch("/openapi.json")).json();
  } catch (err) {
    $("#docs-main").innerHTML = `<div class="empty-state"><h3>Could not load /openapi.json</h3><p class="muted">${esc(err.message)}</p></div>`;
    return;
  }

  // Group endpoints by tag, in the order the tags are declared in app/main.py.
  const tagOrder = (SPEC.tags || []).map((t) => t.name);
  const groups = new Map(tagOrder.map((name) => [name, { name, description: SPEC.tags.find((t) => t.name === name)?.description, endpoints: [] }]));
  for (const [path, ops] of Object.entries(SPEC.paths)) {
    for (const [method, op] of Object.entries(ops)) {
      const tag = op.tags?.[0] || "other";
      if (!groups.has(tag)) groups.set(tag, { name: tag, endpoints: [] });
      const ep = {
        method, path, op,
        key: `${method.toUpperCase()} ${path}`,
        id: slug(method, path),
        noContent: Object.keys(op.responses).includes("204") && !Object.keys(op.responses).some((c) => c.startsWith("2") && c !== "204"),
      };
      groups.get(tag).endpoints.push(ep);
      ENDPOINTS.push(ep);
    }
  }
  const groupList = [...groups.values()].filter((g) => g.endpoints.length);

  $("#nav-body").innerHTML = navHtml(groupList);
  $("#docs-main").innerHTML =
    introHtml() +
    groupList
      .map(
        (g) => `
        <div class="tag-group">
          <div class="tag-head"><div class="eyebrow">Endpoints</div><h2>${esc(g.name)}</h2>${g.description ? `<p>${md(g.description)}</p>` : ""}</div>
          ${g.endpoints.map(endpointHtml).join("")}
        </div>`,
      )
      .join("");

  wireEvents();
  wireSearch();
  wireScrollSpy();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

init();
