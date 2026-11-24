// Real PDF page counting for the document screens.
//
// WHY THIS FILE EXISTS
// The backend's document API exposes NO page count. Checked against the live
// response for both documents on 2026-10-19: there is no `pageCount`, `pages`,
// `numPages` or `totalPages` field anywhere in the payload, and the OpenAPI spec
// publishes no schema for a document row at all. So the app must never invent a
// page count — it either reads the true value out of the file, or shows nothing.
//
// HOW THE COUNT IS OBTAINED
// Two authoritative, uncompressed sources are consulted, and they must agree.
//
// 1. A linearized PDF begins with a linearization parameter dictionary:
//
//        <</Linearized 1/L 214161/O 146/E 66171/N 29/T 213644/H [ 494 332]>>
//
//    `/N` is exactly the number of pages. The live `OVID Report` document uses
//    this: its page tree is packed into FlateDecode object streams, but `/N 29`
//    is readable in plain text.
//
// 2. A page-tree ROOT node carries the total in `/Count`:
//
//        <</Count 18 /Kids [ 5 0 R ... ] /Type /Pages>>
//
//    A root has no `/Parent`; every intermediate page-tree node does. Note the
//    key order is up to the writer — ReportLab puts `/Count` BEFORE `/Type`, so
//    the enclosing dictionary is located by pairing brackets rather than by
//    reading forwards from `/Type`.
//
// Measured on the two live documents:
//   * `Ship_Inspection_Platform_Complete_Workflow_Documentation.pdf` (ReportLab,
//     plain xref table)  -> root `/Count 18`  -> **18 pages**, correct.
//   * `OVID Report TTMS-6901-3665-7875.pdf` (linearized PDF 1.6, xref stream +
//     object streams) -> `/N 29`            -> **29 pages**, correct.
//
// Nothing is inferred from counting `/Type /Page` occurrences: that measured 29
// on the OVID file only by coincidence, and would equally report garbage on a
// file whose binary stream data happens to contain the same bytes. A file with
// neither source, or with two sources that disagree, yields `null` and the UI
// simply shows no page count.
import { File } from 'expo-file-system';

// Reading a multi-megabyte certificate into a JS string is not worth it; above
// this size the count is reported as unknown rather than risking a stall.
const MAX_SCAN_BYTES = 8 * 1024 * 1024;

// `/Type` and `/Pages` may be separated by any whitespace, or none at all.
const PAGE_TREE_RE = /\/Type\s*\/Pages/g;

/** Turn a byte array into a latin1 string in chunks (keeps the call stack safe). */
function bytesToLatin1(bytes) {
  const CHUNK = 8192;
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const end = i + CHUNK < bytes.length ? i + CHUNK : bytes.length;
    out += String.fromCharCode.apply(null, bytes.subarray(i, end));
  }
  return out;
}

/**
 * Count pages from the raw PDF bytes.
 *
 * @returns {number|null} the real page count, or `null` when it cannot be
 *   determined with certainty (not a PDF, too large, or no unique page-tree root).
 */
export function pagesFromPdfBytes(bytes) {
  if (!bytes || bytes.length < 8) return null;

  // `%PDF-` magic — refuse to scan anything that is not actually a PDF.
  const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
  if (head !== '%PDF-') return null;

  if (bytes.length > MAX_SCAN_BYTES) return null;

  return pagesFromPdfText(bytesToLatin1(bytes));
}

/**
 * The dictionary `<< ... >>` that encloses the given offset.
 *
 * PDF writers are free to order a dictionary's keys any way they like — the
 * ReportLab file that this module was written against puts `/Count` and `/Kids`
 * *before* `/Type /Pages`, so reading forwards from `/Type` finds the closing
 * `>>` instead of the count. The enclosing dict is therefore located by pairing
 * the nearest `<<` before the offset with the next `>>` after it.
 *
 * Returns null when the pairing looks implausible (missing bracket, a stream
 * body in between, or an implausibly large span), so binary stream data that
 * happens to contain the literal `/Type /Pages` cannot be mistaken for a dict.
 */
function enclosingDict(text, index) {
  const open = text.lastIndexOf('<<', index);
  if (open === -1) return null;
  const close = text.indexOf('>>', index);
  if (close === -1) return null;
  const span = close - open;
  if (span <= 0 || span > 20000) return null;
  const dict = text.slice(open, close + 2);
  // A dict never contains a stream body; if one appears, the pairing is wrong.
  if (dict.indexOf(' stream') !== -1 || dict.indexOf('\nstream') !== -1) return null;
  return dict;
}

