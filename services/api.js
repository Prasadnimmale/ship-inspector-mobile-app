
// Single API layer for the SHIP backend.
//
// Contract source: Swagger UI at http://<dev-machine>:4000/api/docs
// (raw spec: /api/docs-json). The endpoint paths, request bodies and field
// names below are taken from that spec and were verified against the running
// server — nothing here is guessed:
//
//   POST /api/v1/auth/login     { email, password }      -> { accessToken, user }
//   GET  /api/v1/auth/profile                            -> user
//   POST /api/v1/auth/logout
//   GET  /api/v1/dashboard/stats                         -> { role, summary, workload, overdueFindings }
//   GET  /api/v1/vessels                                 -> [ vessel ]
//   GET  /api/v1/jobs                                    -> [ job ]
//
// Every endpoint answers with the envelope { success, data, timestamp }.
// Error responses return an EMPTY body (verified: 400 and 401 both send 0
// bytes), so the HTTP status code is the only signal available and is mapped
// to a readable message in messageForStatus().

import { NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { Images } from './images';
import { resolveApiBaseUrl as resolveApiBaseUrlFromConfig } from './apiUrl';
const { detectDocumentFormat, validateDocumentBytes } = require('./documentFileValidation.cjs');

const REQUEST_TIMEOUT_MS = 15000;

/**
 * Resolve the backend base URL for this build.
 *
 * All of the logic — and the documented priority order, including the `.env`
 * overrides — lives in ./apiUrl so it can be unit tested with plain Node. Here
 * we only supply the current Metro bundle URL.
 */
export function resolveApiBaseUrl() {
  return resolveApiBaseUrlFromConfig(NativeModules?.SourceCode?.scriptURL);
}

export const API_BASE_URL = resolveApiBaseUrl();

// Fallback base URLs for localhost:4000 across physical Wi-Fi device (192.168.1.34),
// USB adb-reverse / iOS Simulator / Web (localhost / 127.0.0.1), and Android Emulator (10.0.2.2).
const FALLBACK_BASE_URLS = Array.from(
  new Set([
    API_BASE_URL,
    'http://192.168.1.34:4000/api/v1',
    'http://localhost:4000/api/v1',
    'http://127.0.0.1:4000/api/v1',
    'http://10.0.2.2:4000/api/v1',
  ].filter(Boolean))
);
let activeBaseUrl = API_BASE_URL;

export function getActiveApiBaseUrl() {
  return activeBaseUrl || API_BASE_URL;
}

export class ApiError extends Error {
  constructor(message, status = 0, code = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function messageForStatus(status) {
  switch (status) {
    case 400: return 'The server rejected the request (400).';
    case 401: return 'Your session has expired. Please log in again.';
    case 403: return 'Your account does not have permission for this (403).';
    case 404: return 'The server answered but has no such endpoint (404). Check that the backend address is correct.';
    case 409: return 'The server reported a conflict (409).';
    case 422: return 'The server could not process the data sent (422).';
    case 500: return 'The server ran into an error (500). Please try again.';
    case 503: return 'The service is temporarily unavailable (503).';
    default: return `Request failed (${status || 'network error'}).`;
  }
}

// Deduplicate concurrent identical GET requests so focus + polling or parallel
// screen hooks share a single network round-trip instead of firing duplicates.
const inFlightGetRequests = new Map();

async function executeRequest(path, { method = 'GET', token, body, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const isGet = upperMethod === 'GET';
  const candidates = [
    activeBaseUrl,
    ...FALLBACK_BASE_URLS.filter((u) => u !== activeBaseUrl),
  ];

  let res = null;
  let lastError = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const baseUrl = candidates[i];
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const perAttemptTimeout = i === 0 ? timeout : Math.min(timeout, 5000);
    const timer = controller ? setTimeout(() => controller.abort(), perAttemptTimeout) : null;
    try {
      res = await fetch(`${baseUrl}${path}`, {
        method: upperMethod,
        headers: {
          Accept: 'application/json',
          ...(isGet
            ? {
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                Pragma: 'no-cache',
              }
            : null),
          ...(body ? { 'Content-Type': 'application/json' } : null),
          ...(token ? { Authorization: `Bearer ${token}` } : null),
        },
        ...(body ? { body: JSON.stringify(body) } : null),
        ...(controller ? { signal: controller.signal } : null),
      });
      activeBaseUrl = baseUrl;
      lastError = null;
      break;
    } catch (e) {
      lastError = e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  if (!res) {
    if (lastError && lastError.name === 'AbortError') {
      throw new ApiError(
        `The SHIP server at ${activeBaseUrl} did not respond in time. It may be starting up or busy — please try again.`,
        0,
        'TIMEOUT'
      );
    }
    throw new ApiError(
      `Cannot reach the SHIP server at ${activeBaseUrl}. ` +
        'Please make sure the backend is running on port 4000, that this device is on the same Wi-Fi, and that the backend address is correct.',
      0,
      'NETWORK'
    );
  }

  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    // This backend sends an empty error body, but honour a message if one appears.
    const serverMessage = payload && (payload.message || payload.error);
    const message = Array.isArray(serverMessage)
      ? serverMessage.filter((part) => typeof part === 'string').join('\n')
      : typeof serverMessage === 'string'
      ? serverMessage
      : '';
    throw new ApiError(message || messageForStatus(res.status), res.status, (payload && payload.error) || null);
  }

  // Unwrap the standard { success, data, timestamp } envelope.
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

/**
 * The single request helper of the app. Exported so the mobile-inspector
 * endpoints (services/mobileApi.js) talk to the backend through exactly the
 * same transport, envelope unwrapping and error mapping as everything else.
 */
export async function request(path, options = {}) {
  const upperMethod = String((options && options.method) || 'GET').toUpperCase();
  if (upperMethod !== 'GET' || (options && options.body)) {
    return executeRequest(path, options);
  }
  const key = `${(options && options.token) || 'anon'}:${path}`;
  const existing = inFlightGetRequests.get(key);
  if (existing) return existing;
  const promise = executeRequest(path, options).finally(() => {
    if (inFlightGetRequests.get(key) === promise) {
      inFlightGetRequests.delete(key);
    }
  });
  inFlightGetRequests.set(key, promise);
  return promise;
}

/**
 * Connectivity probe for the "Test connection" button. Any HTTP response (even
 * 404) proves the server is reachable — only a transport failure means it is
 * not. It deliberately does NOT call a specific endpoint, so nothing about the
 * API contract is guessed.
 *
 * Returns { reachable, status, url, timedOut }.
 */
export async function probeServerApi(timeout = 6000) {
  const candidates = [
    activeBaseUrl,
    ...FALLBACK_BASE_URLS.filter((u) => u !== activeBaseUrl),
  ];
  let timedOut = false;

  for (let i = 0; i < candidates.length; i += 1) {
    const baseUrl = candidates[i];
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const perTimeout = i === 0 ? timeout : Math.min(timeout, 3500);
    const timer = controller ? setTimeout(() => controller.abort(), perTimeout) : null;
    try {
      const res = await fetch(`${baseUrl}/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : null),
      });
      activeBaseUrl = baseUrl;
      return { reachable: true, status: res.status, url: baseUrl, timedOut: false };
    } catch (e) {
      if (e && e.name === 'AbortError') timedOut = true;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    reachable: false,
    status: 0,
    url: activeBaseUrl,
    timedOut,
  };
}

/** GET /api/v1/health — System Health endpoint from Swagger. */
export async function fetchHealthStatusApi() {
  return request('/health');
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Manual formatting on purpose: no reliance on Intl being present in the engine.
export function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// Workflow stages defined by the backend, shown as readable labels.
const STAGE_LABEL = {
  document_verification: 'Documents',
  checklist_inspection: 'Inspection',
  rectification: 'Rectification',
  approval: 'Approval',
  closure: 'Completed',
};

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

// The backend user model has no "inspector code" field, so the app's inspector
// object is derived from the real fields that do exist.
export function toInspector(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.fullName || user.email,
    email: user.email,
    mobile: user.phone,
    role: user.role && user.role.name ? user.role.name : null,
    roleDescription: (user.role && user.role.description) || null,
    screens: (user.role && user.role.screens) || [],
    // The permission slugs the backend granted this account (e.g.
    // `documents:verify`). Kept so the UI can mirror the server's own
    // authorisation rather than inferring it from the role name alone.
    permissions: Array.isArray(user.role && user.role.permissions)
      ? user.role.permissions.map((p) => (p && p.slug) || p).filter(Boolean).map(String)
      : [],
    isActive: user.isActive,
  };
}

let activeInspectorKey = null;

function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '==='.slice((b64.length + 3) % 4);
    let json = '';
    if (typeof Buffer !== 'undefined') {
      json = Buffer.from(padded, 'base64').toString('utf8');
    } else if (typeof atob === 'function') {
      json = atob(padded);
    }
    return json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

export function resolveInspectorOwnerKey(token, inspector) {
  if (inspector && inspector.id != null && inspector.id !== '') {
    return `user-${String(inspector.id).trim()}`;
  }
  if (inspector && inspector.email) {
    return `email-${String(inspector.email).trim().toLowerCase()}`;
  }
  const payload = decodeJwtPayload(token);
  if (payload) {
    const uid =
      payload.sub ??
      payload.id ??
      payload.userId ??
      payload.user_id ??
      (payload.user && payload.user.id);
    if (uid != null && uid !== '') {
      return `user-${String(uid).trim()}`;
    }
    if (payload.email) {
      return `email-${String(payload.email).trim().toLowerCase()}`;
    }
  }
  if (activeInspectorKey) return activeInspectorKey;
  return null;
}

/**
 * POST /api/v1/auth/login — Swagger LoginDto: { email, password } (both required).
 * Returns { token, user, inspector }.
 */
export async function loginApi(email, password) {
  let data;
  try {
    data = await request('/auth/login', { method: 'POST', body: { email, password } });
  } catch (e) {
    // 401 means bad credentials here (it means "session expired" elsewhere).
    if (e instanceof ApiError && e.status === 401) {
      throw new ApiError('Invalid email or password. Please check and try again.', 401, 'BAD_CREDENTIALS');
    }
    if (e instanceof ApiError && e.status === 400) {
      throw new ApiError('The server rejected the sign-in details. Enter a valid email and password.', 400, 'INVALID_INPUT');
    }
    throw e;
  }

  const token = data && data.accessToken;
  if (!token) {
    throw new ApiError('Signed in, but the server did not return an access token.', 0, 'NO_TOKEN');
  }
  const inspector = toInspector(data && data.user);
  activeInspectorKey = resolveInspectorOwnerKey(token, inspector);
  return { token, user: (data && data.user) || null, inspector };
}

/** GET /api/v1/auth/profile — current user for the stored token. */
export async function fetchProfileApi(token) {
  const user = await request('/auth/profile', { token });
  const inspector = toInspector(user);
  activeInspectorKey = resolveInspectorOwnerKey(token, inspector);
  return inspector;
}

/** POST /api/v1/auth/logout — best effort; local sign-out must not be blocked. */
export async function logoutApi(token) {
  activeInspectorKey = null;
  if (!token) return;
  try {
    await request('/auth/logout', { method: 'POST', token });
  } catch {
    // Ignore: the token is being discarded locally regardless.
  }
}

// ---------------------------------------------------------------------------
// Account — profile, password, notifications
// ---------------------------------------------------------------------------
//
// Contract source (paths/bodies taken from the spec and verified against the
// running server):
//
//   GET   /api/v1/auth/profile              -> the full user record (includes
//        address/city/state/pincode/country, which toInspector() drops).
//   PUT   /api/v1/users/{id}                UpdateUserDto, PARTIAL update:
//        fullName, phone, address, city, state, pincode, country.
//        Email is NOT part of the DTO, so the backend cannot change it.
//        roleId / isActive / aadhar* are admin fields and are never sent here.
//   PATCH /api/v1/users/{id}/reset-password ResetPasswordDto: { newPassword }
//        (min 8). The DTO has NO "current password" field, so the app proves
//        the caller knows it by re-authenticating before the reset.
//   GET   /api/v1/notifications             -> [ notification ]
//        The spec documents no response shape for notifications (empty
//        description) and the test account had none, so mapNotification() below
//        reads the field names tolerantly instead of assuming one spelling.
//   POST  /api/v1/notifications/{id}/read
//   POST  /api/v1/notifications/read-all

/** The only profile fields the app is allowed to write (see UpdateUserDto). */
const PROFILE_FIELDS = ['fullName', 'phone', 'address', 'city', 'state', 'pincode', 'country'];

/** GET /api/v1/auth/profile — raw user record (not reduced by toInspector). */
export async function fetchAccountApi(token) {
  const user = await request('/auth/profile', { token });
  return user || null;
}

/** The editable subset of a user record, as form values. */
export function accountToForm(user) {
  const u = user || {};
  const form = {};
  PROFILE_FIELDS.forEach((k) => {
    form[k] = u[k] == null ? '' : String(u[k]);
  });
  return form;
}

/**
 * PUT /api/v1/users/{id} — send only the fields present in `patch`, narrowed to
 * the editable profile fields. Returns the backend response (the updated user).
 */
export async function updateProfileApi(token, userId, patch) {
  if (userId == null) throw new ApiError('No signed-in user.', 0, 'NO_USER');
  const body = {};
  PROFILE_FIELDS.forEach((k) => {
    if (patch && patch[k] !== undefined) body[k] = patch[k];
  });
  if (Object.keys(body).length === 0) {
    throw new ApiError('Nothing to update.', 0, 'NO_CHANGES');
  }
  return request(`/users/${encodeURIComponent(userId)}`, { method: 'PUT', token, body });
}

/**
 * PATCH /api/v1/users/{id}/reset-password — ResetPasswordDto: { newPassword }.
 * The server enforces the 8-char minimum as well; checked here for a clear
 * message without a round trip.
 */
export async function changePasswordApi(token, userId, newPassword) {
  if (userId == null) throw new ApiError('No signed-in user.', 0, 'NO_USER');
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    throw new ApiError('The new password must be at least 8 characters.', 0, 'WEAK_PASSWORD');
  }
  return request(`/users/${encodeURIComponent(userId)}/reset-password`, {
    method: 'PATCH',
    token,
    body: { newPassword },
  });
}

const LOCAL_NOTIFICATIONS_KEY = 'ship.localNotifications.v2';
const localNotificationsCacheByOwner = new Map();

const READ_DOC_NOTIFICATIONS_KEY = 'ship.readDocNotifications.v2';
const readDocNotificationsCacheByOwner = new Map();
let latestDocNotificationIdsCache = [];

const DOWNLOADED_DOCS_KEY_PREFIX = 'ship.downloadedDocuments.v3';
const downloadedDocsCacheByOwner = new Map();

function storageKeyForOwner(prefix, token, inspector) {
  const ownerKey = resolveInspectorOwnerKey(token, inspector);
  if (!ownerKey) return null;
  return { ownerKey, storageKey: `${prefix}.${ownerKey}` };
}

async function readDocNotificationIds(token, inspector) {
  const scoped = storageKeyForOwner(READ_DOC_NOTIFICATIONS_KEY, token, inspector);
  if (!scoped) return [];
  if (readDocNotificationsCacheByOwner.has(scoped.ownerKey)) {
    return readDocNotificationsCacheByOwner.get(scoped.ownerKey);
  }
  try {
    const raw = await AsyncStorage.getItem(scoped.storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed.map(String) : [];
    readDocNotificationsCacheByOwner.set(scoped.ownerKey, list);
    return list;
  } catch {
    readDocNotificationsCacheByOwner.set(scoped.ownerKey, []);
    return [];
  }
}

async function writeDocNotificationIds(ids, token, inspector) {
  const scoped = storageKeyForOwner(READ_DOC_NOTIFICATIONS_KEY, token, inspector);
  if (!scoped) return [];
  const unique = Array.from(new Set((Array.isArray(ids) ? ids : []).map(String))).slice(0, 500);
  readDocNotificationsCacheByOwner.set(scoped.ownerKey, unique);
  try {
    await AsyncStorage.setItem(scoped.storageKey, JSON.stringify(unique));
  } catch {
    // Keep in-memory copy even if persistence fails.
  }
  return unique;
}

async function readDownloadedDocuments(token, inspector) {
  const scoped = storageKeyForOwner(DOWNLOADED_DOCS_KEY_PREFIX, token, inspector);
  if (!scoped) return [];
  if (downloadedDocsCacheByOwner.has(scoped.ownerKey)) {
    return downloadedDocsCacheByOwner.get(scoped.ownerKey);
  }
  try {
    const raw = await AsyncStorage.getItem(scoped.storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = (Array.isArray(parsed) ? parsed : []).filter(
      (item) => item && item.ownerKey === scoped.ownerKey
    );
    downloadedDocsCacheByOwner.set(scoped.ownerKey, list);
    return list;
  } catch {
    downloadedDocsCacheByOwner.set(scoped.ownerKey, []);
    return [];
  }
}

async function writeDownloadedDocuments(list, token, inspector) {
  const scoped = storageKeyForOwner(DOWNLOADED_DOCS_KEY_PREFIX, token, inspector);
  if (!scoped) return [];
  const safe = (Array.isArray(list) ? list : [])
    .filter((item) => item && item.ownerKey === scoped.ownerKey)
    .slice(0, 100);
  downloadedDocsCacheByOwner.set(scoped.ownerKey, safe);
  try {
    await AsyncStorage.setItem(scoped.storageKey, JSON.stringify(safe));
  } catch {
    // Keep in-memory copy even if persistence fails.
  }
  return safe;
}

/**
 * Record a downloaded/previewed document (PDF or Image) scoped strictly to the
 * currently logged-in inspector so one inspector's downloads never appear when
 * another inspector logs in.
 */
export async function recordDownloadedDocument(entry = {}, { token, inspector } = {}) {
  if (!entry || entry.documentId == null) return null;
  const scoped = storageKeyForOwner(DOWNLOADED_DOCS_KEY_PREFIX, token, inspector);
  if (!scoped) return null;

  const existing = await readDownloadedDocuments(token, inspector);
  const key = `${entry.documentId}:${entry.versionNumber != null ? entry.versionNumber : 'current'}`;
  const filtered = existing.filter(
    (item) =>
      `${item.documentId}:${item.versionNumber != null ? item.versionNumber : 'current'}` !== key
  );
  const record = {
    id: `dl-${scoped.ownerKey}-${entry.documentId}-${entry.versionNumber != null ? entry.versionNumber : 'current'}`,
    ownerKey: scoped.ownerKey,
    documentId: entry.documentId,
    versionNumber: entry.versionNumber != null ? entry.versionNumber : null,
    title: entry.title || entry.fileName || `Document #${entry.documentId}`,
    fileName: entry.fileName || `document-${entry.documentId}`,
    mimeType: entry.mimeType || 'application/octet-stream',
    fileUri: entry.fileUri || null,
    fileSize: entry.fileSize != null ? entry.fileSize : null,
    kind: entry.kind || documentKind({ mimeType: entry.mimeType, fileName: entry.fileName }),
    vesselName: entry.vesselName || null,
    jobCode: entry.jobCode || null,
    jobId: entry.jobId != null ? entry.jobId : null,
    vesselId: entry.vesselId != null ? entry.vesselId : null,
    downloadedAt: new Date().toISOString(),
  };
  await writeDownloadedDocuments([record, ...filtered], token, inspector);
  return record;
}

export async function fetchDownloadedDocuments(token, inspector) {
  const scoped = storageKeyForOwner(DOWNLOADED_DOCS_KEY_PREFIX, token, inspector);
  if (!scoped) return [];
  const list = await readDownloadedDocuments(token, inspector);
  return list
    .filter((item) => item && item.ownerKey === scoped.ownerKey)
    .sort((a, b) => new Date(b.downloadedAt || 0) - new Date(a.downloadedAt || 0));
}

async function readLocalNotifications(token, inspector) {
  const scoped = storageKeyForOwner(LOCAL_NOTIFICATIONS_KEY, token, inspector);
  if (!scoped) return [];
  if (localNotificationsCacheByOwner.has(scoped.ownerKey)) {
    return localNotificationsCacheByOwner.get(scoped.ownerKey);
  }
  try {
    const raw = await AsyncStorage.getItem(scoped.storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    localNotificationsCacheByOwner.set(scoped.ownerKey, list);
    return list;
  } catch {
    localNotificationsCacheByOwner.set(scoped.ownerKey, []);
    return [];
  }
}

async function writeLocalNotifications(list, token, inspector) {
  const scoped = storageKeyForOwner(LOCAL_NOTIFICATIONS_KEY, token, inspector);
  if (!scoped) return [];
  const safe = Array.isArray(list) ? list.slice(0, 100) : [];
  localNotificationsCacheByOwner.set(scoped.ownerKey, safe);
  try {
    await AsyncStorage.setItem(scoped.storageKey, JSON.stringify(safe));
  } catch {
    // Keep in-memory copy even if persistence fails.
  }
  return safe;
}

/**
 * Record an app notification scoped to the signed-in inspector.
 */
export async function addLocalNotification(
  { title, body, type = 'secure_download_check', meta = null } = {},
  { token, inspector } = {}
) {
  const existing = await readLocalNotifications(token, inspector);
  const entry = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: title || 'Notification',
    body: body || '',
    createdAt: new Date().toISOString(),
    read: false,
    type,
    local: true,
    meta,
  };
  await writeLocalNotifications([entry, ...existing], token, inspector);
  return entry;
}

/**
 * Normalise one notification row. The backend does not document the shape, so
 * this reads the common field spellings and never throws on a missing field.
 */
export function mapNotification(n) {
  if (!n) return null;
  const read = n.isRead === true || n.read === true || !!n.readAt || !!n.read_at;
  return {
    id: n.id,
    title: n.title || n.subject || n.name || humanizeLabel(n.type) || 'Notification',
    body: n.message || n.body || n.content || n.description || n.text || '',
    createdAt: n.createdAt || n.created_at || n.timestamp || n.sentAt || null,
    read,
    type: n.type || null,
    local: !!n.local,
    meta: n.meta || null,
    raw: n,
  };
}

/**
 * Build notifications from uploaded vessel documents (`GET /api/v1/documents/list`)
 * so whenever a reviewer or vessel manager uploads a vessel document on the
 * website, it appears in the mobile app's Notifications screen and drives the
 * Dashboard notification badge.
 */
function buildVesselDocumentNotifications(docs, readIds = [], downloadedList = []) {
  const readSet = new Set((readIds || []).map(String));
  const out = [];
  const docIds = [];

  (docs || []).forEach((doc) => {
    if (!doc || doc.id == null) return;
    const versionNum = doc.versionNumber != null ? doc.versionNumber : 1;
    const notifId = `doc-upload-${doc.id}-v${versionNum}`;
    docIds.push(notifId);

    const vesselLabel =
      doc.vesselName && doc.vesselName !== 'Unknown vessel'
        ? doc.vesselName
        : 'Vessel';
    const uploaderLabel = doc.uploadedBy || 'Reviewer';
    const docTitle = doc.title || doc.documentTypeLabel || 'Vessel Document';

    const matchedDownload = (downloadedList || []).find(
      (dl) =>
        String(dl.documentId) === String(doc.id) &&
        String(dl.versionNumber != null ? dl.versionNumber : 1) === String(versionNum)
    );
    const resolvedMime =
      (matchedDownload && matchedDownload.mimeType) ||
      doc.mimeType ||
      guessMimeType(doc);
    const resolvedKind = documentKind({
      ...doc,
      mimeType: resolvedMime,
      fileName: doc.fileName || (matchedDownload && matchedDownload.fileName),
    });

    const parts = [
      `${docTitle}${doc.fileName ? ` (${doc.fileName})` : ''} uploaded by ${uploaderLabel} for ${vesselLabel}`,
    ];
    if (doc.jobCode) parts.push(`Job: ${doc.jobCode}`);
    if (versionNum) parts.push(`Version v${versionNum}`);
    if (doc.statusLabel) parts.push(`Status: ${doc.statusLabel}`);
    let body = `${parts.join(' · ')}.`;
    if (doc.uploadNotes) body += `\nNote: ${doc.uploadNotes}`;
    if (doc.reviewComments) body += `\nReviewer remarks: ${doc.reviewComments}`;

    out.push({
      id: notifId,
      title: `Vessel Document Uploaded · ${vesselLabel}`,
      body,
      createdAt: doc.uploadedAt || doc.updatedAt || doc.createdAt || null,
      read: readSet.has(notifId),
      type: 'vessel_document_uploaded',
      local: false,
      meta: {
        documentId: doc.id,
        versionNumber: doc.versionNumber,
        title: docTitle,
        documentTypeLabel: doc.documentTypeLabel || '',
        fileName: doc.fileName || (matchedDownload && matchedDownload.fileName) || `document-${doc.id}`,
        mimeType: resolvedMime,
        fileUri: matchedDownload ? matchedDownload.fileUri : null,
        fileSize: doc.fileSize != null ? doc.fileSize : matchedDownload ? matchedDownload.fileSize : null,
        kind: resolvedKind,
        vesselId: doc.vesselId,
        vesselName: vesselLabel,
        imo: doc.imo || '',
        jobId: doc.jobId,
        jobCode: doc.jobCode,
        uploadedBy: uploaderLabel,
        statusLabel: doc.statusLabel || 'Pending Review',
      },
      raw: doc.raw || doc,
    });
  });

  latestDocNotificationIdsCache = docIds;
  return out;
}

/**
 * GET /api/v1/notifications + uploaded vessel documents (`GET /api/v1/documents/list`),
 * newest first.
 */
export async function fetchNotificationsApi(token, { prefetchedDocs, inspector } = {}) {
  const localPromise = readLocalNotifications(token, inspector);
  const readDocIdsPromise = readDocNotificationIds(token, inspector);
  const downloadedPromise = readDownloadedDocuments(token, inspector);
  const docsPromise = Array.isArray(prefetchedDocs)
    ? Promise.resolve(prefetchedDocs)
    : fetchDocumentsApi(token).catch((err) => ({ __error: err }));
  const remotePromise = request('/notifications', { token }).catch((err) => ({ __error: err }));

  const [localList, readDocIds, downloadedList, docsRes, data] = await Promise.all([
    localPromise,
    readDocIdsPromise,
    downloadedPromise,
    docsPromise,
    remotePromise,
  ]);

  // Exclude legacy download-check items since downloads now appear in the Downloads tab.
  const mappedLocal = (localList || [])
    .filter(
      (n) =>
        n &&
        n.type !== 'secure_download_check' &&
        n.type !== 'secure_download_check_failed'
    )
    .map(mapNotification)
    .filter(Boolean);

  const docsList = Array.isArray(docsRes) ? docsRes : [];
  const docNotifications = buildVesselDocumentNotifications(
    docsList,
    readDocIds,
    downloadedList
  );

  if (data && data.__error && docsRes && docsRes.__error) {
    if (mappedLocal.length > 0) return mappedLocal;
    throw data.__error;
  }

  const list =
    data && !data.__error
      ? Array.isArray(data)
        ? data
        : Array.isArray(data.items)
        ? data.items
        : []
      : [];
  const mappedRemote = list.map(mapNotification).filter(Boolean);

  return [...docNotifications, ...mappedLocal, ...mappedRemote].sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );
}

/** How many of these are still unread (drives the Dashboard & Profile badges). */
export function countUnreadNotifications(notifications) {
  return (notifications || []).filter((n) => n && !n.read).length;
}

/** POST /api/v1/notifications/{id}/read */
export async function markNotificationReadApi(token, id) {
  const strId = String(id || '');
  if (strId.startsWith('doc-upload-')) {
    const existing = await readDocNotificationIds(token);
    if (!existing.includes(strId)) {
      await writeDocNotificationIds([strId, ...existing], token);
    }
    return { ok: true };
  }
  if (strId.startsWith('local-')) {
    const existing = await readLocalNotifications(token);
    const updated = existing.map((n) => (String(n.id) === strId ? { ...n, read: true } : n));
    await writeLocalNotifications(updated, token);
    return { ok: true };
  }
  return request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', token });
}

/** POST /api/v1/notifications/read-all */
export async function markAllNotificationsReadApi(token) {
  const existingLocal = await readLocalNotifications(token);
  if (existingLocal.length > 0) {
    await writeLocalNotifications(existingLocal.map((n) => ({ ...n, read: true })), token);
  }
  const existingDocIds = await readDocNotificationIds(token);
  await writeDocNotificationIds([...latestDocNotificationIdsCache, ...existingDocIds], token);

  try {
    return await request('/notifications/read-all', { method: 'POST', token });
  } catch {
    return { ok: true };
  }
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

/** GET /api/v1/dashboard/stats -> { role, summary, workload, overdueFindings } */
export async function fetchDashboardStatsApi(token) {
  const data = await request('/dashboard/stats', { token });
  return {
    role: (data && data.role) || null,
    summary: (data && data.summary) || {},
    workload: (data && data.workload) || [],
    overdueFindings: (data && data.overdueFindings) || [],
  };
}

/**
 * GET /api/v1/jobs -> [ job ] (includes the nested vessel).
 *
 * This is the general listing. It is NOT scoped to the signed-in inspector, so
 * it must never drive "My Inspections" or open a checklist. Use
 * services/inspectionAccess.js, which filters through the assignment API.
 */
export async function fetchJobsApi(token) {
  const data = await request('/jobs', { token });
  return Array.isArray(data) ? data : [];
}

// Thumbnails are local app assets: the backend stores no vessel imagery, and a
// rotating local photo keeps the existing card design. This is presentation,
// not data — every text field on the card comes from the API.
const VESSEL_THUMBS = [Images.ship1, Images.ship2, Images.ship3, Images.port];

/**
 * Resolve a server-returned assignment image path or filename
 * (`GET /api/v1/assignments/image/{filename}` or `/uploads/...`) into an
 * absolute URL that React Native `<Image source={{ uri }} />` can load.
 */
export function assignmentImageUrl(filenameOrUrl) {
  if (!filenameOrUrl) return null;
  const raw = String(filenameOrUrl).trim();
  if (!raw) return null;
  if (/^(https?:|file:|content:|data:)/i.test(raw)) return raw;
  const base = getActiveApiBaseUrl();
  const origin = base.replace(/\/api\/v\d+\/?$/i, '');
  if (raw.startsWith('/api/')) return `${origin}${raw}`;
  if (raw.startsWith('/uploads/')) return `${origin}${raw}`;
  if (raw.startsWith('/')) return `${base}${raw}`;
  if (/^project-/i.test(raw)) {
    return `${base}/projects/image/${encodeURIComponent(raw)}`;
  }
  return `${base}/assignments/image/${encodeURIComponent(raw)}`;
}

/**
 * Resolve a server-returned project image path or filename
 * (`GET /api/v1/projects/image/{filename}` or `/api/v1/projects/downloadImage/{filename}`)
 * into an absolute URL that React Native `<Image source={{ uri }} />` can load.
 */
export function projectImageUrl(filenameOrUrl) {
  if (!filenameOrUrl) return null;
  const raw = String(filenameOrUrl).trim();
  if (!raw) return null;
  if (/^(https?:|file:|content:|data:)/i.test(raw)) return raw;
  const base = getActiveApiBaseUrl();
  const origin = base.replace(/\/api\/v\d+\/?$/i, '');
  if (raw.startsWith('/api/')) return `${origin}${raw}`;
  if (raw.startsWith('/uploads/')) return `${origin}${raw}`;
  if (raw.startsWith('/')) return `${base}${raw}`;
  return `${base}/projects/image/${encodeURIComponent(raw)}`;
}

/**
 * Map a backend vessel (+ its most recent inspection job) onto the ship shape
 * the existing screens render. Fields the backend does not provide stay blank
 * rather than being invented.
 */
export function mapVesselToShip(vessel, index = 0) {
  if (!vessel) return null;
  const job = Array.isArray(vessel.inspectionJobs) && vessel.inspectionJobs.length ? vessel.inspectionJobs[0] : null;
  const closed = !!job && (!!job.closedAt || job.status === 'closed' || job.status === 'completed');
  const status = !job ? 'No Job' : closed ? 'Completed' : STAGE_LABEL[job.workflowStage] || 'In Progress';
  const vesselProjects = [
    ...(Array.isArray(vessel.associatedProjects) ? vessel.associatedProjects : []),
    ...(Array.isArray(vessel.projects) ? vessel.projects : []),
  ];
  const projWithImg = vesselProjects.find((p) => p && p.imageUrl);
  const resolvedImg = assignmentImageUrl(
    vessel.attachmentImageUrl ||
      vessel.imageUrl ||
      (job && (job.attachmentImageUrl || job.imageUrl)) ||
      (projWithImg && projWithImg.imageUrl)
  );

  return {
    id: vessel.id,
    name: vessel.name || 'Unnamed vessel',
    imo: vessel.imoNumber ? `IMO ${vessel.imoNumber}` : '',
    type: vessel.vesselType || '',
    flag: vessel.flagState || '',
    // Not present in the vessel model — shown as an em dash instead of faked.
    port: '—',
    dueDate: job && job.targetDueDate ? formatDate(job.targetDueDate) : '—',
    priority: '—',
    status,
    openJob: !!job && !closed,
    date: formatDate((job && job.createdAt) || vessel.updatedAt),
    location: vessel.flagState || '',
    jobId: job ? job.id : null,
    jobCode: job ? job.jobCode : null,
    workflowStage: job ? job.workflowStage : null,
    attachmentImageUrl: resolvedImg,
    image: resolvedImg ? { uri: resolvedImg } : VESSEL_THUMBS[index % VESSEL_THUMBS.length],
    raw: vessel,
  };
}

/** GET /api/v1/vessels -> ships for the dashboard / inspection screens. */
export async function fetchShipsApi(token) {
  const data = await request('/vessels', { token });
  const vessels = Array.isArray(data) ? data : [];
  return vessels.map(mapVesselToShip);
}

/**
 * Map an inspection job (from the mobile inspector API or GET /jobs) onto the
 * ship shape the screens render. Only fields the backend really sent are used.
 */
export function mapJobToShip(job, index = 0) {
  if (!job) return null;
  const stage = job.stage || job.status || '';
  const status = STAGE_LABEL[stage] || (stage ? humanizeLabel(stage) : 'In Progress');
  const rawImg =
    job.attachmentImageUrl ||
    job.projectImageUrl ||
    (job.raw && (job.raw.attachmentImageUrl || (job.raw.project && job.raw.project.imageUrl))) ||
    null;
  const resolvedImg = assignmentImageUrl(rawImg);
  const projectId =
    job.projectId ||
    (job.raw && job.raw.project && job.raw.project.id != null ? String(job.raw.project.id) : null) ||
    null;
  const projectTitle =
    job.projectTitle ||
    (job.raw && job.raw.project && job.raw.project.title) ||
    null;
  const projectDescription =
    job.projectDescription ||
    (job.raw && job.raw.project && job.raw.project.description) ||
    null;
  const projectStatus =
    job.projectStatus ||
    (job.raw && job.raw.project && job.raw.project.status) ||
    null;
  const projectImage = projectImageUrl(
    job.projectImageUrl || (job.raw && job.raw.project && job.raw.project.imageUrl) || null
  );
  const assignedChecklists = Array.isArray(job.assignedChecklists)
    ? job.assignedChecklists
    : job.raw && Array.isArray(job.raw.assignedChecklists)
    ? job.raw.assignedChecklists
    : [];
  const assignmentReason =
    job.assignmentReason ||
    (job.raw && job.raw.assignmentReason) ||
    null;

  return {
    id: job.vesselId != null ? job.vesselId : job.id,
    name: job.vesselName || 'Unnamed vessel',
    imo: job.vesselImo ? `IMO ${job.vesselImo}` : '',
    type: job.vesselType || '',
    flag: job.flag || '',
    port: '—',
    dueDate: job.dueDate ? formatDate(job.dueDate) : '—',
    priority: '—',
    status,
    inspectionStatus: job.status || null,
    openJob: true,
    date: formatDate(job.createdAt),
    location: job.flag || '',
    jobId: job.id,
    jobCode: job.jobCode,
    workflowStage: job.stage,
    // Backend permission flags are carried through untouched: the job screen
    // must be able to fail closed when `canInspect` is not explicitly true.
    canInspect: typeof job.canInspect === 'boolean' ? job.canInspect : null,
    lockReason: job.lockReason || null,
    documentVerificationPassed:
      typeof job.documentVerificationPassed === 'boolean' ? job.documentVerificationPassed : null,
    attachmentImageUrl: resolvedImg,
    projectId,
    projectTitle,
    projectDescription,
    projectStatus,
    projectImageUrl: projectImage,
    assignmentReason,
    assignedChecklists,
    image: resolvedImg ? { uri: resolvedImg } : VESSEL_THUMBS[index % VESSEL_THUMBS.length],
    raw: job.raw,
  };
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
//
// GET /api/v1/reports - the assurance reports the backend has generated.
// There is NO POST /api/v1/reports: an inspection is submitted through the
// mobile inspector API (POST /api/v1/mobile/inspector/jobs/{jobId}/submit),
// which is where the backend builds the Punch List from.

/** GET /api/v1/reports - every generated assurance report (newest first). */
export async function fetchReportsApi(token, { jobId } = {}) {
  const qs = jobId != null ? `?jobId=${encodeURIComponent(jobId)}` : '';
  const data = await request(`/reports${qs}`, { token });
  return Array.isArray(data) ? data : data && Array.isArray(data.items) ? data.items : [];
}

/** GET /api/v1/reports/{id} - one report with full details. */
export async function fetchReportDetailApi(token, id) {
  if (id == null) throw new ApiError('Report id is required.', 0, 'NO_ID');
  const data = await request(`/reports/${encodeURIComponent(id)}`, { token });
  return data;
}

// ---------------------------------------------------------------------------
// Documents — Document Verification module
// ---------------------------------------------------------------------------
//
// Contract source (all of these were called against the running server):
//
//   GET  /api/v1/documents/list[?vesselId=&jobId=]  -> [ document ]
//        each row embeds vessel{}, inspectionJob{}, requirement{} and
//        versions[] (each version embeds uploadedByUser{} and reviews[])
//   GET  /api/v1/documents/{id}                     -> document (same shape)
//   POST /api/v1/documents/{id}/reviews             body { decision, comments? }
//        ReviewDocumentDto: decision is an enum of exactly
//        ['accepted', 'returned'] and is REQUIRED; comments is optional.
//        The live server answers 400 for a missing/unknown decision and 404
//        for an unknown document id.
//   GET  /api/v1/documents/{id}/download[?version=] -> the raw file bytes.
//        Requires the Bearer token (401 without one), which is why the app
//        never hands this URL to the OS/browser bare.
//   GET  /api/v1/vessels/{id}/activity              -> audit trail; document
//        events appear with entityType 'documents', entityId, previousStatus,
//        newStatus, versionId, reason, actorName, actorRole, createdAt.
//
// IMPORTANT — the backend's whole decision vocabulary is "accepted"/"returned".
// There is no third "rejected" decision and the spec publishes no document
// status enum, so the inspector UI maps whatever status the backend reports
// and NEVER infers "verified" on its own (an unknown status stays unknown).

/** The only two decisions POST /documents/{id}/reviews accepts. */
export const DOC_DECISION = {
  ACCEPT: 'accepted',
  RETURN: 'returned',
};

/** The five verification statuses this module presents. */
export const DOC_STATUS = {
  PENDING: 'Pending Review',
  UNDER_REVIEW: 'Under Review',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  CORRECTION: 'Requires Correction',
};

// Backend status string -> one of DOC_STATUS. Only `under_review` was observed
// on live data; the rest make the UI robust to the other spellings an
// equivalent backend would plausibly return. An unmapped value returns null so
// it can never be silently presented as Verified.
const DOC_STATUS_ALIASES = {
  pending: DOC_STATUS.PENDING,
  pending_review: DOC_STATUS.PENDING,
  pending_verification: DOC_STATUS.PENDING,
  submitted: DOC_STATUS.PENDING,
  uploaded: DOC_STATUS.PENDING,
  under_review: DOC_STATUS.UNDER_REVIEW,
  in_review: DOC_STATUS.UNDER_REVIEW,
  reviewing: DOC_STATUS.UNDER_REVIEW,
  accepted: DOC_STATUS.VERIFIED,
  verified: DOC_STATUS.VERIFIED,
  approved: DOC_STATUS.VERIFIED,
  rejected: DOC_STATUS.REJECTED,
  declined: DOC_STATUS.REJECTED,
  returned: DOC_STATUS.CORRECTION,
  requires_correction: DOC_STATUS.CORRECTION,
  correction_required: DOC_STATUS.CORRECTION,
  returned_for_correction: DOC_STATUS.CORRECTION,
};

/** Map a backend status onto DOC_STATUS, or null when it is not recognised. */
export function normalizeDocStatus(raw) {
  if (raw == null || raw === '') return null;
  const key = String(raw).trim().toLowerCase().replace(/\s+/g, '_');
  return DOC_STATUS_ALIASES[key] || null;
}

/** Badge colours/icons per status ("UNKNOWN" is the neutral fallback). */
export const DOC_STATUS_META = {
  [DOC_STATUS.PENDING]: { bg: '#FFF1D6', fg: '#B26A00', icon: 'clock' },
  [DOC_STATUS.UNDER_REVIEW]: { bg: '#E8F0FE', fg: '#0B5CFF', icon: 'search' },
  [DOC_STATUS.VERIFIED]: { bg: '#E3F7E9', fg: '#16A34A', icon: 'check-circle' },
  [DOC_STATUS.REJECTED]: { bg: '#FFE3E3', fg: '#E5484D', icon: 'x-circle' },
  [DOC_STATUS.CORRECTION]: { bg: '#FFEFD6', fg: '#E8930C', icon: 'alert-circle' },
  UNKNOWN: { bg: '#EEF1F6', fg: '#5B6B85', icon: 'file-text' },
};

export function docStatusMeta(status) {
  return DOC_STATUS_META[status] || DOC_STATUS_META.UNKNOWN;
}

/** Human label for a backend enum value, e.g. registry_certificate. */
export function humanizeLabel(value) {
  if (!value) return '';
  return String(value)
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// documentType enum, straight from UploadDocumentDto in the spec.
export const DOC_TYPE_LABEL = {
  registry_certificate: 'Registry Certificate',
  class_certificate: 'Class Certificate',
  safety_equipment_certificate: 'Safety Equipment Certificate',
  iopp_certificate: 'IOPP Certificate',
  ism_smc: 'ISM / SMC',
  crew_manifest: 'Crew Manifest',
  load_line_certificate: 'Load Line Certificate',
  insurance_p_and_i: 'Insurance (P&I)',
  other: 'Other',
};

export function docTypeLabel(type) {
  if (!type) return 'Other';
  return DOC_TYPE_LABEL[type] || humanizeLabel(type);
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!n || Number.isNaN(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Timestamp (date + time) for audit rows; `formatDate` above is date-only. */
export function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(value)}, ${hh}:${mm}`;
}

/**
 * Normalise a backend document into the shape the verification screens render.
 * Every field maps to a real backend field; nothing is invented.
 *
 * `GET /mobile/inspector/jobs/{jobId}/documents` returns the same document
 * rows as the generic list, but without the nested `vessel` /
 * `inspectionJob` relations. The optional `fallback` context lets a job-scoped
 * screen fill those in from the job it already loaded, instead of showing
 * "Unknown vessel".
 */
export function mapDocument(doc, fallback = {}) {
  if (!doc) return null;
  const versions = Array.isArray(doc.versions) ? doc.versions : [];
  const current =
    versions.find((v) => v.versionNumber === doc.currentVersionNumber) ||
    versions[versions.length - 1] ||
    null;
  const reviews =
    current && Array.isArray(current.reviews) && current.reviews.length
      ? current.reviews
      : Array.isArray(doc.reviews)
      ? doc.reviews
      : [];
  const latestReview = reviews.length ? reviews[reviews.length - 1] : null;
  const rawStatus = doc.status || null;
  const status = normalizeDocStatus(rawStatus);
  const vessel = doc.vessel || fallback.vessel || null;
  const inspectionJob = doc.inspectionJob || fallback.job || null;

  return {
    id: doc.id,
    title: doc.title || 'Untitled document',
    documentType: doc.documentType || 'other',
    documentTypeLabel: docTypeLabel(doc.documentType),

    vesselId:
      doc.vesselId != null
        ? doc.vesselId
        : vessel && vessel.id != null
        ? vessel.id
        : null,
    vesselName: (vessel && vessel.name) || 'Unknown vessel',
    imo: vessel && vessel.imoNumber ? `IMO ${vessel.imoNumber}` : '',
    vesselType: (vessel && vessel.vesselType) || '',
    flag: (vessel && vessel.flagState) || '',

    jobId:
      doc.inspectionJobId != null
        ? doc.inspectionJobId
        : inspectionJob && inspectionJob.id != null
        ? inspectionJob.id
        : null,
    jobCode: (inspectionJob && inspectionJob.jobCode) || null,
    jobTitle: (inspectionJob && inspectionJob.title) || null,
    inspectionJob: inspectionJob
      ? {
          id: inspectionJob.id,
          jobCode: inspectionJob.jobCode || null,
          title: inspectionJob.title || null,
          vesselId: inspectionJob.vesselId ?? (vessel && vessel.id) ?? null,
          status: inspectionJob.status || null,
          stage: inspectionJob.workflowStage || inspectionJob.stage || null,
          workflowStage: inspectionJob.workflowStage || inspectionJob.stage || null,
          documentVerificationPassed:
            typeof inspectionJob.documentVerificationPassed === 'boolean'
              ? inspectionJob.documentVerificationPassed
              : null,
          checklistSubmittedAt: inspectionJob.checklistSubmittedAt || null,
          closedAt: inspectionJob.closedAt || null,
          updatedAt: inspectionJob.updatedAt || null,
        }
      : null,

    requirementId:
      doc.requirementId != null
        ? doc.requirementId
        : doc.requirement && doc.requirement.id != null
        ? doc.requirement.id
        : null,
    requirement: doc.requirement || null,
    isMandatory:
      doc.requirement && typeof doc.requirement.isMandatory === 'boolean'
        ? doc.requirement.isMandatory
        : typeof doc.isMandatory === 'boolean'
        ? doc.isMandatory
        : typeof doc.required === 'boolean'
        ? doc.required
        : Boolean(doc.documentType && String(doc.documentType).toLowerCase() !== 'other'),

    versionNumber: doc.currentVersionNumber != null ? doc.currentVersionNumber : current ? current.versionNumber : null,
    versionCount: versions.length,
    versionId: current ? current.id : null,
    fileName: current ? current.originalFilename : null,
    mimeType: current ? current.mimeType : null,
    fileSize: current && current.fileSize != null ? Number(current.fileSize) : null,
    uploadNotes: current ? current.uploadNotes : null,
    expiryDate: current ? current.expiryDate : null,
    isExpired: !!(current && current.isExpired),
    isDueSoon: !!(current && current.isDueSoon),

    uploadedBy:
      (current && current.uploadedByUser && current.uploadedByUser.fullName) ||
      (doc.uploader && doc.uploader.fullName) ||
      null,
    uploadedAt: (current && current.createdAt) || doc.createdAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,

    rawStatus,
    status, // DOC_STATUS value, or null when the backend value is unrecognised
    statusLabel: status || (rawStatus ? humanizeLabel(rawStatus) : 'Unknown'),

    reviews,
    latestReview,
    reviewComments:
      (latestReview && (latestReview.comments || latestReview.reason)) ||
      doc.reviewComments ||
      null,
    raw: doc,
  };
}

/**
 * Compute a lightweight signature for a list of mapped documents so polling
 * only updates React state when a document's status, version, review, or
 * embedded job verification state has actually changed.
 */
export function documentListSignature(docs) {
  if (!Array.isArray(docs) || !docs.length) return 'empty';
  return docs
    .map((d) => {
      if (!d) return '';
      const revId = d.latestReview && d.latestReview.id != null ? d.latestReview.id : '';
      const revAt = d.latestReview && d.latestReview.reviewedAt ? d.latestReview.reviewedAt : '';
      const jobVer =
        d.inspectionJob && typeof d.inspectionJob.documentVerificationPassed === 'boolean'
          ? d.inspectionJob.documentVerificationPassed
          : '';
      const jobSt = d.inspectionJob ? `${d.inspectionJob.status || ''}:${d.inspectionJob.workflowStage || ''}` : '';
      return `${d.id}:${d.rawStatus || ''}:${d.status || ''}:${d.versionNumber || ''}:${d.updatedAt || ''}:${revId}:${revAt}:${jobVer}:${jobSt}`;
    })
    .join('|');
}

/**
 * GET /api/v1/documents/list — every document, newest first.
 * `vesselId` / `jobId` are the only filters the endpoint supports; the app
 * filters by type / status client-side.
 */
export async function fetchDocumentsApi(token, { vesselId, jobId } = {}) {
  const qs = [];
  if (vesselId != null) qs.push(`vesselId=${encodeURIComponent(vesselId)}`);
  if (jobId != null) qs.push(`jobId=${encodeURIComponent(jobId)}`);
  const data = await request(`/documents/list${qs.length ? `?${qs.join('&')}` : ''}`, { token });
  const list = Array.isArray(data) ? data : [];
  return list.map(mapDocument);
}

/** GET /api/v1/documents/{id} — one document with its versions and reviews. */
export async function fetchDocumentApi(token, id) {
  const data = await request(`/documents/${encodeURIComponent(id)}`, { token });
  return mapDocument(data);
}

/**
 * GET /api/v1/documents/requirements/{jobId} — mandatory and optional
 * certificate requirements defined for an inspection job.
 */
export async function fetchDocumentRequirementsApi(token, jobId) {
  if (jobId == null || jobId === '') return [];
  const data = await request(`/documents/requirements/${encodeURIComponent(jobId)}`, { token });
  return Array.isArray(data) ? data : [];
}

/**
 * POST /api/v1/documents/{id}/reviews
 * Records the inspector's decision. `decision` must be 'accepted' or 'returned'
 * — the server rejects anything else with 400.
 */
export async function reviewDocumentApi(token, id, { decision, comments } = {}) {
  if (decision !== DOC_DECISION.ACCEPT && decision !== DOC_DECISION.RETURN) {
    throw new ApiError('A review must be either "accepted" or "returned".', 0, 'BAD_DECISION');
  }
  const trimmed = typeof comments === 'string' ? comments.trim() : '';
  return request(`/documents/${encodeURIComponent(id)}/reviews`, {
    method: 'POST',
    token,
    body: { decision, ...(trimmed ? { comments: trimmed } : null) },
  });
}

/**
 * Authenticated download URL. Kept inside the app: the endpoint needs the
 * Bearer token, so handing this to the OS browser would 401 *and* leak the
 * path of a confidential document.
 */
export function documentDownloadUrl(id, version) {
  const base = `${getActiveApiBaseUrl()}/documents/${encodeURIComponent(id)}/download`;
  return version != null ? `${base}?version=${encodeURIComponent(version)}` : base;
}

/** GET /api/v1/documents/{id}/preview — authenticated document preview URL. */
export function documentPreviewUrl(id, version) {
  const base = `${getActiveApiBaseUrl()}/documents/${encodeURIComponent(id)}/preview`;
  return version != null ? `${base}?version=${encodeURIComponent(version)}` : base;
}

/**
 * Fetch the file with the inspector's own token to prove secure access.
 * Returns the metadata (type + size). Saving/opening it in place would need
 * expo-file-system + a viewer, which this build deliberately does not bundle.
 */
export async function checkDocumentAccessApi(token, id, version) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    const res = await fetch(documentDownloadUrl(id, version), {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : null) },
      ...(controller ? { signal: controller.signal } : null),
    });
    if (!res.ok) throw new ApiError(messageForStatus(res.status), res.status);
    // Read the body to prove the file is actually retrievable, but do NOT use
    // Response.blob(): we only need the byte count, and React Native's Blob
    // copies the whole response into the native blob store and back out through
    // base64 (which expo/fetch warns about). arrayBuffer() reads the same bytes
    // with no extra Blob allocation and no base64 round-trip.
    const buffer = await res.arrayBuffer();
    return {
      ok: true,
      size: buffer ? buffer.byteLength : null,
      contentType: res.headers.get('content-type') || null,
    };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e && e.name === 'AbortError') {
      throw new ApiError('The download timed out. Check your connection.', 0, 'TIMEOUT');
    }
    throw new ApiError(`Cannot reach the SHIP server at ${API_BASE_URL}.`, 0, 'NETWORK');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---- Local file download (authenticated) ----------------------------------
// A document's bytes can never be handed to <Image>, a viewer or the OS as a
// bare URL: /documents/{id}/download answers 401 without the Bearer token
// (verified against the running server). The app fetches and validates the
// bytes itself, then writes them through expo-file-system to a verified local
// file:// URI for <Image> and the share sheet.

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'heif'];

/** Lowercased extension of a filename, ignoring any query/hash. '' when none. */
export function extensionOf(name) {
  const clean = String(name || '').split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  return dot > -1 && dot < clean.length - 1 ? clean.slice(dot + 1).toLowerCase() : '';
}

/** Is this a PDF? (mimeType first, filename extension second.) */
export function isPdfDocument(doc) {
  const mime = String((doc && doc.mimeType) || '').toLowerCase();
  if (mime === 'application/pdf' || mime.includes('pdf')) return true;
  if (mime && mime !== 'application/octet-stream') return false;
  return extensionOf(doc && doc.fileName) === 'pdf';
}

/**
 * Is this an image the preview can render inline in React Native?
 * Trusts the detected/backend `mimeType` first, never misclassifies a PDF as an image,
 * and falls back to supported filename extensions only when mimeType is absent.
 */
export function isPreviewableImage(doc) {
  const mime = String((doc && doc.mimeType) || '').toLowerCase();
  if (mime === 'application/pdf' || mime.includes('pdf')) return false;
  if (mime.startsWith('image/')) {
    return ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp'].some((m) =>
      mime.startsWith(m)
    );
  }
  if (!mime || mime === 'application/octet-stream') {
    const ext = extensionOf(doc && doc.fileName);
    return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext);
  }
  return false;
}

/** How the preview should present this file: 'image' | 'pdf' | 'other'. */
export function documentKind(doc) {
  if (isPdfDocument(doc)) return 'pdf';
  if (isPreviewableImage(doc)) return 'image';
  return 'other';
}

/** Best mime type for the share sheet, from the field or the extension. */
export function guessMimeType(doc) {
  const mime = String((doc && doc.mimeType) || '').trim().toLowerCase();
  if (mime && mime !== 'application/octet-stream') return mime;
  switch (extensionOf(doc && doc.fileName)) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'gif': return 'image/gif';
    case 'webp': return 'image/webp';
    case 'bmp': return 'image/bmp';
    case 'pdf': return 'application/pdf';
    case 'doc': return 'application/msword';
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    default: return mime || 'application/octet-stream';
  }
}

/**
 * Download one document version using the inspector's own token. Validate the
 * response metadata and bytes, then verify the local file before returning its
 * file:// URI to a preview component.
 *
 * @param {object} options
 * @param {boolean} [options.recordDownload=false] Only record in the Downloads
 *   tab when the user explicitly clicks "Secure download check" (never when a
 *   preview component auto-fetches a document to display inline).
 * @param {object} [options.inspector=null] Optional signed-in inspector object.
 */
export async function downloadDocumentFileApi(
  token,
  doc,
  { recordDownload = false, inspector = null } = {}
) {
  const id = doc && doc.id;
  if (id == null) throw new ApiError('This document has no id.', 0, 'NO_ID');

  const version = doc.versionNumber != null ? doc.versionNumber : undefined;
  const ext =
    extensionOf(doc.fileName) ||
    (function (mime) {
      const m = String(mime || '').toLowerCase();
      if (m.includes('png')) return 'png';
      if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
      if (m.includes('gif')) return 'gif';
      if (m.includes('webp')) return 'webp';
      if (m.includes('bmp')) return 'bmp';
      if (m.includes('pdf')) return 'pdf';
      return '';
    })(doc.mimeType) ||
    'bin';
  const ownerKey = resolveInspectorOwnerKey(token) || 'guest';
  const safeOwner = String(ownerKey).replace(/[^a-zA-Z0-9_-]/g, '_');
  const name = `ship-doc-${safeOwner}-${id}-v${version != null ? version : 'current'}.${ext}`;
  let destination = null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  const expectedKind = documentKind(doc);
  try {
    const response = await fetch(documentDownloadUrl(id, version), {
      headers: {
        Accept: '*/*',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(controller ? { signal: controller.signal } : {}),
    });
    const contentType = response.headers.get('content-type') || null;
    const contentLength = response.headers.get('content-length') || null;
    if (!response.ok) {
      const statusMessage =
        response.status === 401
          ? 'Your session has expired. Please log in again.'
          : response.status === 403
            ? 'Your account is not allowed to download this document (403).'
            : response.status === 404
              ? 'The server has no file stored for this document (404).'
              : messageForStatus(response.status);
      throw new ApiError(
        `${statusMessage} (Content-Type: ${contentType || 'missing'}; ` +
          `Content-Length: ${contentLength || 'missing'}).`,
        response.status
      );
    }

    const responseBytes = new Uint8Array(await response.arrayBuffer());
    let validation;
    try {
      validation = validateDocumentBytes({
        status: response.status,
        contentType,
        contentLength,
        bytes: responseBytes,
        expectedKind,
      });
    } catch (e) {
      throw new ApiError(e.message, response.status, 'INVALID_DOCUMENT_RESPONSE');
    }

    const savedName = validation.format
      ? `ship-doc-${safeOwner}-${id}-v${version != null ? version : 'current'}.${validation.format.extension}`
      : name;
    destination = new File(Paths.cache, savedName);
    if (destination.exists) {
      try { destination.delete(); } catch {}
    }
    await destination.write(responseBytes);

    if (!destination.exists) {
      throw new ApiError('The downloaded document was not created in app storage.', response.status, 'FILE_MISSING');
    }
    const savedBytes = await destination.bytes();
    if (savedBytes.byteLength !== responseBytes.byteLength) {
      throw new ApiError(
        `The downloaded file is incomplete: received ${responseBytes.byteLength} bytes but saved ${savedBytes.byteLength}.`,
        response.status,
        'FILE_SIZE_MISMATCH'
      );
    }

    const savedFormat = detectDocumentFormat(savedBytes);
    if (validation.format && (!savedFormat || savedFormat.mimeType !== validation.format.mimeType)) {
      throw new ApiError('The saved file does not match the downloaded document signature.', response.status, 'INVALID_LOCAL_FILE');
    }

    const uri = String(destination.uri || '');
    if (!uri.startsWith('file://')) {
      throw new ApiError('The downloaded document has an invalid local file URI.', response.status, 'INVALID_FILE_URI');
    }

    let base64 = null;
    try {
      if (typeof destination.base64 === 'function') {
        base64 = await destination.base64();
      }
    } catch {
      // destination.base64 fallback
    }
    if (!base64 && responseBytes && responseBytes.byteLength < 8 * 1024 * 1024) {
      try {
        if (typeof Buffer !== 'undefined') {
          base64 = Buffer.from(responseBytes).toString('base64');
        } else {
          let binary = '';
          const len = responseBytes.byteLength;
          const chunk = 8192;
          for (let i = 0; i < len; i += chunk) {
            const sub = responseBytes.subarray(i, Math.min(i + chunk, len));
            binary += String.fromCharCode.apply(null, sub);
          }
          base64 = typeof btoa !== 'undefined' ? btoa(binary) : null;
        }
      } catch {
        // ignore fallback errors
      }
    }

    const detectedMimeType = savedFormat ? savedFormat.mimeType : null;
    if (recordDownload === true && !validation.isServerPlaceholder) {
      const resolvedMime = detectedMimeType || doc.mimeType || guessMimeType(doc);
      await recordDownloadedDocument(
        {
          documentId: id,
          versionNumber: version != null ? version : null,
          title: doc.title || doc.fileName || savedName,
          fileName: doc.fileName || savedName,
          mimeType: resolvedMime,
          fileUri: uri,
          fileSize: savedBytes.byteLength,
          kind: documentKind({ ...doc, mimeType: resolvedMime, fileName: doc.fileName || savedName }),
          vesselName: doc.vesselName || null,
          jobCode: doc.jobCode || null,
          jobId: doc.jobId != null ? doc.jobId : null,
          vesselId: doc.vesselId != null ? doc.vesselId : null,
        },
        { token, inspector }
      ).catch(() => {});
    }

    return {
      uri,
      base64,
      size: savedBytes.byteLength,
      name: savedName,
      status: response.status,
      contentType,
      contentLength,
      detectedMimeType,
      isServerPlaceholder: !!validation.isServerPlaceholder,
    };
  } catch (e) {
    try {
      if (destination && destination.exists) destination.delete();
    } catch {
      // Preserve the original download error if cache cleanup itself fails.
    }
    if (e instanceof ApiError) throw e;
    if (e && e.name === 'AbortError') {
      throw new ApiError('The document download timed out. Check your connection and retry.', 0, 'TIMEOUT');
    }
    throw new ApiError(
      `Could not download or save the document. ${(e && e.message) || 'Check your connection and app storage, then retry.'}`,
      0,
      'DOWNLOAD'
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** GET /api/v1/vessels/{id}/activity — the audit trail for one vessel. */
export async function fetchVesselActivityApi(token, vesselId) {
  const data = await request(`/vessels/${encodeURIComponent(vesselId)}/activity`, { token });
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}

/** Audit entries for one document, newest first. */
export function documentAuditTrail(activityItems, documentId) {
  const wanted = String(documentId);
  return (activityItems || [])
    .filter((a) => a && a.entityType === 'documents' && String(a.entityId) === wanted)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

/**
 * May this signed-in user record document verification decisions?
 *
 * Two signals, either of which is enough, so the app never becomes stricter than
 * the backend it is talking to:
 *   * the backend's own permission — `documents:verify`;
 *   * the role the backend defines as the document verifier (`inspector` =
 *     "Field Inspector conducting document verification and checklists").
 *
 * The permission arm was added after a live probe returned HTTP 201 from
 * `POST /documents/2/reviews` for the admin account, proving the backend
 * authorises it. A role-name-only gate wrongly locked that account out of an
 * action the server accepted. Keeping the role arm means a backend that does not
 * return a permission list (or revokes nothing) can never lock out a real
 * inspector, which the previous implementation always allowed.
 */
export const DOCUMENT_VERIFIER_ROLE = 'inspector';
export const DOCUMENT_VERIFY_PERMISSION = 'documents:verify';

export function isDocumentVerifier(inspector) {
  if (!inspector) return false;
  if (inspector.role && String(inspector.role).trim().toLowerCase() === DOCUMENT_VERIFIER_ROLE) return true;
  const permissions = Array.isArray(inspector.permissions) ? inspector.permissions : [];
  return permissions.includes(DOCUMENT_VERIFY_PERMISSION);
}

// Dashboard summary groups. Kept identical to the list screen's filter chips so
// a card's number always equals the list it opens.
export const DOC_GROUP = {
  ALL: 'all',
  NEEDS: 'needs_verification',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
  CORRECTION: 'requires_correction',
};

export const DOC_GROUP_LABEL = {
  [DOC_GROUP.ALL]: 'All',
  [DOC_GROUP.NEEDS]: 'Needs Verification',
  [DOC_GROUP.VERIFIED]: 'Verified',
  [DOC_GROUP.REJECTED]: 'Rejected',
  [DOC_GROUP.CORRECTION]: 'Requires Correction',
};

export function docGroupOf(statusLabel) {
  if (statusLabel === DOC_STATUS.PENDING || statusLabel === DOC_STATUS.UNDER_REVIEW) return DOC_GROUP.NEEDS;
  if (statusLabel === DOC_STATUS.VERIFIED) return DOC_GROUP.VERIFIED;
  if (statusLabel === DOC_STATUS.REJECTED) return DOC_GROUP.REJECTED;
  if (statusLabel === DOC_STATUS.CORRECTION) return DOC_GROUP.CORRECTION;
  return null; // unrecognised -> reachable under "All" only
}

/** { all, needs_verification, verified, rejected, requires_correction } */
export function countDocumentsByGroup(docs) {
  const counts = {
    [DOC_GROUP.ALL]: 0,
    [DOC_GROUP.NEEDS]: 0,
    [DOC_GROUP.VERIFIED]: 0,
    [DOC_GROUP.REJECTED]: 0,
    [DOC_GROUP.CORRECTION]: 0,
  };
  (docs || []).forEach((d) => {
    counts[DOC_GROUP.ALL] += 1;
    const g = docGroupOf(d.statusLabel);
    if (g) counts[g] += 1;
  });
  return counts;
}

// ---------------------------------------------------------------------------
// Additional Swagger APIs from http://localhost:4000/api/docs#/
// ---------------------------------------------------------------------------

// ---- Vessels --------------------------------------------------------------

/** GET /api/v1/vessels/{id} — single vessel details. */
export async function fetchVesselByIdApi(token, id) {
  return request(`/vessels/${encodeURIComponent(id)}`, { token });
}

/** POST /api/v1/vessels — CreateVesselDto. */
export async function createVesselApi(token, body) {
  return request('/vessels', { method: 'POST', token, body });
}

/** PUT /api/v1/vessels/{id} — UpdateVesselDto. */
export async function updateVesselApi(token, id, body) {
  return request(`/vessels/${encodeURIComponent(id)}`, { method: 'PUT', token, body });
}

/** GET /api/v1/vessels/{id}/workflow — vessel workflow timeline/state. */
export async function fetchVesselWorkflowApi(token, id) {
  return request(`/vessels/${encodeURIComponent(id)}/workflow`, { token });
}

// ---- Projects -------------------------------------------------------------

/** GET /api/v1/projects — all projects (supports optional vesselId filter). */
export async function fetchProjectsApi(token, { vesselId } = {}) {
  const qs = vesselId != null && vesselId !== '' ? `?vesselId=${encodeURIComponent(vesselId)}` : '';
  const data = await request(`/projects${qs}`, { token });
  return Array.isArray(data) ? data : [];
}

/** GET /api/v1/projects/{id} — single project details. */
export async function fetchProjectByIdApi(token, id) {
  return request(`/projects/${encodeURIComponent(id)}`, { token });
}

/** POST /api/v1/projects — CreateProjectDto. */
export async function createProjectApi(token, body) {
  return request('/projects', { method: 'POST', token, body });
}

/** PUT /api/v1/projects/{id} — UpdateProjectDto. */
export async function updateProjectApi(token, id, body) {
  return request(`/projects/${encodeURIComponent(id)}`, { method: 'PUT', token, body });
}

/** PUT /api/v1/projects/{id}/vessels — UpdateProjectVesselsDto ({ vesselIds }). */
export async function updateProjectVesselsApi(token, id, vesselIds) {
  return request(`/projects/${encodeURIComponent(id)}/vessels`, {
    method: 'PUT',
    token,
    body: { vesselIds: Array.isArray(vesselIds) ? vesselIds : [] },
  });
}

/**
 * POST /api/v1/projects/upload-image (also aliased at /projects/uploadProjectImage)
 * Uploads an image for a project as multipart/form-data.
 */
export async function uploadProjectImageApi(token, asset = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const uri = rawAsset.uri ? String(rawAsset.uri).trim() : '';
  if (!uri) throw new ApiError('No image selected to upload.', 0, 'NO_IMAGE');

  const name = rawAsset.fileName || rawAsset.name || 'project-image.jpg';
  const type = rawAsset.mimeType || rawAsset.type || 'image/jpeg';
  const formData = new FormData();
  formData.append('file', { uri, name, type });

  const url = `${getActiveApiBaseUrl()}/projects/upload-image`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok) {
    const msg = payload && (payload.message || payload.error);
    throw new ApiError(
      (typeof msg === 'string' ? msg : '') || messageForStatus(res.status),
      res.status
    );
  }
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

// ---- Assignments ----------------------------------------------------------

/** GET /api/v1/assignments — all personnel assignments. */
export async function fetchAssignmentsApi(token, params = {}) {
  const qs = Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const data = await request(`/assignments${qs ? `?${qs}` : ''}`, { token });
  return Array.isArray(data) ? data : [];
}

/** GET /api/v1/assignments/job/{jobId} — assignments for one job. */
export async function fetchAssignmentsByJobIdApi(token, jobId) {
  const data = await request(`/assignments/job/${encodeURIComponent(jobId)}`, { token });
  return Array.isArray(data) ? data : [];
}

/** POST /api/v1/assignments — CreateAssignmentDto. */
export async function createAssignmentApi(token, body) {
  return request('/assignments', { method: 'POST', token, body });
}

/** POST /api/v1/assignments/vessel-assign — AssignVesselPersonnelDto. */
export async function assignVesselPersonnelApi(token, body) {
  return request('/assignments/vessel-assign', { method: 'POST', token, body });
}

/** POST /api/v1/assignments/reassign — ReassignDto. */
export async function reassignPersonnelApi(token, body) {
  return request('/assignments/reassign', { method: 'POST', token, body });
}

/** GET /api/v1/assignments/requests — reassignment requests. */
export async function fetchReassignmentRequestsApi(token) {
  const data = await request('/assignments/requests', { token });
  return Array.isArray(data) ? data : [];
}

/** POST /api/v1/assignments/requests — CreateReassignmentRequestDto. */
export async function createReassignmentRequestApi(token, body) {
  return request('/assignments/requests', { method: 'POST', token, body });
}

/** POST /api/v1/assignments/requests/{id}/resolve — ResolveReassignmentRequestDto. */
export async function resolveReassignmentRequestApi(token, id, body) {
  return request(`/assignments/requests/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    token,
    body,
  });
}

/**
 * POST /api/v1/assignments/upload-image (also aliased at /assignments/uploadAssignmentImage)
 * Uploads an image attachment for a vessel assignment as multipart/form-data.
 */
export async function uploadAssignmentImageApi(token, asset = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const uri = rawAsset.uri ? String(rawAsset.uri).trim() : '';
  if (!uri) throw new ApiError('No image selected to upload.', 0, 'NO_IMAGE');

  const name = rawAsset.fileName || rawAsset.name || 'assignment-image.jpg';
  const type = rawAsset.mimeType || rawAsset.type || 'image/jpeg';
  const formData = new FormData();
  formData.append('file', { uri, name, type });

  const url = `${getActiveApiBaseUrl()}/assignments/upload-image`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok) {
    const msg = payload && (payload.message || payload.error);
    throw new ApiError(
      (typeof msg === 'string' ? msg : '') || messageForStatus(res.status),
      res.status
    );
  }
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

// ---- Checklists -----------------------------------------------------------

/** GET /api/v1/checklists/templates — all checklist templates. */
export async function fetchChecklistTemplatesApi(token) {
  const data = await request('/checklists/templates', { token });
  return Array.isArray(data) ? data : [];
}

/** GET /api/v1/checklists/templates/{id} — single checklist template. */
export async function fetchChecklistTemplateByIdApi(token, id) {
  return request(`/checklists/templates/${encodeURIComponent(id)}`, { token });
}

/** POST /api/v1/checklists/templates — create checklist template. */
export async function createChecklistTemplateApi(token, body) {
  return request('/checklists/templates', { method: 'POST', token, body });
}

/** POST /api/v1/checklists/assign — AssignChecklistDto ({ inspectionJobId, templateId }). */
export async function assignChecklistTemplateApi(token, body) {
  return request('/checklists/assign', { method: 'POST', token, body });
}

/**
 * DELETE /api/v1/checklists/assignments/{assignmentId}
 * (also aliased at /checklists/unassignChecklistTemplate/{assignmentId})
 * Unassign an unstarted additional checklist part (Part B, Part C, Part D, ...).
 */
export async function unassignChecklistTemplateApi(token, assignmentId) {
  if (assignmentId == null || assignmentId === '') {
    throw new ApiError('Checklist assignment id is required.', 0, 'NO_ASSIGNMENT_ID');
  }
  return request(`/checklists/assignments/${encodeURIComponent(assignmentId)}`, {
    method: 'DELETE',
    token,
  });
}

/** GET /api/v1/checklists/job/{jobId} — checklist by job id. */
export async function fetchChecklistByJobIdApi(token, jobId) {
  return request(`/checklists/job/${encodeURIComponent(jobId)}`, { token });
}

/** POST /api/v1/checklists/responses — SaveInspectionResponseDto. */
export async function saveChecklistResponseApi(token, body) {
  return request('/checklists/responses', { method: 'POST', token, body });
}

/** POST /api/v1/checklists/responses/batch — BatchSaveInspectionResponseDto. */
export async function batchSaveChecklistResponsesApi(token, responses) {
  return request('/checklists/responses/batch', {
    method: 'POST',
    token,
    body: { responses: Array.isArray(responses) ? responses : [] },
  });
}

/** POST /api/v1/checklists/job/{jobId}/submit — submit checklist inspection. */
export async function submitChecklistInspectionApi(token, jobId) {
  return request(`/checklists/job/${encodeURIComponent(jobId)}/submit`, {
    method: 'POST',
    token,
  });
}

// ---- Documents (extended Swagger operations) ------------------------------

/** GET /api/v1/documents/job/{jobId} — documents for a specific job. */
export async function fetchDocumentsByJobIdApi(token, jobId, fallback = {}) {
  const data = await request(`/documents/job/${encodeURIComponent(jobId)}`, { token });
  const list = Array.isArray(data) ? data : [];
  return list.map((d) => mapDocument(d, fallback));
}

/** POST /api/v1/documents/requirements — CreateDocumentRequirementDto. */
export async function createDocumentRequirementApi(token, body) {
  return request('/documents/requirements', { method: 'POST', token, body });
}

/** POST /api/v1/documents/{id}/lock — lock document for review. */
export async function lockDocumentForReviewApi(token, id) {
  return request(`/documents/${encodeURIComponent(id)}/lock`, { method: 'POST', token });
}

/** POST /api/v1/documents/{id}/unlock — unlock document review. */
export async function unlockDocumentReviewApi(token, id) {
  return request(`/documents/${encodeURIComponent(id)}/unlock`, { method: 'POST', token });
}

/**
 * POST /api/v1/documents (also aliased at /documents/uploadDocument)
 * Upload a new vessel/job document as multipart/form-data (UploadDocumentDto).
 */
export async function uploadDocumentApi(token, asset = {}, fields = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const uri = rawAsset.uri ? String(rawAsset.uri).trim() : '';
  if (!uri) throw new ApiError('No file selected to upload.', 0, 'NO_FILE');

  const name = rawAsset.fileName || rawAsset.name || 'document.pdf';
  const type = rawAsset.mimeType || rawAsset.type || 'application/pdf';
  const formData = new FormData();
  formData.append('file', { uri, name, type });
  Object.entries(fields || {}).forEach(([k, v]) => {
    if (v != null && v !== '') formData.append(k, String(v));
  });

  const url = `${getActiveApiBaseUrl()}/documents`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  if (!res.ok) {
    const msg = payload && (payload.message || payload.error);
    throw new ApiError((typeof msg === 'string' ? msg : '') || messageForStatus(res.status), res.status);
  }
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

/**
 * POST /api/v1/documents/{id}/reupload (also aliased at /documents/reuploadDocument/{id})
 * Reupload a new version of an existing document as multipart/form-data (ReuploadDocumentDto).
 */
export async function reuploadDocumentApi(token, id, asset = {}, fields = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  if (id == null) throw new ApiError('Document id is required.', 0, 'NO_ID');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const uri = rawAsset.uri ? String(rawAsset.uri).trim() : '';
  if (!uri) throw new ApiError('No file selected to upload.', 0, 'NO_FILE');

  const name = rawAsset.fileName || rawAsset.name || 'document.pdf';
  const type = rawAsset.mimeType || rawAsset.type || 'application/pdf';
  const formData = new FormData();
  formData.append('file', { uri, name, type });
  Object.entries(fields || {}).forEach(([k, v]) => {
    if (v != null && v !== '') formData.append(k, String(v));
  });

  const url = `${getActiveApiBaseUrl()}/documents/${encodeURIComponent(id)}/reupload`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  if (!res.ok) {
    const msg = payload && (payload.message || payload.error);
    throw new ApiError((typeof msg === 'string' ? msg : '') || messageForStatus(res.status), res.status);
  }
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

/**
 * POST /api/v1/checklists/upload-photo (also aliased at /checklists/uploadInspectionPhoto, /checklists/upload)
 * Upload checklist photo evidence via the checklists controller.
 */
export async function uploadChecklistPhotoApi(token, asset = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const uri = rawAsset.uri ? String(rawAsset.uri).trim() : '';
  if (!uri) throw new ApiError('No photo selected to upload.', 0, 'NO_PHOTO');

  const name = rawAsset.fileName || rawAsset.name || 'inspection-photo.jpg';
  const type = rawAsset.mimeType || rawAsset.type || 'image/jpeg';
  const formData = new FormData();
  formData.append('file', { uri, name, type });

  const url = `${getActiveApiBaseUrl()}/checklists/upload-photo`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  if (!res.ok) {
    const msg = payload && (payload.message || payload.error);
    throw new ApiError((typeof msg === 'string' ? msg : '') || messageForStatus(res.status), res.status);
  }
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

// ---- Findings -------------------------------------------------------------

/** GET /api/v1/findings — all findings. */
export async function fetchFindingsApi(token) {
  const data = await request('/findings', { token });
  return Array.isArray(data) ? data : [];
}

/** GET /api/v1/findings/job/{jobId} — findings for one inspection job. */
export async function fetchFindingsByJobIdApi(token, jobId) {
  const data = await request(`/findings/job/${encodeURIComponent(jobId)}`, { token });
  return Array.isArray(data) ? data : [];
}

/** GET /api/v1/findings/{id} — single finding details. */
export async function fetchFindingByIdApi(token, id) {
  return request(`/findings/${encodeURIComponent(id)}`, { token });
}

/** POST /api/v1/findings — CreateFindingDto. */
export async function createFindingApi(token, body) {
  return request('/findings', { method: 'POST', token, body });
}

/** PUT /api/v1/findings/{id} — UpdateFindingDto. */
export async function updateFindingApi(token, id, body) {
  return request(`/findings/${encodeURIComponent(id)}`, { method: 'PUT', token, body });
}

/** POST /api/v1/findings/{id}/responses — OwnerResponseDto ({ responseNotes }). */
export async function submitFindingOwnerResponseApi(token, id, responseNotes) {
  return request(`/findings/${encodeURIComponent(id)}/responses`, {
    method: 'POST',
    token,
    body: { responseNotes },
  });
}

/**
 * POST /api/v1/findings/{id}/evidence (also aliased at /findings/uploadFindingEvidence/{id})
 * Upload evidence file for a finding as multipart/form-data.
 */
export async function uploadFindingEvidenceApi(token, id, asset = {}, fields = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  if (id == null) throw new ApiError('Finding id is required.', 0, 'NO_ID');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const uri = rawAsset.uri ? String(rawAsset.uri).trim() : '';
  if (!uri) throw new ApiError('No evidence file selected to upload.', 0, 'NO_FILE');

  const name = rawAsset.fileName || rawAsset.name || 'finding-evidence.jpg';
  const type = rawAsset.mimeType || rawAsset.type || 'image/jpeg';
  const formData = new FormData();
  formData.append('file', { uri, name, type });
  Object.entries(fields || {}).forEach(([k, v]) => {
    if (v != null && v !== '') formData.append(k, String(v));
  });

  const url = `${getActiveApiBaseUrl()}/findings/${encodeURIComponent(id)}/evidence`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  if (!res.ok) {
    const msg = payload && (payload.message || payload.error);
    throw new ApiError((typeof msg === 'string' ? msg : '') || messageForStatus(res.status), res.status);
  }
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

/** POST /api/v1/findings/{id}/extension-requests — CreateExtensionRequestDto. */
export async function requestFindingExtensionApi(token, id, { requestedDays, reason }) {
  return request(`/findings/${encodeURIComponent(id)}/extension-requests`, {
    method: 'POST',
    token,
    body: { requestedDays, reason },
  });
}

/** POST /api/v1/findings/extension-requests/{id}/resolve — ResolveExtensionRequestDto. */
export async function resolveFindingExtensionApi(token, id, { approved, reviewerNotes }) {
  return request(`/findings/extension-requests/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    token,
    body: { approved, ...(reviewerNotes ? { reviewerNotes } : null) },
  });
}

/** POST /api/v1/findings/{id}/verify — VerifyFindingDto ({ status, verificationNotes }). */
export async function verifyFindingClosureApi(token, id, { status, verificationNotes }) {
  return request(`/findings/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    token,
    body: { status, verificationNotes },
  });
}

/** GET /api/v1/findings/evidence/{evidenceId}/download */
export function findingEvidenceDownloadUrl(evidenceId) {
  return `${getActiveApiBaseUrl()}/findings/evidence/${encodeURIComponent(evidenceId)}/download`;
}

/** GET /api/v1/findings/evidence/{evidenceId}/preview */
export function findingEvidencePreviewUrl(evidenceId) {
  return `${getActiveApiBaseUrl()}/findings/evidence/${encodeURIComponent(evidenceId)}/preview`;
}

// ---- Inspection Jobs (extended Swagger operations) ------------------------

/** GET /api/v1/jobs/{id} — single inspection job details. */
export async function fetchJobByIdApi(token, id) {
  return request(`/jobs/${encodeURIComponent(id)}`, { token });
}

/** POST /api/v1/jobs — CreateInspectionJobDto. */
export async function createJobApi(token, body) {
  return request('/jobs', { method: 'POST', token, body });
}

/** POST /api/v1/jobs/{id}/review-decision — ReviewInspectionDecisionDto. */
export async function recordJobReviewDecisionApi(token, id, body) {
  return request(`/jobs/${encodeURIComponent(id)}/review-decision`, {
    method: 'POST',
    token,
    body,
  });
}

/** POST /api/v1/jobs/{id}/close — FinalClosureDto ({ closureNotes }). */
export async function closeJobApi(token, id, closureNotes) {
  return request(`/jobs/${encodeURIComponent(id)}/close`, {
    method: 'POST',
    token,
    body: { closureNotes },
  });
}

/** GET /api/v1/jobs/{id}/timeline — job workflow timeline. */
export async function fetchJobTimelineApi(token, id) {
  const data = await request(`/jobs/${encodeURIComponent(id)}/timeline`, { token });
  return Array.isArray(data) ? data : [];
}

// ---- Users, Roles, Menus & Screens ----------------------------------------

/** GET /api/v1/users — all users. */
export async function fetchUsersApi(token) {
  const data = await request('/users', { token });
  return Array.isArray(data) ? data : [];
}

/** GET /api/v1/users/{id} — single user by id. */
export async function fetchUserByIdApi(token, id) {
  return request(`/users/${encodeURIComponent(id)}`, { token });
}

/** POST /api/v1/users — CreateUserDto. */
export async function createUserApi(token, body) {
  return request('/users', { method: 'POST', token, body });
}

/** PATCH /api/v1/users/{id}/status — toggle user active status. */
export async function updateUserStatusApi(token, id, body) {
  return request(`/users/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    token,
    body,
  });
}

/** GET /api/v1/users/roles — all roles. */
export async function fetchRolesApi(token) {
  const data = await request('/users/roles', { token });
  return Array.isArray(data) ? data : [];
}

/** POST /api/v1/users/roles — CreateRoleDto. */
export async function createRoleApi(token, body) {
  return request('/users/roles', { method: 'POST', token, body });
}

/** GET /api/v1/users/menus — current user's navigation menus. */
export async function fetchUserMenusApi(token) {
  const data = await request('/users/menus', { token });
  return Array.isArray(data) ? data : [];
}

/** GET /api/v1/users/screens — all screens. */
export async function fetchScreensApi(token) {
  const data = await request('/users/screens', { token });
  return Array.isArray(data) ? data : [];
}

/** POST /api/v1/users/screens — CreateScreenDto. */
export async function createScreenApi(token, body) {
  return request('/users/screens', { method: 'POST', token, body });
}

/** PUT /api/v1/users/screens/{id} — UpdateScreenDto. */
export async function updateScreenApi(token, id, body) {
  return request(`/users/screens/${encodeURIComponent(id)}`, { method: 'PUT', token, body });
}

/** DELETE /api/v1/users/screens/{id} — delete screen by id. */
export async function deleteScreenApi(token, id) {
  return request(`/users/screens/${encodeURIComponent(id)}`, { method: 'DELETE', token });
}

/** PATCH /api/v1/users/screens/{id}/status — toggle screen status. */
export async function updateScreenStatusApi(token, id, body) {
  return request(`/users/screens/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    token,
    body,
  });
}

/** POST /api/v1/users/screens/reorder — ReorderScreensDto. */
export async function reorderScreensApi(token, body) {
  return request('/users/screens/reorder', { method: 'POST', token, body });
}

/** POST /api/v1/users/roles/assign-screens — AssignScreensToRoleDto. */
export async function assignScreensToRoleApi(token, body) {
  return request('/users/roles/assign-screens', { method: 'POST', token, body });
}

/**
 * POST /api/v1/users/upload-aadhar (also aliased at /users/uploadAadhar)
 * Upload Aadhar document/image as multipart/form-data.
 */
export async function uploadAadharApi(token, asset = {}) {
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
  const rawAsset = typeof asset === 'string' ? { uri: asset } : asset || {};
  const uri = rawAsset.uri ? String(rawAsset.uri).trim() : '';
  if (!uri) throw new ApiError('No file selected to upload.', 0, 'NO_FILE');

  const name = rawAsset.fileName || rawAsset.name || 'aadhar.jpg';
  const type = rawAsset.mimeType || rawAsset.type || 'image/jpeg';
  const formData = new FormData();
  formData.append('file', { uri, name, type });

  const url = `${getActiveApiBaseUrl()}/users/upload-aadhar`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  if (!res.ok) {
    const msg = payload && (payload.message || payload.error);
    throw new ApiError((typeof msg === 'string' ? msg : '') || messageForStatus(res.status), res.status);
  }
  if (payload && typeof payload === 'object' && 'success' in payload) return payload.data;
  return payload;
}

/** GET /api/v1/users/aadhar/{filename} (also aliased at /users/downloadAadhar/{filename}) */
export function userAadharUrl(filename) {
  if (!filename) return null;
  const raw = String(filename).trim();
  if (!raw) return null;
  if (/^(https?:|file:|content:|data:)/i.test(raw)) return raw;
  const base = getActiveApiBaseUrl();
  const origin = base.replace(/\/api\/v\d+\/?$/i, '');
  if (raw.startsWith('/api/')) return `${origin}${raw}`;
  if (raw.startsWith('/')) return `${base}${raw}`;
  return `${base}/users/aadhar/${encodeURIComponent(raw)}`;
}

// ---- Settings & Audit Logs ------------------------------------------------

/** GET /api/v1/settings — all system settings. */
export async function fetchSettingsApi(token) {
  const data = await request('/settings', { token });
  return Array.isArray(data) ? data : data || {};
}

/** PUT /api/v1/settings — update setting. */
export async function updateSettingApi(token, body) {
  return request('/settings', { method: 'PUT', token, body });
}

/** GET /api/v1/audit-logs — system audit logs. */
export async function fetchAuditLogsApi(token, params = {}) {
  const qs = Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const data = await request(`/audit-logs${qs ? `?${qs}` : ''}`, { token });
  return Array.isArray(data) ? data : data && Array.isArray(data.items) ? data.items : [];
}
