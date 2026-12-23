const worker = new Worker(new URL("./redactWorker.js", import.meta.url), {
  type: "module",
});

const fileInput = document.getElementById("pdf-input");
const dropZone = document.getElementById("drop-zone");
const selectBtn = document.getElementById("select-btn");
const addMoreBtn = document.getElementById("add-more-btn");
const clearBtn = document.getElementById("clear-btn");
const queueSection = document.getElementById("queue-section");
const queueTitle = document.getElementById("queue-title");
const queueList = document.getElementById("queue-list");
const redactAllBtn = document.getElementById("redact-all-btn");
const downloadAllBtn = document.getElementById("download-all-btn");
const progressWrap = document.getElementById("progress-wrap");
const progressLabel = document.getElementById("progress-label");
const progressPct = document.getElementById("progress-pct");
const progressBar = document.getElementById("progress-bar");
const summarySection = document.getElementById("summary-section");

let queue = []; // { id, file, status, totalRedactions, counts, blobUrl, outName, error }
let isProcessing = false;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

function fileKey(file) {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

function addFiles(fileList) {
  const incoming = Array.from(fileList || []).filter(
    (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
  );
  const existing = new Set(queue.map((item) => fileKey(item.file)));
  for (const file of incoming) {
    const key = fileKey(file);
    if (existing.has(key)) continue;
    existing.add(key);
    queue.push({
      id: crypto.randomUUID(),
      file,
      status: "Queued",
      totalRedactions: 0,
      counts: {},
      blobUrl: null,
      outName: file.name.replace(/\.pdf$/i, "") + "_redacted.pdf",
      error: null,
    });
  }
  renderQueue();
}

function triggerDownload(item) {
  if (!item.blobUrl) return;
  const a = document.createElement("a");
  a.href = item.blobUrl;
  a.download = item.outName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function renderQueue() {
  if (queue.length === 0) {
    queueSection.classList.add("hidden");
    summarySection.classList.add("hidden");
    return;
  }

  queueSection.classList.remove("hidden");
  queueTitle.textContent = `Queued PDFs (${queue.length})`;
  redactAllBtn.textContent =
    queue.length === 1 ? "Redact 1 PDF" : `Redact All (${queue.length} PDFs)`;
  redactAllBtn.disabled = isProcessing;

  const doneItems = queue.filter((q) => q.status === "Done" && q.blobUrl);
  downloadAllBtn.classList.toggle("hidden", doneItems.length < 2);

  queueList.innerHTML = "";
  for (const item of queue) {
    const li = document.createElement("li");
    li.className = "py-3 flex items-center justify-between gap-3";

    const badgeColor =
      item.status === "Done"
        ? "bg-emerald-500/15 text-emerald-400"
        : item.status === "Processing..."
        ? "bg-indigo-500/15 text-indigo-400"
        : item.status === "Error"
        ? "bg-rose-500/15 text-rose-400"
        : "bg-slate-800 text-slate-300";

    const breakdown =
      item.status === "Done" && item.totalRedactions > 0 && item.counts
        ? Object.entries(item.counts)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${k}: ${n}`)
            .join(", ")
        : "";

    const infoHtml = `
      <div class="min-w-0">
        <p class="font-medium text-slate-200 truncate">${item.file.name}</p>
        <p class="text-xs text-slate-400">
          ${formatBytes(item.file.size)}
          ${item.status === "Done" ? ` • ${item.totalRedactions} redacted${breakdown ? ` (${breakdown})` : ""}` : ""}
          ${item.error ? ` • ${item.error}` : ""}
        </p>
      </div>
    `;

    const actions = document.createElement("div");
    actions.className = "flex items-center gap-2 shrink-0";

    const badge = document.createElement("span");
    badge.className = `text-xs px-2 py-0.5 rounded font-medium ${badgeColor}`;
    badge.textContent = item.status;
    actions.appendChild(badge);

    if (item.status === "Done" && item.blobUrl) {
      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      dlBtn.className =
        "text-xs px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium";
      dlBtn.textContent = "Download";
      dlBtn.onclick = () => triggerDownload(item);
      actions.appendChild(dlBtn);

      const openLink = document.createElement("a");
      openLink.href = item.blobUrl;
      openLink.target = "_blank";
      openLink.rel = "noopener";
      openLink.className =
        "text-xs px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300";
      openLink.textContent = "Open";
      actions.appendChild(openLink);
    }

    if (!isProcessing) {
      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "text-slate-500 hover:text-rose-400 px-1.5 text-base";
      rmBtn.textContent = "×";
      rmBtn.onclick = () => {
        if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
        queue = queue.filter((q) => q.id !== item.id);
        renderQueue();
      };
      actions.appendChild(rmBtn);
    }

    li.innerHTML = infoHtml;
    li.appendChild(actions);
    queueList.appendChild(li);
  }
}

function redactSingleItem(item, options) {
  return new Promise(async (resolve) => {
    const arrayBuffer = await item.file.arrayBuffer();

    const handler = (event) => {
      if (event.data?.id !== item.id) return;
      worker.removeEventListener("message", handler);
      resolve(event.data);
    };

    worker.addEventListener("message", handler);
    worker.postMessage(
      {
        id: item.id,
        arrayBuffer,
        ...options,
      },
      [arrayBuffer]
    );
  });
}

redactAllBtn.addEventListener("click", async () => {
  if (isProcessing || queue.length === 0) return;
  isProcessing = true;
  summarySection.classList.add("hidden");
  progressWrap.classList.remove("hidden");

  const enabledPatterns = Array.from(
    document.querySelectorAll(".pii-toggle:checked")
  ).map((cb) => cb.value);

  const customRaw = document.getElementById("custom-terms").value;
  const customTerms = customRaw
    ? customRaw.split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  const scrubMetadata = document.getElementById("scrub-metadata").checked;

  let grandTotalRedactions = 0;
  let completedFiles = 0;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (item.blobUrl) {
      URL.revokeObjectURL(item.blobUrl);
      item.blobUrl = null;
    }

    item.status = "Processing...";
    item.error = null;
    renderQueue();

    const pct = Math.round((i / queue.length) * 100);
    progressLabel.textContent = `Processing ${i + 1} of ${queue.length}: ${item.file.name}`;
    progressPct.textContent = `${pct}%`;
    progressBar.style.width = `${pct}%`;

    const res = await redactSingleItem(item, {
      enabledPatterns,
      customTerms,
      scrubMetadata,
    });

    if (res.ok) {
      const blob = new Blob([res.bytes], { type: "application/pdf" });
      item.blobUrl = URL.createObjectURL(blob);
      item.totalRedactions = res.totalRedactions;
      item.counts = res.counts;
      item.status = "Done";
      grandTotalRedactions += res.totalRedactions;
      completedFiles++;
    } else {
      item.status = "Error";
      item.error = res.error;
    }
    renderQueue();
  }

  progressLabel.textContent = "Batch complete";
  progressPct.textContent = "100%";
  progressBar.style.width = "100%";

  summarySection.textContent = `Processed ${completedFiles} of ${queue.length} PDF(s) locally • Permanently removed ${grandTotalRedactions} PII occurrence(s).`;
  summarySection.classList.remove("hidden");

  isProcessing = false;
  renderQueue();
});

downloadAllBtn.addEventListener("click", () => {
  const doneItems = queue.filter((q) => q.status === "Done" && q.blobUrl);
  doneItems.forEach((item, idx) => {
    setTimeout(() => triggerDownload(item), idx * 250);
  });
});

// Picker & Drag-and-Drop wiring
selectBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  fileInput.click();
});
dropZone.addEventListener("click", () => fileInput.click());
addMoreBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", (e) => {
  addFiles(e.target.files);
  e.target.value = "";
});

clearBtn.addEventListener("click", () => {
  if (isProcessing) return;
  for (const item of queue) {
    if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
  }
  queue = [];
  progressWrap.classList.add("hidden");
  renderQueue();
});

dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("border-indigo-500");
});
dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("border-indigo-500");
});
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("border-indigo-500");
  addFiles(e.dataTransfer.files);
});
