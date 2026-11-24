// The backend's mobile inspector API.
//
// The backend ships a purpose-built mobile API for exactly this app:
//
//   GET  /api/v1/mobile/inspector/dashboard
//        Assigned jobs, vessels and inspection readiness for the signed-in
//        inspector. This is the only job list the backend scopes to the
//        caller, so it is the authority for "may this inspector see this
//        job?" (services/inspectionAccess.js).
//   GET  /api/v1/mobile/inspector/jobs/{jobId}
//        One assigned inspection job.
//   GET  /api/v1/mobile/inspector/jobs/{jobId}/checklist
//        The Part A & Part B checklists assigned to that job, with the
//        responses already saved for it.
//   GET  /api/v1/mobile/inspector/jobs/{jobId}/documents
//        The statutory certificates of that job, with review remarks.
//   POST /api/v1/mobile/inspector/save-response
//        Record one answer (grade, remark, photo evidence).
//   POST /api/v1/mobile/inspector/batch-save-responses
//        Record several answers in one call (used to flush answers that were
//        captured while the server was unreachable).
//   POST /api/v1/mobile/inspector/upload-photo
//        Upload photo evidence captured on the phone.
//   POST /api/v1/mobile/inspector/documents/{id}/review
//        Accept or return one statutory certificate.
//   POST /api/v1/mobile/inspector/jobs/{jobId}/submit
//        Submit the finished inspection; the backend then builds the Punch List
//        for the reviewer.
//
// NOTE ON /api/v1/assignments
//   The website's assignment listing answers 403 for the inspector role
//   (verified against the running server), so it is not used by this app.
//
// REQUEST BODIES ARE SPECIFIED (SaveInspectionResponseDto:
// { assignmentId*, checklistItemId*, grade*, observationNotes?, measurementReading?,
//   evidencePhotosJson? } - grade is RED | AMBER | GREEN | NA) and are sent
// exactly like that. RESPONSE BODIES ARE NOT PUBLISHED in the OpenAPI document,
// so they are normalised defensively in services/checklistModel.js.
//
// Nothing in this file invents data: every helper returns what the server sent
// (or null when the server sent nothing).

import { request, ApiError, API_BASE_URL as API_BASE } from './api';
import { normalizeChecklist, normalizeJob } from './checklistModel';

const MOBILE = '/mobile/inspector';

/**
 * GET /api/v1/mobile/inspector/dashboard
 *
 * The backend publishes no response schema, so the payload is returned raw and
 * the caller picks the parts it needs (services/checklistModel.js has the
 * tolerant readers).
 */
export async function fetchInspectorDashboardApi(token) {
  return request(`${MOBILE}/dashboard`, { token });
}

/**
 * GET /api/v1/mobile/inspector/jobs/{jobId} - one assigned job.
 * Returns the normalised job (null when the server sent nothing useful).
 */
export async function fetchInspectorJobApi(token, jobId) {
  if (jobId == null) throw new ApiError('This inspection has no job id.', 0, 'NO_JOB');
  const data = await request(`${MOBILE}/jobs/${encodeURIComponent(jobId)}`, { token });
  return normalizeJob(data);
}

/**
 * GET /api/v1/mobile/inspector/jobs/{jobId}/checklist
 *
 * Returns the normalised checklist:
 *   { assignmentId, templateId, templateName, sections, items, responses }
 */
export async function fetchInspectorChecklistApi(token, jobId) {
  if (jobId == null) throw new ApiError('This inspection has no job id.', 0, 'NO_JOB');
  const data = await request(`${MOBILE}/jobs/${encodeURIComponent(jobId)}/checklist`, { token });
  return normalizeChecklist(data);
}

/**
 * GET /api/v1/mobile/inspector/jobs/{jobId}/documents
 * The job's statutory certificates (raw payload - the document screens map it
 * with the same tolerant reader the other document endpoints use).
 */
export async function fetchInspectorJobDocumentsApi(token, jobId) {
  if (jobId == null) throw new ApiError('This inspection has no job id.', 0, 'NO_JOB');
  const data = await request(`${MOBILE}/jobs/${encodeURIComponent(jobId)}/documents`, { token });
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.documents)) return data.documents;
  return [];
}

