import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPdfFromJpegs,
  inspectImageBytes,
  parsePageRanges,
  stripJpegMetadata,
  stripPngMetadata,
} from "../dist/toolkit_core.js";

test("JPEG metadata inspection and lossless stripping removes APP1 and COM", () => {
  // Synthetic JPEG: SOI + APP1(Exif) + COM + SOF0(16x16) + SOS + data + EOI
  const jpeg = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0xff, 0xfe, 0x00, 0x06, 0x48, 0x49, 0x21, 0x21,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x04, 0x12, 0x34,
    0xff, 0xd9,
  ]);

  const info = inspectImageBytes(jpeg);
  assert.equal(info.format, "jpeg");
  assert.equal(info.width, 16);
  assert.equal(info.height, 16);
  assert.deepEqual(info.metadataSegments, ["EXIF/XMP (APP1)", "Comment (COM)"]);

  const stripped = stripJpegMetadata(jpeg);
  assert.deepEqual(stripped.removedSegments, ["APP1", "COM"]);
  assert.equal(stripped.bytesRemoved, 18);

  const after = inspectImageBytes(stripped.cleanedBytes);
  assert.equal(after.format, "jpeg");
  assert.equal(after.width, 16);
  assert.deepEqual(after.metadataSegments, []);
});

test("PNG metadata inspection and stripping removes tEXt and eXIf", () => {
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    // IHDR (len 13)
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x08, 0x08, 0x02, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    // tEXt (len 4)
    0x00, 0x00, 0x00, 0x04, 0x74, 0x45, 0x58, 0x74, 0x41, 0x42, 0x43, 0x44, 0x00, 0x00, 0x00, 0x00,
    // eXIf (len 2)
    0x00, 0x00, 0x00, 0x02, 0x65, 0x58, 0x49, 0x66, 0x4d, 0x4d, 0x00, 0x00, 0x00, 0x00,
    // IEND (len 0)
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0x00, 0x00, 0x00, 0x00,
  ]);
  const info = inspectImageBytes(png);
  assert.equal(info.format, "png");
  assert.deepEqual(info.metadataSegments, ["tEXt", "eXIf"]);

  const stripped = stripPngMetadata(png);
  assert.deepEqual(stripped.removedChunks, ["tEXt", "eXIf"]);
  assert.deepEqual(inspectImageBytes(stripped.cleanedBytes).metadataSegments, []);
});

test("buildPdfFromJpegs produces a valid cross-platform multi-page PDF 1.4", () => {
  const jpegBytes = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x40, 0x00, 0x40, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x04, 0x12, 0x34,
    0xff, 0xd9,
  ]);
  const pdfBytes = buildPdfFromJpegs(
    [
      { jpegBytes, widthPx: 64, heightPx: 64 },
      { jpegBytes, widthPx: 64, heightPx: 64 },
    ],
    { pageSize: "letter", marginPt: 24 }
  );

  const text = Buffer.from(pdfBytes).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.includes("/Type /Pages"));
  assert.ok(text.includes("/Count 2"));
  assert.ok(text.includes("/MediaBox [0 0 612.00 792.00]"));
  assert.equal(text.match(/\/Subtype \/Image/g)?.length, 2);
  assert.equal(text.match(/\/Filter \/DCTDecode/g)?.length, 2);
  assert.ok(text.includes("xref\n"));
  assert.ok(text.includes("startxref\n"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
});

test("parsePageRanges handles ranges, singles, and rejects out-of-bounds", () => {
  assert.deepEqual(parsePageRanges("1-3, 5, 2", 8), [1, 2, 3, 5]);
  assert.throws(() => parsePageRanges("1-10", 5));
  assert.throws(() => parsePageRanges("abc", 5));
});