/**
 * Page count from a linearized PDF's linearization parameter dictionary.
 *
 * A linearized ("fast web view") PDF begins with a dictionary that includes
 * `/Linearized <version>` and `/N <pages>`, where `/N` is exactly the number of
 * pages in the document. It lives near the start of the file and is never
 * compressed, so it is readable even when the page objects are not. The live
 * `OVID Report` document uses this: its page tree is packed into object streams,
 * but its linearization dict reports `/N 29`.
 *
 * The match is anchored on `/Linearized` and must fall inside the dictionary that
 * contains it, so an unrelated `/N` elsewhere in the file cannot be mistaken for
 * the page count.
 *
 * @returns {number|null}
 */
function pagesFromLinearized(text) {
  const marker = text.indexOf('/Linearized');
  if (marker === -1) return null;

  const dict = enclosingDict(text, marker);
  if (!dict || !/\/Linearized\s+\d+/.test(dict)) return null;

  const match = /\/N\s+(\d+)/.exec(dict);
  if (!match) return null;

  const pages = Number(match[1]);
  return Number.isFinite(pages) && pages >= 1 ? pages : null;
}

/**
 * Page count from an uncompressed page-tree root, and only when exactly one such
 * root exists (see enclosingDict for the key-ordering detail).
 * @returns {number|null}
 */
function pagesFromPageTree(text) {
  let match;
  let total = null;
  let roots = 0;

  PAGE_TREE_RE.lastIndex = 0;
  while ((match = PAGE_TREE_RE.exec(text)) !== null) {
    const dict = enclosingDict(text, match.index);
    if (!dict) continue;

    // The match must be inside this dict as its /Type, not an unrelated string.
    if (!/\/Type\s*\/Pages/.test(dict)) continue;

    // Intermediate nodes carry `/Parent`; the root does not.
    if (/\/Parent\b/.test(dict)) continue;

    const count = /\/Count\s+(\d+)/.exec(dict);
    if (!count) continue;

    roots += 1;
    if (total === null) total = Number(count[1]);
  }

  // Zero roots = the tree is not readable in plain text (e.g. compressed).
  // More than one root = ambiguous, so no number is claimed.
  if (roots !== 1) return null;
  if (!Number.isFinite(total) || total < 1) return null;

  return total;
}

/**
 * Count pages from already-decoded PDF text.
 *
 * Two independent sources are consulted, and they must agree:
 *   * a linearized PDF's `/N` (authoritative, always uncompressed);
 *   * an uncompressed page-tree root's `/Count` (authoritative for its node).
 * If only one is available it is used; if they disagree the result is `null`
 * rather than a guess. Nothing is inferred from counting `/Type /Page`
 * occurrences, which was measured to over-report on real files.
 *
 * Exported so it can be unit-tested without a filesystem.
 * @returns {number|null}
 */
export function pagesFromPdfText(text) {
  if (typeof text !== 'string' || !text) return null;

  const linear = pagesFromLinearized(text);
  const tree = pagesFromPageTree(text);

  if (linear != null && tree != null) return linear === tree ? linear : null;
  return linear != null ? linear : tree;
}

/**
 * Count the pages of a downloaded PDF.
 *
 * @param {string|File} fileOrUri a `file://` uri from downloadDocumentFileApi,
 *   or the `File` itself.
 * @returns {Promise<{ok: boolean, pages: number|null}>} `ok:false` means the read
 *   failed (retryable); `ok:true, pages:null` means the file was read but has no
 *   determinable count (cacheable, no point retrying).
 */
export async function countPdfPages(fileOrUri) {
  try {
    const file = fileOrUri instanceof File ? fileOrUri : new File(fileOrUri);
    const buffer = await file.arrayBuffer();
    return { ok: true, pages: pagesFromPdfBytes(new Uint8Array(buffer)) };
  } catch {
    return { ok: false, pages: null };
  }
}

// ---------------------------------------------------------------------------
// Cache
//
// A count costs one extra read/download, so each document version is counted at
// most once per app run and the result is shared between the list, the preview
// and the review screen. `null` is cached deliberately: it records "this file has
// no readable page count", so the UI does not keep re-fetching the same file.
// ---------------------------------------------------------------------------

const cache = new Map();

/** Stable cache key for a document version, or null when the doc has no id. */
export function docPagesKey(doc) {
  if (!doc || doc.id == null) return null;
  const version = doc.versionNumber != null ? doc.versionNumber : 'current';
  return `${doc.id}:${version}`;
}

/**
 * The cached page count for a document.
 * @returns {number|null|undefined} the count, `null` for "known unknown", or
 *   `undefined` when this document has never been counted.
 */
export function getCachedPageCount(doc) {
  const key = docPagesKey(doc);
  if (!key || !cache.has(key)) return undefined;
  return cache.get(key);
}

/** Remember the page count for a document version (`null` = not determinable). */
export function setCachedPageCount(doc, pages) {
  const key = docPagesKey(doc);
  if (!key) return;
  cache.set(key, pages == null ? null : Number(pages));
}

/** Drop the whole cache. */
export function clearPageCountCache() {
  cache.clear();
}