/**
 * POST /api/v1/mobile/inspector/save-response
 *
 * Body = SaveInspectionResponseDto:
 *   { assignmentId*, checklistItemId*, grade*, observationNotes?,
 *     measurementReading?, evidencePhotosJson? }
 * grade must be one of RED | AMBER | GREEN | NA.
 */
export async function saveInspectionResponseApi(token, response) {
  const body = buildResponseBody(response);
  return request(`${MOBILE}/save-response`, { method: 'POST', token, body });
}

/**
 * POST /api/v1/mobile/inspector/batch-save-responses
 * Body = BatchSaveInspectionResponseDto: { responses: [...] }
 */
export async function batchSaveInspectionResponsesApi(token, responses) {
  const list = (responses || []).map(buildResponseBody).filter(Boolean);
  if (!list.length) return null;
  return request(`${MOBILE}/batch-save-responses`, { method: 'POST', token, body: { responses: list } });
}

/** Build a SaveInspectionResponseDto, dropping everything the server does not accept. */
function buildResponseBody(response) {
  if (!response) return null;
  const assignmentId = response.assignmentId;
  const checklistItemId = response.checklistItemId;
  const grade = response.grade;
  if (assignmentId == null || checklistItemId == null || !grade) return null;

  const body = {
    assignmentId: String(assignmentId),
    checklistItemId: String(checklistItemId),
    grade: String(grade).toUpperCase(),
  };
  if (response.observationNotes != null) body.observationNotes = String(response.observationNotes);
  if (response.measurementReading != null) body.measurementReading = String(response.measurementReading);
  if (response.evidencePhotosJson) body.evidencePhotosJson = String(response.evidencePhotosJson);
  return body;
}

/**
 * POST /api/v1/mobile/inspector/upload-photo
 *
 * Photo evidence, uploaded from the phone as multipart/form-data. The backend's
 * FileInterceptor reads the file from the form field named **file**
 * (verified in inspector-mobile.controller.ts). Job/item ids are not accepted
 * by this upload operation; the returned evidence is linked via save-response.
 *
 * Returns the server's evidence object:
 *   { filename, storageFilename, originalFilename, mimetype, size, url, ... }
 * The submit endpoint later reads storageFilename/originalFilename/mimetype/
 * size from `evidencePhotosJson` when it creates the Punch List evidence rows,
 * so the whole object is kept by InspectionContext instead of only the URL.
 */
