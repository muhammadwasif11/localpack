/**
 * LocalPack Pure ESM Binary Engine (zero dependencies, DOM-free).
 * Handles lossless JPEG/PNG metadata inspection & stripping, pure-binary JPEG-to-PDF,
 * and page range parsing.
 */

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const METADATA_PNG_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);
const STRIP_JPEG_MARKERS = new Set([0xe1, 0xed, 0xfe]); // APP1 (EXIF/XMP), APP13 (IPTC), COM

function readU16BE(b, off) {
  return (b[off] << 8) | b[off + 1];
}

function readU32BE(b, off) {
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}

function asciiAt(b, off, len) {
  let out = "";
  for (let i = 0; i < len && off + i < b.length; i += 1) {
    out += String.fromCharCode(b[off + i]);
  }
  return out;
}

function concatBytes(chunks) {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export function detectImageFormat(bytes) {
  if (!bytes || bytes.length < 12) return "unknown";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (PNG_SIG.every((v, i) => bytes[i] === v)) return "png";
  if (asciiAt(bytes, 0, 4) === "RIFF" && asciiAt(bytes, 8, 4) === "WEBP") return "webp";
  if (asciiAt(bytes, 4, 4) === "ftyp") {
    const brand = asciiAt(bytes, 8, 4);
    if (["heic", "heix", "hevc", "mif1"].includes(brand)) return "heic";
  }
  if (asciiAt(bytes, 0, 3) === "GIF") return "gif";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "bmp";
  return "unknown";
}

export function inspectImageBytes(bytes) {
  const format = detectImageFormat(bytes);
  const metadataSegments = [];
  let metadataBytes = 0;
  let width = null;
  let height = null;

  if (format === "jpeg") {
    let pos = 2;
    while (pos + 1 < bytes.length) {
      if (bytes[pos] !== 0xff) break;
      while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
      if (pos >= bytes.length) break;
      const marker = bytes[pos];
      pos += 1;

      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (pos + 1 >= bytes.length) break;

      const segLen = readU16BE(bytes, pos);
      if (segLen < 2 || pos + segLen > bytes.length) break;

      if ((marker === 0xc0 || marker === 0xc2) && segLen >= 7) {
        height = readU16BE(bytes, pos + 3);
        width = readU16BE(bytes, pos + 5);
      }
      if (marker === 0xe1) {
        metadataSegments.push("EXIF/XMP (APP1)");
        metadataBytes += segLen + 2;
      } else if (marker === 0xed) {
        metadataSegments.push("IPTC (APP13)");
        metadataBytes += segLen + 2;
      } else if (marker === 0xfe) {
        metadataSegments.push("Comment (COM)");
        metadataBytes += segLen + 2;
      }
      pos += segLen;
    }
  } else if (format === "png") {
    let pos = 8;
    while (pos + 12 <= bytes.length) {
      const len = readU32BE(bytes, pos);
      const type = asciiAt(bytes, pos + 4, 4);
      const totalChunk = 12 + len;
      if (pos + totalChunk > bytes.length) break;
      if (type === "IHDR" && len >= 8) {
        width = readU32BE(bytes, pos + 8);
        height = readU32BE(bytes, pos + 12);
      }
      if (METADATA_PNG_CHUNKS.has(type)) {
        metadataSegments.push(type);
        metadataBytes += totalChunk;
      }
      pos += totalChunk;
      if (type === "IEND") break;
    }
  }

  return { format, width, height, metadataSegments, metadataBytes };
}

export function stripJpegMetadata(bytes) {
  if (detectImageFormat(bytes) !== "jpeg") {
    throw new Error("Input is not a valid JPEG file.");
  }
  const out = [bytes.slice(0, 2)]; // SOI FF D8
  const removedSegments = [];
  let bytesRemoved = 0;
  let pos = 2;

  while (pos + 1 < bytes.length) {
    if (bytes[pos] !== 0xff) {
      out.push(bytes.slice(pos));
      break;
    }
    const markerStart = pos;
    while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
    if (pos >= bytes.length) break;
    const marker = bytes[pos];
    pos += 1;

    if (marker === 0xda) {
      // Start of Scan: copy remainder verbatim through EOI
      out.push(bytes.slice(markerStart));
      break;
    }
    if (marker === 0xd9) {
      out.push(bytes.slice(markerStart, pos));
      break;
    }
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(bytes.slice(markerStart, pos));
      continue;
    }
    if (pos + 1 >= bytes.length) {
      out.push(bytes.slice(markerStart));
      break;
    }

    const segLen = readU16BE(bytes, pos);
    const segEnd = pos + segLen;
    if (segLen < 2 || segEnd > bytes.length) {
      out.push(bytes.slice(markerStart));
      break;
    }

    if (STRIP_JPEG_MARKERS.has(marker)) {
      const label = marker === 0xe1 ? "APP1" : marker === 0xed ? "APP13" : "COM";
      removedSegments.push(label);
      bytesRemoved += segEnd - markerStart;
    } else {
      out.push(bytes.slice(markerStart, segEnd));
    }
    pos = segEnd;
  }

  return {
    cleanedBytes: concatBytes(out),
    removedSegments,
    bytesRemoved,
  };
}

