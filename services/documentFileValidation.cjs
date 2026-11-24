'use strict';

const FORMATS = [
  { extension: 'png', mimeType: 'image/png', label: 'PNG' },
  { extension: 'jpg', mimeType: 'image/jpeg', label: 'JPEG' },
  { extension: 'gif', mimeType: 'image/gif', label: 'GIF' },
  { extension: 'webp', mimeType: 'image/webp', label: 'WebP' },
  { extension: 'bmp', mimeType: 'image/bmp', label: 'BMP' },
  { extension: 'heic', mimeType: 'image/heic', label: 'HEIC' },
  { extension: 'heif', mimeType: 'image/heif', label: 'HEIF' },
  { extension: 'pdf', mimeType: 'application/pdf', label: 'PDF' },
];

function bytesOf(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new TypeError('Document response did not contain binary bytes.');
}

function asciiAt(bytes, offset, text) {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function detectDocumentFormat(value) {
  const bytes = bytesOf(value);
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    asciiAt(bytes, 1, 'PNG\r\n\x1a\n')
  ) {
    return FORMATS[0];
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return FORMATS[1];
  }
  if (asciiAt(bytes, 0, 'GIF87a') || asciiAt(bytes, 0, 'GIF89a')) return FORMATS[2];
  if (bytes.length >= 12 && asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WEBP')) return FORMATS[3];
  if (asciiAt(bytes, 0, 'BM')) return FORMATS[4];
  if (bytes.length >= 12 && asciiAt(bytes, 4, 'ftyp')) {
    const brand = String.fromCharCode(...bytes.subarray(8, Math.min(bytes.length, 64)));
    if (/hei[cfx]|mif1|msf1/i.test(brand)) {
      return brand.includes('heic') || brand.includes('heix') ? FORMATS[5] : FORMATS[6];
    }
  }
  if (asciiAt(bytes, 0, '%PDF-')) return FORMATS[7];
  return null;
}

function normalizeMimeType(value) {
  const mimeType = String(value || '').split(';')[0].trim().toLowerCase();
  if (mimeType === 'image/jpg' || mimeType === 'image/pjpeg') return 'image/jpeg';
  if (mimeType === 'application/x-pdf') return 'application/pdf';
  return mimeType;
}

function responseDetails({ status, contentType, contentLength, received }) {
  return `HTTP ${status}; Content-Type: ${contentType || 'missing'}; ` +
    `Content-Length: ${contentLength == null || contentLength === '' ? 'missing' : contentLength}; ` +
    `received ${received} bytes`;
}

function validateDocumentBytes({ status, contentType, contentLength, bytes, expectedKind }) {
  const data = bytesOf(bytes);
  const details = responseDetails({
    status,
    contentType,
    contentLength,
    received: data.byteLength,
  });
  const httpStatus = Number(status);
  const mimeType = normalizeMimeType(contentType);
  const rawLength = contentLength == null ? '' : String(contentLength).trim();
  const declaredLength = rawLength && /^\d+$/.test(rawLength) ? Number(rawLength) : null;

  if (!Number.isFinite(httpStatus) || httpStatus !== 200) {
    throw new Error(`Invalid document response (${details}): HTTP 200 is required for a complete file download.`);
  }
  if (rawLength && (!/^\d+$/.test(rawLength) || !Number.isSafeInteger(declaredLength))) {
    throw new Error(`Invalid document response (${details}): Content-Length is invalid.`);
  }
  if (data.byteLength === 0) {
    throw new Error(`Invalid document response (${details}): the response body is empty.`);
  }
  if (declaredLength != null && declaredLength !== data.byteLength) {
    throw new Error(`Invalid document response (${details}): the body length does not match Content-Length.`);
  }
  if (mimeType === 'text/html' || mimeType === 'application/json' || mimeType.endsWith('+json')) {
    throw new Error(`Invalid document response (${details}): the server returned an error page or JSON, not file bytes.`);
  }

  const format = detectDocumentFormat(data);
  const expected = expectedKind === 'image'
    ? 'image'
    : expectedKind === 'pdf'
      ? 'application/pdf'
      : null;

  // If a valid document format was detected (PNG, JPEG, GIF, WebP, BMP, HEIC, HEIF, PDF),
  // accept it. The app supports both image rendering and PDF viewing.
  if (!format) {
    if (expected === 'image' || (mimeType && mimeType.startsWith('image/'))) {
      throw new Error(`Invalid document response (${details}): expected image bytes, but no supported image signature was found.`);
    }
    if (expected === 'application/pdf' || mimeType === 'application/pdf') {
      throw new Error(`Invalid document response (${details}): expected a PDF, but the PDF signature was not found.`);
    }
    throw new Error(`Invalid document response (${details}): the declared file type has no matching file signature.`);
  }

  // Detect whether this is a minimal server-side placeholder PDF
  const isServerPlaceholder =
    format.extension === 'pdf' &&
    data.byteLength < 500 &&
    asciiAt(data, 0, '%PDF-') &&
    (function () {
      try {
        const text = String.fromCharCode(...data.subarray(0, Math.min(data.byteLength, 500)));
        return text.includes('<< /Title') && !text.includes('/Pages');
      } catch {
        return false;
      }
    })();

  return { format, size: data.byteLength, isServerPlaceholder };
}

module.exports = { detectDocumentFormat, validateDocumentBytes };
