// Persistent offline queue backed by SQLite (expo-sqlite).
// This replaces the previous AsyncStorage-based pending response queue so that
// checklist answers, sync state, retry counts and attachment references survive
// app restarts, crashes and phone reboots.
import * as SQLite from 'expo-sqlite';
import AsyncStorage from '@react-native-async-storage/async-storage';

const DB_NAME = 'ship_offline.db';
const LEGACY_PENDING_KEY = 'inspector_pending_responses';

let dbPromise = null;

export async function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS pending_responses (
          id TEXT PRIMARY KEY NOT NULL,
          assignmentId TEXT,
          checklistItemId TEXT,
          grade TEXT,
          observationNotes TEXT,
          measurementReading TEXT,
          evidencePhotosJson TEXT,
          pendingPhotoUri TEXT,
          jobId TEXT,
          status TEXT NOT NULL DEFAULT 'PENDING',
          retryCount INTEGER NOT NULL DEFAULT 0,
          lastError TEXT,
          serverRecordId TEXT,
          attachmentStatus TEXT,
          createdAt INTEGER NOT NULL,
          updatedAt INTEGER NOT NULL
        );
      `);
      // Recover interrupted operations after a crash/restart.
      await db.runAsync(
        `UPDATE pending_responses SET status='PENDING', updatedAt=? WHERE status='IN_PROGRESS'`,
        [Date.now()]
      );
      // One-time migration from the legacy AsyncStorage queue.
      try {
        const raw = await AsyncStorage.getItem(LEGACY_PENDING_KEY);
        if (raw) {
          const list = JSON.parse(raw);
          if (Array.isArray(list)) {
            for (const r of list) {
              if (!r) continue;
              const id = `${r.assignmentId}:${r.checklistItemId}`;
              const now = Date.now();
              await db.runAsync(
                `INSERT OR IGNORE INTO pending_responses
                 (id, assignmentId, checklistItemId, grade, observationNotes, measurementReading,
                  evidencePhotosJson, pendingPhotoUri, jobId, status, retryCount, createdAt, updatedAt)
                 VALUES (?,?,?,?,?,?,?,?,?,'PENDING',0,?,?)`,
                [
                  id,
                  r.assignmentId != null ? String(r.assignmentId) : null,
                  r.checklistItemId != null ? String(r.checklistItemId) : null,
                  r.grade != null ? String(r.grade) : null,
                  r.observationNotes != null ? String(r.observationNotes) : null,
                  r.measurementReading != null ? String(r.measurementReading) : null,
                  r.evidencePhotosJson != null ? String(r.evidencePhotosJson) : null,
                  r.pendingPhotoUri != null ? String(r.pendingPhotoUri) : null,
                  r.jobId != null ? String(r.jobId) : null,
                  now,
                  now,
                ]
              );
            }
          }
          await AsyncStorage.removeItem(LEGACY_PENDING_KEY);
        }
      } catch (e) {
        // Migration failures must never block startup.
      }
      return db;
    })();
  }
  return dbPromise;
}

function rowToResponse(row) {
  if (!row) return null;
  return {
    assignmentId: row.assignmentId,
    checklistItemId: row.checklistItemId,
    grade: row.grade,
    observationNotes: row.observationNotes,
    measurementReading: row.measurementReading,
    evidencePhotosJson: row.evidencePhotosJson,
    pendingPhotoUri: row.pendingPhotoUri,
    jobId: row.jobId,
    status: row.status,
    retryCount: row.retryCount,
    lastError: row.lastError,
    serverRecordId: row.serverRecordId,
    attachmentStatus: row.attachmentStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function initOfflineDb() {
  await getDb();
}

export async function getPendingResponses() {
  const db = await getDb();
  const rows = await db.getAllAsync(
    `SELECT * FROM pending_responses WHERE status IN ('PENDING','FAILED','IN_PROGRESS') ORDER BY createdAt ASC`
  );
  return rows.map(rowToResponse);
}

export async function queuePendingResponse(response) {
  if (!response) return;
  const db = await getDb();
  const id = `${response.assignmentId}:${response.checklistItemId}`;
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO pending_responses
     (id, assignmentId, checklistItemId, grade, observationNotes, measurementReading,
      evidencePhotosJson, pendingPhotoUri, jobId, status, retryCount, lastError, serverRecordId,
      attachmentStatus, createdAt, updatedAt)
     VALUES (?,?,?,?,?,?,?,?,?,'PENDING',?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       grade=excluded.grade,
       observationNotes=excluded.observationNotes,
       measurementReading=excluded.measurementReading,
       evidencePhotosJson=excluded.evidencePhotosJson,
       pendingPhotoUri=excluded.pendingPhotoUri,
       jobId=excluded.jobId,
       status='PENDING',
       lastError=NULL,
       updatedAt=excluded.updatedAt`,
    [
      id,
      response.assignmentId != null ? String(response.assignmentId) : null,
      response.checklistItemId != null ? String(response.checklistItemId) : null,
      response.grade != null ? String(response.grade) : null,
      response.observationNotes != null ? String(response.observationNotes) : null,
      response.measurementReading != null ? String(response.measurementReading) : null,
      response.evidencePhotosJson != null ? String(response.evidencePhotosJson) : null,
      response.pendingPhotoUri != null ? String(response.pendingPhotoUri) : null,
      response.jobId != null ? String(response.jobId) : null,
      0,        // retryCount
      null,     // lastError
      null,     // serverRecordId
      null,     // attachmentStatus
      now,      // createdAt
      now,      // updatedAt
    ]
  );
}