export function stripPngMetadata(bytes) {
  if (detectImageFormat(bytes) !== "png") {
    throw new Error("Input is not a valid PNG file.");
  }
  const out = [bytes.slice(0, 8)];
  const removedChunks = [];
  let bytesRemoved = 0;
  let pos = 8;

  while (pos + 12 <= bytes.length) {
    const len = readU32BE(bytes, pos);
    const type = asciiAt(bytes, pos + 4, 4);
    const totalChunk = 12 + len;
    if (pos + totalChunk > bytes.length) {
      out.push(bytes.slice(pos));
      break;
    }
    if (METADATA_PNG_CHUNKS.has(type)) {
      removedChunks.push(type);
      bytesRemoved += totalChunk;
    } else {
      out.push(bytes.slice(pos, pos + totalChunk));
    }
    pos += totalChunk;
    if (type === "IEND") break;
  }

  return {
    cleanedBytes: concatBytes(out),
    removedChunks,
    bytesRemoved,
  };
}

export function parsePageRanges(rangeStr, totalPages) {
  if (!rangeStr || !rangeStr.trim()) {
    throw new Error("Please enter at least one page or range (e.g. 1-3, 5).");
  }
  const pages = [];
  const seen = new Set();
  for (const rawTok of rangeStr.split(",")) {
    const tok = rawTok.trim();
    if (!tok) continue;
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(tok);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end > totalPages || start > end) {
        throw new Error(`Invalid page range "${tok}" for ${totalPages}-page PDF.`);
      }
      for (let p = start; p <= end; p += 1) {
        if (!seen.has(p)) {
          seen.add(p);
          pages.push(p);
        }
      }
    } else if (/^\d+$/.test(tok)) {
      const p = Number(tok);
      if (p < 1 || p > totalPages) {
        throw new Error(`Page ${p} is out of range (1-${totalPages}).`);
      }
      if (!seen.has(p)) {
        seen.add(p);
        pages.push(p);
      }
    } else {
      throw new Error(`Unrecognized page token "${tok}".`);
    }
  }
  if (pages.length === 0) throw new Error("No valid pages selected.");
  return pages;
}

export function buildPdfFromJpegs(images, options = {}) {
  if (!Array.isArray(images) || images.length === 0) {
    throw new Error("At least one JPEG image is required to build a PDF.");
  }
  const pageSize = options.pageSize || "letter";
  const marginPt = Number(options.marginPt ?? 24);
  const enc = new TextEncoder();

  const objects = [];
  const addObj = (chunks) => {
    objects.push(chunks);
    return objects.length;
  };

  const catalogId = addObj([]); // 1
  const pagesId = addObj([]);   // 2
  const pageIds = [];

  for (let i = 0; i < images.length; i += 1) {
    const { jpegBytes, widthPx, heightPx } = images[i];
    let pageW = 612;
    let pageH = 792;
    if (pageSize === "a4") {
      pageW = 595.28;
      pageH = 841.89;
    } else if (pageSize === "fit") {
      pageW = Math.max(72, widthPx * 0.75);
      pageH = Math.max(72, heightPx * 0.75);
    }

    const pad = pageSize === "fit" ? 0 : marginPt;
    const availW = Math.max(36, pageW - pad * 2);
    const availH = Math.max(36, pageH - pad * 2);
    const scale = Math.min(availW / widthPx, availH / heightPx);
    const drawW = widthPx * scale;
    const drawH = heightPx * scale;
    const dx = (pageW - drawW) / 2;
    const dy = (pageH - drawH) / 2;

    const imgId = addObj([
      enc.encode(
        `<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
      ),
      jpegBytes,
      enc.encode("\nendstream"),
    ]);

    const contentStr = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm\n/Im0 Do\nQ\n`;
    const contentBytes = enc.encode(contentStr);
    const contentId = addObj([
      enc.encode(`<< /Length ${contentBytes.length} >>\nstream\n`),
      contentBytes,
      enc.encode("endstream"),
    ]);

    const pageId = addObj([
      enc.encode(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
          `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`
      ),
    ]);
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = [enc.encode(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`)];
  objects[pagesId - 1] = [
    enc.encode(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`),
  ];

  const parts = [enc.encode("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")];
  let offset = parts[0].length;
  const offsets = [0];

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(offset);
    const hdr = enc.encode(`${i + 1} 0 obj\n`);
    const ftr = enc.encode("\nendobj\n");
    parts.push(hdr);
    offset += hdr.length;
    for (const chunk of objects[i]) {
      parts.push(chunk);
      offset += chunk.length;
    }
    parts.push(ftr);
    offset += ftr.length;
  }

  const xrefPos = offset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  xrefLines.push(
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  );
  parts.push(enc.encode(xrefLines.join("")));
  return concatBytes(parts);
}