export async function uploadInspectionPhotoApi(token, asset = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const normalizedUri = normalizeUploadUri(rawAsset.uri);
  if (!normalizedUri) throw new ApiError('No photo to upload.', 0, 'NO_PHOTO');

  const preferredName = rawAsset.fileName || rawAsset.name;
  const preferredMime = rawAsset.mimeType || rawAsset.type;
  const name = preferredName || fileNameOf(normalizedUri, preferredMime) || 'photo.jpg';
  const type = preferredMime || mimeTypeOf(name) || 'image/jpeg';

  // Use the native React Native FormData implementation with { uri, name, type }
  // without converting local file:// or content:// URIs into Blob instances.
  const formData = new FormData();
  formData.append('file', {
    uri: normalizedUri,
    name,
    type,
  });

  // Do NOT set Content-Type manually so the native networking layer generates
  // the multipart/form-data boundary automatically.
  let res;
  try {
    res = await sendMultipartUpload(`${API_BASE}/mobile/inspector/upload-photo`, {
      token,
      formData,
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    const originalMessage = e && e.message ? e.message : String(e);
    throw new ApiError(
      `Cannot reach the SHIP server at ${API_BASE} while uploading the photo (${originalMessage}). ` +
        `Check that the phone can reach the backend over Wi-Fi and the backend is running on port 4000.`,
      0,
      'PHOTO_UPLOAD_NETWORK'
    );
  }

  const text = res.text || '';
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const serverMessage = payload && (payload.message || payload.error);
    const message = Array.isArray(serverMessage)
      ? serverMessage.filter((part) => typeof part === 'string').join('\n')
      : typeof serverMessage === 'string'
      ? serverMessage
      : '';
    throw new ApiError(message || `The photo could not be uploaded (${res.status}).`, res.status);
  }

  const data = payload && typeof payload === 'object' && 'success' in payload ? payload.data : payload;
  const evidence = photoEvidenceFromUpload(data);
  if (!evidence) {
    throw new ApiError(
      'The server accepted the upload but returned no photo filename or URL.',
      res.status,
      'NO_PHOTO_METADATA'
    );
  }
  return evidence;
}

/**
 * Send a multipart FormData request using React Native's native XMLHttpRequest
 * transport (RCTNetworking on Android and iOS).
 *
 * Why XMLHttpRequest instead of globalThis.fetch:
 * In Expo SDK 58, `expo/fetch` replaces `globalThis.fetch` and its
 * `convertFormDataAsync` rejects React Native's native `{ uri, name, type }`
 * FormData file parts with `Unsupported FormDataPart implementation`.
 * React Native's native `XMLHttpRequest` passes `formData.getParts()` directly
 * to `RCTNetworking`, which streams the file from `file://` or `content://`
 * and generates the multipart boundary natively on both Android and iOS.
 */
function sendMultipartUpload(url, { token, formData, timeout = 60000 }) {
  if (typeof XMLHttpRequest === 'function') {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.timeout = timeout;
      xhr.setRequestHeader('Accept', 'application/json');
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.onload = () => {
        resolve({
          ok: xhr.status >= 200 && xhr.status < 300,
          status: xhr.status,
          text: typeof xhr.responseText === 'string' ? xhr.responseText : '',
        });
      };
      xhr.onerror = () => {
        reject(new Error('Network request failed'));
      };
      xhr.ontimeout = () => {
        reject(
          new ApiError(
            `Uploading the photo to ${API_BASE} timed out. Check your Wi-Fi connection and try again.`,
            0,
            'TIMEOUT'
          )
        );
      };
      xhr.onabort = () => {
        reject(new Error('Upload aborted'));
      };
      xhr.send(formData);
    });
  }

  // Fallback for non-React-Native environments (e.g. Node.js self-test scripts).
  return fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : null),
    },
    body: formData,
  }).then(async (res) => ({
    ok: res.ok,
    status: res.status,
    text: await res.text().catch(() => ''),
  }));
}

/**
 * POST /api/v1/mobile/inspector/documents/{id}/review
 *
 * Body = ReviewDocumentDto: decision is `accepted` or `returned`, comments is
 * required by the server when returning. The mobile controller returns the
 * updated document.
 */
