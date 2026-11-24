#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { detectDocumentFormat, validateDocumentBytes } = require('../services/documentFileValidation.cjs');

const root = path.resolve(__dirname, '..');
const png = fs.readFileSync(path.join(root, 'assets', 'images', 'ship-logo.png'));
const jpg = fs.readFileSync(path.join(root, 'assets', 'images', 'certificate.jpg'));

function makePdfFixture() {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1 1] /Resources << >> >>\nendobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object) => {
    const offset = Buffer.byteLength(body, 'ascii');
    body += object;
    return offset;
  });
  const xrefOffset = Buffer.byteLength(body, 'ascii');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, 'ascii');
}

const pdf = makePdfFixture();

function validate(bytes, contentType, expectedKind) {
  return validateDocumentBytes({
    status: 200,
    contentType,
    contentLength: String(bytes.byteLength),
    bytes,
    expectedKind,
  });
}

function bytesFromHex(value) {
  return Uint8Array.from(Buffer.from(value, 'hex'));
}

assert.strictEqual(detectDocumentFormat(png).mimeType, 'image/png');
assert.strictEqual(validate(png, 'image/png', 'image').format.extension, 'png');
assert.strictEqual(detectDocumentFormat(jpg).mimeType, 'image/jpeg');
assert.strictEqual(validate(jpg, 'image/jpeg; charset=binary', 'image').format.extension, 'jpg');
assert.strictEqual(detectDocumentFormat(pdf).mimeType, 'application/pdf');
assert.strictEqual(validate(pdf, 'application/pdf', 'pdf').format.extension, 'pdf');

assert.strictEqual(detectDocumentFormat(Buffer.from('GIF89a', 'ascii')).mimeType, 'image/gif');
assert.strictEqual(detectDocumentFormat(bytesFromHex('524946460000000057454250')).mimeType, 'image/webp');
assert.strictEqual(detectDocumentFormat(Buffer.from('BM', 'ascii')).mimeType, 'image/bmp');
assert.strictEqual(detectDocumentFormat(bytesFromHex('00000018667479706865696300000000')).mimeType, 'image/heic');
assert.strictEqual(detectDocumentFormat(bytesFromHex('00000018667479706d69663100000000')).mimeType, 'image/heif');
assert.strictEqual(validate(png, 'image/png', null).format.extension, 'png');

assert.throws(
  () => validate(Buffer.from('{"message":"not a file"}'), 'application/json', 'image'),
  /returned an error page or JSON/
);
assert.throws(
  () => validateDocumentBytes({
    status: 401,
    contentType: 'application/json',
    contentLength: '0',
    bytes: png,
    expectedKind: 'image',
  }),
  /HTTP 200 is required/
);
assert.throws(
  () => validateDocumentBytes({
    status: 206,
    contentType: 'image/png',
    contentLength: String(png.byteLength),
    bytes: png,
    expectedKind: 'image',
  }),
  /HTTP 200 is required/
);
assert.throws(
  () => validateDocumentBytes({
    status: 200,
    contentType: 'image/png',
    contentLength: '-1',
    bytes: png,
    expectedKind: 'image',
  }),
  /Content-Length is invalid/
);
assert.throws(
  () => validate(Buffer.from('<html>error</html>'), 'text/html', 'image'),
  /returned an error page or JSON/
);
assert.throws(
  () => validateDocumentBytes({
    status: 200,
    contentType: 'image/png',
    contentLength: String(png.byteLength + 1),
    bytes: png,
    expectedKind: 'image',
  }),
  /does not match Content-Length/
);
assert.strictEqual(validate(png, 'image/jpeg', 'image').format.extension, 'png');
assert.throws(
  () => validate(Buffer.from('not an image or pdf content 123456789'), 'image/png', 'image'),
  /no supported image signature was found/
);

const placeholderPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Title (test.png) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');
assert.strictEqual(validate(placeholderPdf, 'image/png', 'image').isServerPlaceholder, true);

console.log('PASS  valid PNG response and signature');
console.log('PASS  valid JPG response and signature');
console.log('PASS  valid PDF response and signature');
console.log('PASS  GIF, WebP, BMP, HEIC, and HEIF signatures detected');
console.log('PASS  non-200, malformed/truncated length, JSON, HTML, and corrupted signatures rejected');