export async function removePendingResponse(response) {
  if (!response) return;
  const db = await getDb();
  const id = `${response.assignmentId}:${response.checklistItemId}`;
  await db.runAsync(`DELETE FROM pending_responses WHERE id=?`, [id]);
}

export async function clearPendingResponses() {
  const db = await getDb();
  await db.runAsync(`DELETE FROM pending_responses`);
}

export async function markOperationStatus(id, status, patch = {}) {
  const db = await getDb();
  const now = Date.now();
  const fields = [];
  const values = [];
  if (status) {
    fields.push('status=?');
    values.push(status);
  }
  if (patch.retryCount != null) {
    fields.push('retryCount=?');
    values.push(patch.retryCount);
  }
  if (patch.lastError !== undefined) {
    fields.push('lastError=?');
    values.push(patch.lastError);
  }
  if (patch.serverRecordId !== undefined) {
    fields.push('serverRecordId=?');
    values.push(patch.serverRecordId);
  }
  if (patch.attachmentStatus !== undefined) {
    fields.push('attachmentStatus=?');
    values.push(patch.attachmentStatus);
  }
  if (patch.pendingPhotoUri !== undefined) {
    fields.push('pendingPhotoUri=?');
    values.push(patch.pendingPhotoUri);
  }
  if (patch.evidencePhotosJson !== undefined) {
    fields.push('evidencePhotosJson=?');
    values.push(patch.evidencePhotosJson);
  }
  fields.push('updatedAt=?');
  values.push(now);
  values.push(id);
  await db.runAsync(`UPDATE pending_responses SET ${fields.join(', ')} WHERE id=?`, values);
}

export async function getPendingCount() {
  const db = await getDb();
  const row = await db.getFirstAsync(
    `SELECT COUNT(*) as c FROM pending_responses WHERE status IN ('PENDING','FAILED','IN_PROGRESS')`
  );
  return row ? row.c : 0;
}

export async function getSyncSummary() {
  const db = await getDb();
  const total = await db.getFirstAsync(`SELECT COUNT(*) as c FROM pending_responses`);
  const pending = await db.getFirstAsync(
    `SELECT COUNT(*) as c FROM pending_responses WHERE status IN ('PENDING','FAILED','IN_PROGRESS')`
  );
  const synced = await db.getFirstAsync(`SELECT COUNT(*) as c FROM pending_responses WHERE status='SYNCED'`);
  return {
    total: total ? total.c : 0,
    pending: pending ? pending.c : 0,
    synced: synced ? synced.c : 0,
  };
}
