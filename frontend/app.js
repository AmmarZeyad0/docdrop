"use strict";

const API = ((window.DOCDROP_CONFIG && window.DOCDROP_CONFIG.apiBaseUrl) || "").replace(/\/$/, "");
const REFRESH_MS = 3000;

const $ = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const headers = options.body ? { "Content-Type": "application/json" } : {};
  const response = await fetch(`${API}${path}`, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.message || body.error || `HTTP ${response.status}`;
    throw new Error(message);
  }
  return body;
}

function formatBytes(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function describe(doc) {
  if (doc.status === "FAILED") return doc.error || "Failed";
  if (doc.pageCount != null) return `${doc.pageCount} page${doc.pageCount === 1 ? "" : "s"}`;
  if (doc.width != null) return `${doc.width} × ${doc.height}`;
  return "";
}

// Builds elements with textContent only, so a filename can never inject HTML.
function cell(text, className) {
  const td = document.createElement("td");
  if (className) {
    const span = document.createElement("span");
    span.className = className;
    span.textContent = text;
    td.appendChild(span);
  } else {
    td.textContent = text;
  }
  return td;
}

function renderList(documents) {
  const tbody = $("documents");
  tbody.replaceChildren();
  $("empty").hidden = documents.length > 0;
  for (const doc of documents) {
    const tr = document.createElement("tr");
    tr.append(
      cell(doc.filename),
      cell(doc.status, `badge ${doc.status}`),
      cell(doc.detectedType || doc.contentType),
      cell(formatBytes(doc.sizeBytes ?? doc.declaredSizeBytes)),
      cell(describe(doc)),
      cell(new Date(doc.createdAt).toLocaleString()),
    );
    tr.addEventListener("click", () => showDetail(doc.id));
    tbody.appendChild(tr);
  }
}

async function refresh() {
  try {
    const { documents } = await api("/api/documents");
    renderList(documents);
    $("api-status").textContent = "";
    $("api-status").classList.remove("error");
  } catch (error) {
    $("api-status").textContent = `Cannot reach the API: ${error.message}`;
    $("api-status").classList.add("error");
  }
}

async function showDetail(id) {
  const { document: doc, links } = await api(`/api/documents/${id}`);
  $("detail").hidden = false;
  $("detail-title").textContent = doc.filename;

  const fields = {
    Status: doc.status,
    "Detected type": doc.detectedType,
    Size: formatBytes(doc.sizeBytes),
    Pages: doc.pageCount,
    Dimensions: doc.width != null ? `${doc.width} × ${doc.height}` : null,
    "SHA-256": doc.sha256,
    Attempts: doc.attempts,
    Error: doc.error,
    Uploaded: new Date(doc.createdAt).toLocaleString(),
    Processed: doc.processedAt ? new Date(doc.processedAt).toLocaleString() : null,
  };
  const dl = $("detail-fields");
  dl.replaceChildren();
  for (const [label, value] of Object.entries(fields)) {
    if (value == null || value === "") continue;
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = String(value);
    dl.append(dt, dd);
  }

  const thumb = $("detail-thumb");
  thumb.hidden = !links.thumbnail;
  if (links.thumbnail) thumb.src = links.thumbnail;

  const download = $("detail-download");
  download.hidden = !links.download;
  if (links.download) download.href = links.download;
}

async function upload(file) {
  const status = $("upload-status");
  const button = $("upload-button");
  button.disabled = true;
  status.classList.remove("error");
  try {
    if (!file.type) throw new Error("Could not tell what kind of file this is");

    status.textContent = "Asking the API for an upload link…";
    const created = await api("/api/documents", {
      method: "POST",
      body: JSON.stringify({ filename: file.name, contentType: file.type, sizeBytes: file.size }),
    });

    status.textContent = "Uploading to storage…";
    const put = await fetch(created.upload.url, {
      method: created.upload.method,
      headers: created.upload.headers,
      body: file,
    });
    if (!put.ok) throw new Error(`Storage rejected the upload (HTTP ${put.status})`);

    status.textContent = "Telling the API the upload is done…";
    await api(`/api/documents/${created.document.id}/complete`, { method: "POST", body: "{}" });

    status.textContent = `Uploaded ${file.name}. Processing usually takes a few seconds.`;
    $("upload-form").reset();
    await refresh();
  } catch (error) {
    status.textContent = `Upload failed: ${error.message}`;
    status.classList.add("error");
  } finally {
    button.disabled = false;
  }
}

$("upload-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const file = $("file").files[0];
  if (file) upload(file);
});
$("detail-close").addEventListener("click", () => {
  $("detail").hidden = true;
});

refresh();
setInterval(refresh, REFRESH_MS);
