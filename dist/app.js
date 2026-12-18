import {
  buildPdfFromJpegs,
  detectImageFormat,
  inspectImageBytes,
  parsePageRanges,
  stripJpegMetadata,
  stripPngMetadata,
} from "./toolkit_core.js";

const tauriInvoke =
  window.__TAURI__?.core?.invoke ||
  window.__TAURI_INTERNALS__?.invoke ||
  null;
const isTauri = Boolean(tauriInvoke);

function downloadBytes(bytes, filename, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function fileToImageBitmap(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function renderToCanvasBytes(file, mime, quality, maxWidth) {
  const img = await fileToImageBitmap(file);
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  if (maxWidth > 0 && w > maxWidth) {
    h = Math.round((h * maxWidth) / w);
    w = maxWidth;
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (mime === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

// Tab switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.target).classList.add("active");
  });
});

// TAB 1: Batch Image & Image-to-PDF
let imgFiles = [];
const imgInput = document.getElementById("img-input");
const imgList = document.getElementById("img-list");
const imgStatus = document.getElementById("img-status");

function refreshImgList() {
  imgList.innerHTML = imgFiles
    .map((f) => `<div class="file-row"><span>${f.name}</span><span>${Math.round(f.size / 1024)} KB</span></div>`)
    .join("");
}

imgInput.addEventListener("change", (e) => {
  imgFiles = [...e.target.files];
  refreshImgList();
});

document.getElementById("btn-convert-imgs").addEventListener("click", async () => {
  if (!imgFiles.length) return;
  const fmt = document.getElementById("img-format").value;
  const quality = Number(document.getElementById("img-quality").value) / 100;
  const maxW = Number(document.getElementById("img-maxw").value) || 0;
  const ext = fmt === "image/jpeg" ? "jpg" : fmt === "image/png" ? "png" : "webp";

  imgStatus.textContent = "Converting offline...";
  for (const f of imgFiles) {
    const { bytes } = await renderToCanvasBytes(f, fmt, quality, maxW);
    const stem = f.name.replace(/\.[^.]+$/, "");
    downloadBytes(bytes, `${stem}.${ext}`, fmt);
  }
  imgStatus.textContent = `Converted ${imgFiles.length} file(s) offline (EXIF stripped).`;
});

document.getElementById("btn-imgs-to-pdf").addEventListener("click", async () => {
  if (!imgFiles.length) return;
  const pageSize = document.getElementById("pdf-page-size").value;
  const quality = Number(document.getElementById("img-quality").value) / 100;
  imgStatus.textContent = "Building multi-page PDF offline...";
  const jpegs = [];
  for (const f of imgFiles) {
    const { bytes, width, height } = await renderToCanvasBytes(f, "image/jpeg", quality, 0);
    jpegs.push({ jpegBytes: bytes, widthPx: width, heightPx: height });
  }
  const pdfBytes = buildPdfFromJpegs(jpegs, { pageSize, marginPt: 24 });
  downloadBytes(pdfBytes, "localpack-images.pdf", "application/pdf");
  imgStatus.textContent = `Built ${jpegs.length}-page PDF (${Math.round(pdfBytes.length / 1024)} KB) offline.`;
});

// TAB 2: Lossless EXIF / Metadata Stripper
let exifFiles = [];
const exifInput = document.getElementById("exif-input");
const exifList = document.getElementById("exif-list");
const exifStatus = document.getElementById("exif-status");

exifInput.addEventListener("change", async (e) => {
  exifFiles = [...e.target.files];
  const rows = [];
  for (const f of exifFiles) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const info = inspectImageBytes(bytes);
    const segs = info.metadataSegments.length ? info.metadataSegments.join(", ") : "None detected";
    rows.push(`<div class="file-row"><span>${f.name} (${info.format.toUpperCase()})</span><span>${segs}</span></div>`);
  }
  exifList.innerHTML = rows.join("");
});

document.getElementById("btn-strip-exif").addEventListener("click", async () => {
  if (!exifFiles.length) return;
  let totalRemoved = 0;
  for (const f of exifFiles) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const fmt = detectImageFormat(bytes);
    if (fmt === "jpeg") {
      const res = stripJpegMetadata(bytes);
      totalRemoved += res.bytesRemoved;
      downloadBytes(res.cleanedBytes, `clean-${f.name}`, "image/jpeg");
    } else if (fmt === "png") {
      const res = stripPngMetadata(bytes);
      totalRemoved += res.bytesRemoved;
      downloadBytes(res.cleanedBytes, `clean-${f.name}`, "image/png");
    }
  }
  exifStatus.textContent = `Stripped ${totalRemoved} metadata bytes losslessly across ${exifFiles.length} file(s).`;
});

// TAB 3: Offline PDF Merge & Split (Tauri Rust Backend)
const pdfRuntimeNotice = document.getElementById("pdf-runtime-notice");
if (isTauri) {
  pdfRuntimeNotice.style.display = "none";
}

document.getElementById("btn-merge-pdfs").addEventListener("click", async () => {
  const statusEl = document.getElementById("pdf-status");
  if (!isTauri) {
    statusEl.textContent = "Native PDF Merge runs inside the LocalPack Windows desktop app.";
    return;
  }
  const files = [...document.getElementById("pdf-merge-input").files];
  if (files.length < 2) {
    statusEl.textContent = "Select at least 2 PDF files to merge.";
    return;
  }
  try {
    const b64List = [];
    for (const f of files) {
      b64List.push(bytesToBase64(new Uint8Array(await f.arrayBuffer())));
    }
    const mergedB64 = await tauriInvoke("merge_pdfs", { pdfsBase64: b64List });
    downloadBytes(base64ToBytes(mergedB64), "merged-localpack.pdf", "application/pdf");
    statusEl.textContent = `Merged ${files.length} PDFs cleanly offline.`;
  } catch (err) {
    statusEl.textContent = `Error: ${err?.message || err}`;
  }
});

document.getElementById("btn-split-pdf").addEventListener("click", async () => {
  const statusEl = document.getElementById("pdf-status");
  if (!isTauri) {
    statusEl.textContent = "Native PDF Split runs inside the LocalPack Windows desktop app.";
    return;
  }
  const file = document.getElementById("pdf-split-input").files[0];
  if (!file) {
    statusEl.textContent = "Select a PDF file to split.";
    return;
  }
  try {
    const b64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    const totalPages = await tauriInvoke("get_pdf_page_count", { pdfBase64: b64 });
    const pages = parsePageRanges(document.getElementById("pdf-range-input").value, totalPages);
    const splitB64 = await tauriInvoke("extract_pdf_pages", { pdfBase64: b64, pages });
    downloadBytes(base64ToBytes(splitB64), `extracted-${file.name}`, "application/pdf");
    statusEl.textContent = `Extracted ${pages.length} page(s) offline.`;
  } catch (err) {
    statusEl.textContent = `Error: ${err?.message || err}`;
  }
});