export async function reviewMobileInspectionDocumentApi(token, id, { decision, comments } = {}) {
  if (id == null) throw new ApiError('This document has no id.', 0, 'NO_ID');
  if (decision !== 'accepted' && decision !== 'returned') {
    throw new ApiError('A review must be either "accepted" or "returned".', 0, 'BAD_DECISION');
  }
  const trimmed = typeof comments === 'string' ? comments.trim() : '';
  return request(`${MOBILE}/documents/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    token,
    body: { decision, ...(trimmed ? { comments: trimmed } : null) },
  });
}

/**
 * An absolute URL for a file the backend returned as `/uploads/...` or as an
 * evidence object `{ storageFilename, filename, url }`.
 *
 * The SHIP backend serves uploaded inspection evidence from `/uploads/<filename>`
 * on the backend origin (e.g. `http://<host>:4000/uploads/<filename>`), which
 * is also the URL used by the reviewer website. Local `file:`/`content:`/`data:`
 * URIs pass through unchanged.
 */
export function mediaUrlOf(value) {
  const raw =
    typeof value === 'string'
      ? value.trim()
      : value &&
        (value.url ||
          value.fileUrl ||
          value.photoUrl ||
          value.path ||
          (value.storageFilename ? `/uploads/${value.storageFilename}` : null) ||
          (value.filename ? `/uploads/${value.filename}` : null));
  if (!raw) return null;
  if (raw.startsWith('file:') || raw.startsWith('content:') || raw.startsWith('data:')) return raw;

  const normalizedRaw =
    !/^[a-z][a-z0-9+.-]*:/i.test(raw) && !raw.startsWith('/')
      ? `/uploads/${encodeURIComponent(raw)}`
      : raw;

  let parsed;
  let apiOrigin = '';
  try {
    parsed = new URL(normalizedRaw, API_BASE);
    apiOrigin = new URL(API_BASE).origin;
  } catch {
    return raw;
  }

  // Rewrite any legacy `/api/v1/checklists/inspection-photo/<name>` URL to the
  // backend's actual `/uploads/<name>` static route.
  const legacyPrefix = '/api/v1/checklists/inspection-photo/';
  if (parsed.pathname.startsWith(legacyPrefix)) {
    const name = parsed.pathname.slice(legacyPrefix.length);
    if (name) {
      return `${parsed.origin}/uploads/${name}`;
    }
  }

  if (parsed.pathname.startsWith('/uploads/')) {
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  }

  if (/^https?:\/\//i.test(raw) && (!apiOrigin || parsed.origin !== apiOrigin)) {
    return raw;
  }
  return `${parsed.origin}${parsed.pathname}${parsed.search}`;
}

/**
 * The `source` for a React Native <Image>. Attaches the Bearer token header for
 * any image hosted on the SHIP backend origin.
 */
export function photoSource(value, token) {
  const uri = mediaUrlOf(value);
  if (!uri) return { uri: '' };
  if (token && /^https?:\/\//i.test(uri)) {
    try {
      const apiOrigin = new URL(API_BASE).origin;
      const targetOrigin = new URL(uri).origin;
      if (apiOrigin && targetOrigin === apiOrigin) {
        return { uri, headers: { Authorization: `Bearer ${token}` } };
      }
    } catch {
      /* ignore URL parse errors */
    }
  }
  return { uri };
}

/**
 * POST /api/v1/mobile/inspector/jobs/{jobId}/submit
 * Submits the finished inspection; the backend generates the Punch List for the
 * reviewer. Returns whatever the server answered.
 */
export async function submitInspectionApi(token, jobId) {
  if (jobId == null) throw new ApiError('This inspection has no job id.', 0, 'NO_JOB');
  return request(`${MOBILE}/jobs/${encodeURIComponent(jobId)}/submit`, { method: 'POST', token });
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function normalizeUploadUri(uri) {
  const clean = typeof uri === 'string' ? uri.trim() : '';
  if (!clean) return '';
  if (
    clean.startsWith('file://') ||
    clean.startsWith('content://') ||
    clean.startsWith('ph://') ||
    clean.startsWith('assets-library://') ||
    /^https?:\/\//i.test(clean)
  ) {
    return clean;
  }
  if (clean.startsWith('/')) {
    return `file://${clean}`;
  }
  return clean;
}

function fileNameOf(uri, mimeType) {
  const clean = String(uri || '').split('?')[0];
  const part = clean.split('/').pop() || 'photo.jpg';
  if (part.includes('.')) return part;
  const extension = {
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif',
  }[mimeType] || 'jpg';
  return `${part}.${extension}`;
}

function mimeTypeOf(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'heic') return 'image/heic';
  if (ext === 'heif') return 'image/heif';
  return 'image/jpeg';
}

/**
 * Normalise the upload response into the evidence object that is stored in
 * `evidencePhotosJson`. The backend returns filename, storageFilename,
 * originalFilename, mimetype, size and url. A response without its stored name
 * or URL is rejected rather than treated as a successful upload.
 */
function photoEvidenceFromUpload(data) {
  if (!data || typeof data !== 'object') return null;
  const storageFilename = data.storageFilename || data.filename;
  if (!storageFilename || !data.url) return null;
  return {
    ...data,
    filename: data.filename || storageFilename,
    storageFilename,
    originalFilename: data.originalFilename,
    mimetype: data.mimetype,
    size: data.size != null ? Number(data.size) : null,
    url: data.url,
  };
}
