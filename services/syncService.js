// Automatic / resumable synchronization of the offline checklist queue.
import NetInfo from '@react-native-community/netinfo';
import { probeServerApi } from './api';
import { saveInspectionResponseApi, uploadInspectionPhotoApi } from './mobileApi';
import { getPendingResponses, removePendingResponse } from './storage';
import { markOperationStatus, getPendingCount } from './offlineDb';
import { parsePhotoEvidence, stringifyPhotos } from './checklistModel';

let syncLock = false;
let retryTimer = null;

function isNetworkError(err) {
  if (!err) return false;
  if (err.status === 0) return true;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('timeout') ||
    msg.includes('econn') ||
    msg.includes('unreachable')
  );
}

function backoffMs(retryCount) {
  const base = 1000;
  const max = 30000;
  return Math.min(max, base * Math.pow(2, Math.max(0, retryCount)));
}

export async function syncPendingResponses(token, { onProgress } = {}) {
  if (!token) return 0;
  if (syncLock) return 0;
  syncLock = true;
  let success = 0;
  try {
    // Backend reachability, not just link state.
    let online = false;
    try {
      const probe = await probeServerApi();
      online = !!(probe && probe.reachable);
    } catch {
      online = false;
    }
    if (!online) return 0;

    const ops = await getPendingResponses();
    const total = ops.length;
    if (!total) return 0;

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (!op.grade) continue;
      const id = `${op.assignmentId}:${op.checklistItemId}`;
      await markOperationStatus(id, 'IN_PROGRESS');

      try {
        // Upload a queued offline photo first, if any.
        let evidenceJson = op.evidencePhotosJson;
        if (op.pendingPhotoUri && !evidenceJson) {
          const uploaded = await uploadInspectionPhotoApi(token, { uri: op.pendingPhotoUri });
          if (uploaded) {
            evidenceJson = stringifyPhotos([uploaded]);
          }
        }

        const response = {
          assignmentId: op.assignmentId,
          checklistItemId: op.checklistItemId,
          grade: op.grade,
          observationNotes: op.observationNotes,
          measurementReading: op.measurementReading,
          evidencePhotosJson: evidenceJson,
        };

        await saveInspectionResponseApi(token, response);

        await markOperationStatus(id, 'SYNCED', {
          evidencePhotosJson: evidenceJson,
          pendingPhotoUri: null,
          attachmentStatus: op.pendingPhotoUri ? 'uploaded' : op.attachmentStatus,
        });
        await removePendingResponse(op);
        success += 1;
        if (onProgress) onProgress({ done: success, total, item: op.checklistItemId });
      } catch (err) {
        const retryCount = (op.retryCount || 0) + 1;
        await markOperationStatus(id, 'FAILED', {
          retryCount,
          lastError: err && err.message ? err.message : String(err),
        });

        if (isNetworkError(err)) {
          // Stop; the next connectivity event will resume.
          break;
        }
        // Backend/validation error: keep failed and continue with the rest.
      }
    }

    // Schedule a retry for any remaining failed items.
    const remaining = await getPendingCount();
    if (remaining > 0 && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = null;
        syncPendingResponses(token, { onProgress }).catch(() => {});
      }, 5000);
    }

    return success;
  } finally {
    syncLock = false;
  }
}

export function startNetworkMonitoring(tokenProvider, onStatus) {
  const unsubscribe = NetInfo.addEventListener(async (state) => {
    const linked = !!(state && state.isConnected && state.isInternetReachable);
    if (!linked) {
      if (onStatus) onStatus('waiting');
      return;
    }
    if (onStatus) onStatus('checking');
    const token = typeof tokenProvider === 'function' ? tokenProvider() : tokenProvider;
    if (!token) return;
    try {
      const success = await syncPendingResponses(token, {
        onProgress: (p) => {
          if (onStatus) onStatus('syncing', p);
        },
      });
      if (onStatus) onStatus(success > 0 ? 'synced' : 'idle');
    } catch {
      if (onStatus) onStatus('failed');
    }
  });
  return unsubscribe;
}

export function clearRetryTimer() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}
