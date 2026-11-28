import React, { createContext, useContext, useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  getToken,
  clearToken,
  getPendingResponses,
  queuePendingResponse,
  removePendingResponse,
  clearPendingResponses,
} from './storage';
import { initOfflineDb, getPendingCount } from './offlineDb';
import { syncPendingResponses, startNetworkMonitoring, clearRetryTimer } from './syncService';
import NetInfo from '@react-native-community/netinfo';
import {
  fetchProfileApi,
  logoutApi,
  probeServerApi,
  fetchDocumentsApi,
  fetchDocumentRequirementsApi,
  documentListSignature,
  ApiError,
} from './api';
import {
  fetchInspectorChecklistApi,
  saveInspectionResponseApi,
  batchSaveInspectionResponsesApi,
  uploadInspectionPhotoApi,
  submitInspectionApi,
  mediaUrlOf,
} from './mobileApi';
import {
  verifyInspectionAssignmentApi,
  fetchAssignedInspectionJobApi,
  clearAssignmentCache,
} from './inspectionAccess';
import { normalizeGrade } from './grades';
import * as FileSystem from 'expo-file-system/legacy';
import { parsePhotoEvidence, stringifyPhotos } from './checklistModel';
import {
  checklistIsReadOnly,
  inspectionEditLock,
  evaluateDocumentVerification,
} from './inspectionRules';

/**
 * The inspection session.
 *
 * The checklist is NOT defined in the app: it is the one the backend assigned to
 * the job (GET /api/v1/mobile/inspector/jobs/{jobId}/checklist), and every
 * answer is written straight back to the backend
 * (POST /api/v1/mobile/inspector/save-response). Nothing about an inspection
 * lives only on the phone any more - the device keeps a small queue of answers
 * that the server has not confirmed yet (e.g. captured while offline), and
 * nothing else.
 */

const InspectionContext = createContext(null);

/** One checklist item with its saved answer. */
function answerFor(response) {
  if (!response) return { status: null, remark: '', measurementReading: '', photo: null, photoEvidence: [] };
  const evidence = Array.isArray(response.photoEvidence)
    ? response.photoEvidence
    : parsePhotoEvidence(response.evidencePhotos);
  const first = evidence[0] || null;
  return {
    status: normalizeGrade(response.grade),
    remark: response.observationNotes || '',
    measurementReading:
      response.measurementReading == null ? '' : String(response.measurementReading),
    photo: first ? mediaUrlOf(first) : null,
    photoEvidence: evidence,
  };
}

/** Build the { itemId: answer } map the screens read. */
function answersFrom(checklist) {
  const map = {};
  (checklist.items || []).forEach((item) => {
    map[item.id] = {
      ...answerFor(checklist.responses[item.id]),
      // One job can carry several assignments, so the assignment that owns
      // this item is remembered with the answer.
      assignmentId: item.assignmentId || checklist.assignmentId || null,
      synced: true,
      error: null,
    };
  });
  return map;
}

/**
 * Put the answers the server has not confirmed yet back on top of the server
 * snapshot, so a refresh never hides work that is still queued on the device.
 * Only queue entries that belong to this job's assignments are applied.
 */
function mergePendingAnswers(serverAnswers, checklist, pending) {
  const next = { ...serverAnswers };
  const assignmentIds = new Set(
    (checklist.items || [])
      .map((i) => (i.assignmentId != null ? String(i.assignmentId) : null))
      .filter(Boolean)
  );
  (pending || []).forEach((r) => {
    const id = r.checklistItemId == null ? null : String(r.checklistItemId);
    if (!id || !next[id]) return;
    if (r.assignmentId != null && !assignmentIds.has(String(r.assignmentId))) return;
    const evidence = parsePhotoEvidence(r.evidencePhotosJson);
    const first = evidence[0] || null;
    next[id] = {
      ...next[id],
      status: normalizeGrade(r.grade),
      remark:
        r.observationNotes == null ? next[id].remark || '' : String(r.observationNotes),
      measurementReading:
        r.measurementReading == null ? next[id].measurementReading || '' : String(r.measurementReading),
      photo: first ? mediaUrlOf(first) : r.pendingPhotoUri || next[id].photo,
      photoEvidence: evidence.length ? evidence : next[id].photoEvidence || [],
      pendingPhotoUri: r.pendingPhotoUri || null,
      synced: false,
      error: 'Waiting to be confirmed by the server.',
    };
  });
  return next;
}

/**
 * Merge a fresh server snapshot into the answers on screen. Answers that are
 * still being saved (or still queued) win, so a refresh that races with a save
 * cannot undo it.
 */
function mergeServerAnswers(serverAnswers, localAnswers) {
  const next = { ...serverAnswers };
  Object.keys(localAnswers || {}).forEach((id) => {
    const local = localAnswers[id];
    if (!local || !next[id]) return;
    if (local.saving || local.synced === false) next[id] = { ...next[id], ...local };
  });
  return next;
}

function evidenceMatches(expected, actual) {
  const expectedName = expected && (expected.storageFilename || expected.filename);
  const actualName = actual && (actual.storageFilename || actual.filename);
  if (expectedName && actualName) return String(expectedName) === String(actualName);
  return !!mediaUrlOf(expected) && mediaUrlOf(expected) === mediaUrlOf(actual);
}

/** The empty checklist state (also used when a job is closed or signed out). */
function emptyMeta() {
  return {
    assignmentId: null,
    templateId: null,
    templateName: '',
    parts: [],
    sections: [],
    items: [],
    jobId: null,
    loading: false,
    error: '',
    canInspect: null,
    isLocked: null,
    lockReason: null,
    verificationComplete: null,
    assignmentStatus: null,
    assignments: [],
  };
}

export function InspectionProvider({ children }) {
  const [token, setToken] = useState(null);
  const [inspector, setInspector] = useState(null);
  const [ships, setShips] = useState([]);
  const [selectedShip, setSelectedShip] = useState(null);

  // The checklist the backend assigned to the current job.
  //   meta = { assignmentId, templateName, sections, items, jobId, loading, error,
  //            canInspect, isLocked, lockReason, verificationComplete }
  const [meta, setMeta] = useState(emptyMeta());
  // answers = { [itemId]: { status, remark, photo, synced, error } }
  const [answers, setAnswers] = useState({});
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const [pendingCount, setPendingCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState('idle'); // idle | waiting | checking | syncing | synced | failed
  const [syncProgress, setSyncProgress] = useState({ done: 0, total: 0 });
  const [lastSyncAt, setLastSyncAt] = useState(null);
  // The full job record of the open inspection (reviewer status, review
  // actions, approvals, dates). It is only ever loaded for an assigned job.
  const [job, setJob] = useState(null);
  const [jobLoading, setJobLoading] = useState(false);
  const [jobError, setJobError] = useState('');
  // Shared per-job document & requirement cache so DocumentVerificationScreen,
  // DocumentReviewScreen, InspectionDetailsScreen, and ReviewSubmitScreen all
  // share live document statuses without waiting for separate fetches.
  const [jobDocsByJobId, setJobDocsByJobId] = useState({});
  const [jobReqsByJobId, setJobReqsByJobId] = useState({});
  const jobDocsRef = useRef(jobDocsByJobId);
  jobDocsRef.current = jobDocsByJobId;
  const jobReqsRef = useRef(jobReqsByJobId);
  jobReqsRef.current = jobReqsByJobId;
  // False until the stored session has been read, so the splash screen does not
  // route to the dashboard before the token is available.
  const [authReady, setAuthReady] = useState(false);
  const [authRestoreError, setAuthRestoreError] = useState('');

  // A scheduled re-read of the checklist after a successful save.
  const refreshTimer = useRef(null);
  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    []
  );

  // ---- Offline database -----------------------------------------------------
  useEffect(() => {
    initOfflineDb().catch(() => {});
  }, []);

  // ---- Backend connectivity -------------------------------------------------
  // A pure reachability signal used by the connection-error banner. It never
  // substitutes data: when the backend is down, screens show an error.
  const [backendStatus, setBackendStatus] = useState('unknown'); // unknown | online | offline
  const [checkingBackend, setCheckingBackend] = useState(false);

  const checkBackend = useCallback(async () => {
    setCheckingBackend(true);
    try {
      const res = await probeServerApi();
      const online = !!(res && res.reachable);
      setBackendStatus(online ? 'online' : 'offline');
      return online;
    } catch {
      setBackendStatus('offline');
      return false;
    } finally {
      setCheckingBackend(false);
    }
  }, []);

  useEffect(() => {
    checkBackend();
  }, [checkBackend]);

  // Automatic sync when connectivity is restored.
  useEffect(() => {
    if (!token) return undefined;
    const unsub = startNetworkMonitoring(
      () => token,
      (status, progress) => {
        if (status === 'syncing' && progress) {
          setSyncStatus('syncing');
          setSyncProgress({ done: progress.done, total: progress.total });
        } else if (status === 'synced') {
          setSyncStatus('synced');
          setLastSyncAt(Date.now());
          refreshPendingCount();
        } else if (status === 'waiting') {
          setSyncStatus('waiting');
        } else if (status === 'failed') {
          setSyncStatus('failed');
        } else if (status === 'checking') {
          setSyncStatus('checking');
        } else {
          setSyncStatus('idle');
        }
      }
    );
    // Try once on mount/token change.
    triggerSync().catch(() => {});
    return () => {
      if (typeof unsub === 'function') unsub();
      clearRetryTimer();
    };
  }, [token, checkBackend, refreshPendingCount, triggerSync]);

  // Restore a previously stored token on cold start. The token is published to
  // the app first (so screens can start loading), then the profile is fetched in
  // the background to fill in the inspector. A rejected token is discarded.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let stored = null;
      try {
        stored = await getToken();
      } catch (error) {
        if (!cancelled) {
          const details = error instanceof Error ? error.message : String(error);
          setAuthRestoreError(`The saved session could not be restored. Please sign in again. ${details}`);
        }
      }
      if (cancelled) return;

      if (stored) setToken(stored);
      setAuthReady(true);

      if (!stored) return;
      try {
        const me = await fetchProfileApi(stored);
        if (!cancelled && me) setInspector(me);
      } catch (e) {
        if (!cancelled && e instanceof ApiError && e.status === 401) {
          await clearToken();
          // The token is dead, so unsent answers must not survive into the next
          // account that signs in on this device.
          await clearPendingResponses().catch(() => {});
          setPendingCount(0);
          setToken(null);
          setInspector(null);
          setAuthRestoreError('');
          setShips([]);
          setSelectedShip(null);
          setMeta(emptyMeta());
          setAnswers({});
          setJob(null);
          setJobError('');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshPendingCount = useCallback(async () => {
    try {
      const count = await getPendingCount();
      setPendingCount(count);
      const list = await getPendingResponses();
      return list;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    refreshPendingCount();
  }, [refreshPendingCount]);

  // Sign out: tell the backend (best effort), then drop the local session.
  const signOut = useCallback(async () => {
    try {
      await logoutApi(token);
    } catch {
      // Never block sign-out on the network.
    }
    await clearToken();
    clearAssignmentCache();
    // Never leave one inspector's job, checklist, answers or unsent queue for
    // the next account that signs in on this device.
    await clearPendingResponses().catch(() => {});
    setPendingCount(0);
    setToken(null);
    setInspector(null);
    setShips([]);
    setSelectedShip(null);
    setMeta(emptyMeta());
    setAnswers({});
    setJob(null);
    setJobError('');
    setJobDocsByJobId({});
    setJobReqsByJobId({});
  }, [token]);

  // -------------------------------------------------------------------------
  // Checklist (backend driven)
  // -------------------------------------------------------------------------

  /**
   * Synchronize a fresh job snapshot (and optional checklist verification/lock
   * flags) into `job`, `selectedShip`, and `ships` so stale verification flags
   * cached when a vessel was first selected never linger after document
   * verification or job status updates.
   */
  const syncJobState = useCallback((nextJob, checklistFlags = null) => {
    if (!nextJob && !checklistFlags) return;
    const resolvedVerification =
      checklistFlags && typeof checklistFlags.verificationComplete === 'boolean'
        ? checklistFlags.verificationComplete
        : nextJob && typeof nextJob.documentVerificationPassed === 'boolean'
        ? nextJob.documentVerificationPassed
        : undefined;
    const resolvedCanInspect =
      checklistFlags && typeof checklistFlags.canInspect === 'boolean'
        ? checklistFlags.canInspect
        : nextJob && typeof nextJob.canInspect === 'boolean'
        ? nextJob.canInspect
        : undefined;
    const resolvedLockReason =
      checklistFlags && checklistFlags.lockReason !== undefined
        ? checklistFlags.lockReason
        : nextJob && nextJob.lockReason !== undefined
        ? nextJob.lockReason
        : undefined;

    if (nextJob) {
      setJob((prev) => ({
        ...(prev && String(prev.id) === String(nextJob.id) ? prev : null),
        ...nextJob,
        ...(typeof resolvedVerification === 'boolean'
          ? { documentVerificationPassed: resolvedVerification }
          : null),
        ...(typeof resolvedCanInspect === 'boolean' ? { canInspect: resolvedCanInspect } : null),
        ...(resolvedLockReason !== undefined ? { lockReason: resolvedLockReason } : null),
      }));
    } else if (typeof resolvedVerification === 'boolean' || typeof resolvedCanInspect === 'boolean') {
      setJob((prev) =>
        prev
          ? {
              ...prev,
              ...(typeof resolvedVerification === 'boolean'
                ? { documentVerificationPassed: resolvedVerification }
                : null),
              ...(typeof resolvedCanInspect === 'boolean' ? { canInspect: resolvedCanInspect } : null),
              ...(resolvedLockReason !== undefined ? { lockReason: resolvedLockReason } : null),
            }
          : prev
      );
    }

    const targetJobId =
      (nextJob && nextJob.id != null ? nextJob.id : null) ??
      (checklistFlags && checklistFlags.jobId != null ? checklistFlags.jobId : null);
    if (targetJobId == null) return;

    const patchShip = (ship) => {
      if (!ship || String(ship.jobId) !== String(targetJobId)) return ship;
      return {
        ...ship,
        ...(nextJob && nextJob.status ? { inspectionStatus: nextJob.status } : null),
        ...(nextJob && (nextJob.stage || nextJob.workflowStage)
          ? {
              workflowStage: nextJob.stage || nextJob.workflowStage,
              status: String(nextJob.stage || nextJob.workflowStage).replace(/_/g, ' '),
            }
          : null),
        ...(typeof resolvedVerification === 'boolean'
          ? { documentVerificationPassed: resolvedVerification }
          : null),
        ...(typeof resolvedCanInspect === 'boolean' ? { canInspect: resolvedCanInspect } : null),
        ...(resolvedLockReason !== undefined ? { lockReason: resolvedLockReason } : null),
      };
    };

    setSelectedShip((prev) => patchShip(prev));
    setShips((prev) => (Array.isArray(prev) ? prev.map(patchShip) : prev));
  }, []);

  /**
   * Synchronize a job's documents (and optional requirement rows) from the
   * backend, immediately propagating both the embedded `doc.inspectionJob`
   * snapshot and `evaluateDocumentVerification` result into `job`, `meta`,
   * `selectedShip`, and `ships`.
   *
   * Because `GET /api/v1/documents/list?jobId=...` completes in ~500ms and
   * includes `doc.inspectionJob` (`documentVerificationPassed`, `status`,
   * `workflowStage`), calling `syncJobDocuments` updates verification and
   * submission eligibility across all screens in <1 second without waiting for
   * the heavier `/mobile/inspector/jobs/{jobId}` call.
   */
  const syncJobDocuments = useCallback(
    async (jobId, vesselId, { includeRequirements = false } = {}) => {
      if (!token) return { docs: [], requirements: [] };
      const key = jobId != null ? String(jobId) : null;
      const shouldFetchReqs =
        key != null && (includeRequirements || !Array.isArray(jobReqsRef.current[key]));

      const [docs, fetchedReqs] = await Promise.all([
        key != null
          ? fetchDocumentsApi(token, { vesselId, jobId })
          : fetchDocumentsApi(token, vesselId != null ? { vesselId } : {}),
        shouldFetchReqs
          ? fetchDocumentRequirementsApi(token, jobId).catch(() => [])
          : Promise.resolve(key != null ? jobReqsRef.current[key] || [] : []),
      ]);

      const requirements = Array.isArray(fetchedReqs) ? fetchedReqs : [];

      if (key != null) {
        const prevDocs = jobDocsRef.current[key];
        if (!prevDocs || documentListSignature(prevDocs) !== documentListSignature(docs)) {
          setJobDocsByJobId((prev) => ({ ...prev, [key]: docs }));
        }
        if (shouldFetchReqs || !Array.isArray(jobReqsRef.current[key])) {
          setJobReqsByJobId((prev) => ({ ...prev, [key]: requirements }));
        }

        const embeddedJobDoc = docs.find(
          (d) => d && d.inspectionJob && String(d.inspectionJob.id) === key
        );
        const embeddedJob = embeddedJobDoc ? embeddedJobDoc.inspectionJob : null;
        const evalResult = evaluateDocumentVerification({
          docs,
          requirements,
          jobId,
          vesselId,
        });

        // Determine authoritative verification state from live documents + embedded job record.
        const hasRequirementsOrDocs = evalResult.requiredCount > 0 || docs.length > 0 || requirements.length > 0;
        const verifiedNow = hasRequirementsOrDocs
          ? evalResult.verificationPassed &&
            (embeddedJob && typeof embeddedJob.documentVerificationPassed === 'boolean'
              ? embeddedJob.documentVerificationPassed
              : true)
          : embeddedJob && typeof embeddedJob.documentVerificationPassed === 'boolean'
          ? embeddedJob.documentVerificationPassed
          : undefined;

        if (embeddedJob || typeof verifiedNow === 'boolean') {
          syncJobState(embeddedJob || (jobId != null ? { id: jobId } : null), {
            jobId,
            ...(typeof verifiedNow === 'boolean' ? { verificationComplete: verifiedNow } : null),
            ...(verifiedNow === true ? { lockReason: null } : null),
          });
        }

        if (typeof verifiedNow === 'boolean') {
          setMeta((m) => {
            if (m.jobId == null || String(m.jobId) !== key) return m;
            const lifecycleLocked = Boolean(inspectionEditLock(embeddedJob));
            const nextCanInspect =
              verifiedNow === true && !lifecycleLocked && m.isLocked !== true
                ? true
                : verifiedNow === false
                ? false
                : m.canInspect;
            const nextLockReason =
              verifiedNow === true &&
              m.lockReason &&
              String(m.lockReason).toLowerCase().includes('document')
                ? null
                : m.lockReason;
            if (
              m.verificationComplete === verifiedNow &&
              m.canInspect === nextCanInspect &&
              m.lockReason === nextLockReason
            ) {
              return m;
            }
            return {
              ...m,
              verificationComplete: verifiedNow,
              canInspect: nextCanInspect,
              lockReason: nextLockReason,
            };
          });
        }
      } else if (Array.isArray(docs) && docs.length) {
        // When opened from the global Document Verification tab (no single jobId param),
        // group by jobId and keep any open job in sync as well.
        const byJob = new Map();
        docs.forEach((d) => {
          if (d && d.jobId != null) {
            const jKey = String(d.jobId);
            if (!byJob.has(jKey)) byJob.set(jKey, []);
            byJob.get(jKey).push(d);
          }
        });
        byJob.forEach((jobDocsList, jKey) => {
          const prevDocs = jobDocsRef.current[jKey];
          if (!prevDocs || documentListSignature(prevDocs) !== documentListSignature(jobDocsList)) {
            setJobDocsByJobId((prev) => ({ ...prev, [jKey]: jobDocsList }));
          }
          const embDoc = jobDocsList.find((d) => d && d.inspectionJob);
          const embJob = embDoc ? embDoc.inspectionJob : null;
          const ev = evaluateDocumentVerification({
            docs: jobDocsList,
            requirements: jobReqsRef.current[jKey] || [],
            jobId: jKey,
          });
          const verifiedNow =
            ev.requiredCount > 0
              ? ev.verificationPassed &&
                (embJob && typeof embJob.documentVerificationPassed === 'boolean'
                  ? embJob.documentVerificationPassed
                  : true)
              : embJob && typeof embJob.documentVerificationPassed === 'boolean'
              ? embJob.documentVerificationPassed
              : undefined;
          if (embJob || typeof verifiedNow === 'boolean') {
            syncJobState(embJob || { id: jKey }, {
              jobId: jKey,
              ...(typeof verifiedNow === 'boolean' ? { verificationComplete: verifiedNow } : null),
            });
          }
        });
      }

      return { docs, requirements };
    },
    [token, syncJobState]
  );

  /**
   * Load the checklist the backend assigned to a job. The answers that were
   * already saved for that job come back with it.
   *
   * The job is only read when the backend's inspector-scoped dashboard lists
   * it for this account - the checklist endpoint itself is not assignment
   * scoped, so the gate has to come first.
   */
  const loadChecklist = useCallback(
    async (jobId, vesselId) => {
      if (!token) return null;
      // Clear the previous job's checklist so an old Part never appears under a
      // new job (or while the new one is still loading).
      setMeta((m) => ({
        ...m,
        assignmentId: null,
        templateId: null,
        templateName: '',
        sections: [],
        items: [],
        loading: true,
        error: '',
        jobId,
      }));
      setAnswers({});
      try {
        // The inspector-scoped dashboard, not the generic job list, decides
        // whether this job belongs to the signed-in inspector. This guards
        // retries, stale navigation parameters and jobs left over from another
        // account.
        const access = await verifyInspectionAssignmentApi(token, jobId, inspector, { vesselId });
        if (!inspector && access.inspector) setInspector(access.inspector);
        if (!access.assigned) {
          setMeta((m) => ({
            ...m,
            loading: false,
            error: 'This inspection is not assigned to you. Ask the reviewer or admin to assign it before opening the checklist.',
          }));
          return null;
        }

        const checklist = await fetchInspectorChecklistApi(token, jobId);
        const pending = await getPendingResponses().catch(() => []);
        syncJobState(checklist.job || null, {
          jobId,
          verificationComplete: checklist.verificationComplete,
          canInspect: checklist.canInspect,
          lockReason: checklist.lockReason,
        });
        setMeta({
          assignmentId: checklist.assignmentId,
          templateId: checklist.templateId,
          templateName: checklist.templateName,
          parts: checklist.parts || [],
          sections: checklist.sections,
          items: checklist.items,
          jobId,
          loading: false,
          error: '',
          canInspect: checklist.canInspect,
          isLocked: checklist.isLocked,
          lockReason: checklist.lockReason,
          verificationComplete: checklist.verificationComplete,
          assignmentStatus: checklist.assignmentStatus,
          assignments: checklist.assignments || [],
        });
        setAnswers(mergePendingAnswers(answersFrom(checklist), checklist, pending));
        return checklist;
      } catch (e) {
        setMeta((m) => ({ ...m, loading: false, error: e.message || 'Could not load the checklist.' }));
        return null;
      }
    },
    [token, inspector, syncJobState]
  );

  /**
   * Re-read the checklist of the open job without clearing the screen. Used
   * when the screen comes back into focus and after a successful save, so the
   * answers shown are the ones the server holds.
   */
  const refreshChecklist = useCallback(
    async (jobId) => {
      if (!token) return null;
      const target = jobId || meta.jobId;
      if (!target) return null;
      if (meta.jobId == null || String(meta.jobId) !== String(target)) {
        return loadChecklist(target, selectedShip ? selectedShip.id : undefined);
      }
      try {
        const access = await verifyInspectionAssignmentApi(token, target, inspector, {
          vesselId: selectedShip ? selectedShip.id : undefined,
        });
        if (!access.assigned) return null;
        const checklist = await fetchInspectorChecklistApi(token, target);
        syncJobState(checklist.job || null, {
          jobId: target,
          verificationComplete: checklist.verificationComplete,
          canInspect: checklist.canInspect,
          lockReason: checklist.lockReason,
        });
        setMeta((m) =>
          m.jobId != null && String(m.jobId) === String(target)
            ? {
                ...m,
                assignmentId: checklist.assignmentId,
                templateId: checklist.templateId,
                templateName: checklist.templateName,
                parts: checklist.parts || [],
                sections: checklist.sections,
                items: checklist.items,
                error: '',
                canInspect: checklist.canInspect,
                isLocked: checklist.isLocked,
                lockReason: checklist.lockReason,
                verificationComplete: checklist.verificationComplete,
                assignmentStatus: checklist.assignmentStatus,
                assignments: checklist.assignments || [],
              }
            : m
        );
        setAnswers((prev) => mergeServerAnswers(answersFrom(checklist), prev));
        return checklist;
      } catch {
        // A failed refresh must not destroy what is on screen.
        return null;
      }
    },
    [token, meta.jobId, inspector, selectedShip, loadChecklist, syncJobState]
  );

  /** Re-read the checklist shortly after a successful save. */
  const scheduleChecklistRefresh = useCallback(
    (jobId) => {
      if (!jobId) return;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        refreshChecklist(jobId).catch(() => {});
      }, 800);
    },
    [refreshChecklist]
  );

  /**
   * The full job record of an assigned inspection: workflow stage, status,
   * reviewer, review actions and approvals. Only ever loaded for a job the
   * backend lists for this inspector.
   */
  const loadJobDetails = useCallback(
    async (jobId, vesselId) => {
      if (!token) return null;
      if (!jobId) {
        setJob(null);
        setJobError('');
        return null;
      }
      setJobLoading(true);
      setJobError('');
      try {
        const result = await fetchAssignedInspectionJobApi(token, jobId, inspector, { vesselId });
        if (!inspector && result.inspector) setInspector(result.inspector);
        syncJobState(result.job);
        if (result.job) {
          setMeta((m) =>
            m.jobId != null && String(m.jobId) === String(jobId)
              ? {
                  ...m,
                  ...(typeof result.job.documentVerificationPassed === 'boolean'
                    ? { verificationComplete: result.job.documentVerificationPassed }
                    : null),
                  ...(typeof result.job.canInspect === 'boolean'
                    ? { canInspect: result.job.canInspect }
                    : null),
                  ...(result.job.lockReason !== undefined
                    ? { lockReason: result.job.lockReason }
                    : null),
                }
              : m
          );
        }
        setJobError('');
        return result.job;
      } catch (e) {
        setJob(null);
        setJobError(
          e && e.status === 403
            ? 'This inspection is not assigned to your account.'
            : e.message || 'The inspection could not be loaded.'
        );
        return null;
      } finally {
        setJobLoading(false);
      }
    },
    [token, inspector, syncJobState]
  );

  /** Manually or automatically retry syncing the offline queue. */
  const triggerSync = useCallback(async () => {
    if (!token) return 0;
    let total = 0;
    try { total = await getPendingCount(); } catch { total = 0; }
    setSyncStatus('syncing');
    setSyncProgress({ done: 0, total });
    try {
      const sent = await syncPendingResponses(token, {
        onProgress: (p) => setSyncProgress({ done: p.done, total: p.total }),
      });
      await refreshPendingCount();
      setLastSyncAt(Date.now());
      setSyncStatus('synced');
      return sent;
    } catch {
      setSyncStatus('failed');
      return 0;
    }
  }, [token, refreshPendingCount]);

  /** Push one answer to the backend. Falls back to the local queue on failure. */
  const persistAnswer = useCallback(
    async (itemId, patch) => {
      if (!token) return false;

      // The backend lock and the job lifecycle independently prevent edits.
      if (checklistIsReadOnly(job || selectedShip, meta)) {
        return false;
      }

      const current = (answersRef.current && answersRef.current[itemId]) || answers[itemId] || {};
      // The item remembers which assignment (Part A / Part B) it belongs to.
      const assignmentId = current.assignmentId || meta.assignmentId;
      if (!assignmentId) {
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: { ...prev[itemId], ...patch, synced: false, error: 'No assignment loaded for this job.' },
          };
          answersRef.current = next;
          return next;
        });
        return false;
      }

      const grade = normalizeGrade(patch.status != null ? patch.status : current.status);
      const remark = patch.remark != null ? patch.remark : current.remark || '';
      const measurementReading =
        patch.measurementReading != null ? patch.measurementReading : current.measurementReading || '';
      // Evidence is kept as the whole server object (storageFilename,
      // originalFilename, mimetype, size, url), never flattened to a URL: the
      // submit endpoint reads those fields when it builds the Punch List.
      let evidence =
        patch.photoEvidence != null
          ? parsePhotoEvidence(patch.photoEvidence)
          : Array.isArray(current.photoEvidence)
          ? current.photoEvidence
          : [];
      let photo = evidence.length
        ? mediaUrlOf(evidence[0])
        : patch.photo != null
        ? mediaUrlOf(patch.photo)
        : current.photo || null;
      const pendingPhotoUri = evidence.length
        ? null
        : patch.pendingPhotoUri !== undefined
        ? patch.pendingPhotoUri
        : current.pendingPhotoUri || null;

      // The DTO makes `grade` mandatory, so a remark or a photo cannot be
      // stored on its own. Rather than inventing a grade (which would tell the
      // server the item is "NA" without the inspector ever saying so), the
      // answer stays on the device and is sent the moment a grade is picked.
      if (!grade) {
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: {
              ...prev[itemId],
              ...patch,
              saving: false,
              synced: false,
              error: 'Pick a grade (GREEN, AMBER, RED or NA) first - this is kept on the device until then.',
            },
          };
          answersRef.current = next;
          return next;
        });
        return false;
      }

      let response = {
        assignmentId,
        checklistItemId: itemId,
        grade,
        observationNotes: remark,
        measurementReading,
        evidencePhotosJson: evidence.length ? stringifyPhotos(evidence) : undefined,
        pendingPhotoUri,
        jobId: meta.jobId,
      };

      setAnswers((prev) => {
        const next = { ...prev, [itemId]: { ...prev[itemId], ...patch, saving: true, error: null } };
        answersRef.current = next;
        return next;
      });

      try {
        if (!evidence.length && pendingPhotoUri) {
          evidence = [await uploadInspectionPhotoApi(token, { uri: pendingPhotoUri })];
          photo = mediaUrlOf(evidence[0]);
          response = { ...response, evidencePhotosJson: stringifyPhotos(evidence), pendingPhotoUri: null };
        }
        await saveInspectionResponseApi(token, response);
        if (evidence.length) {
          if (meta.jobId == null) {
            throw new ApiError('The saved photo could not be verified because this inspection has no job id.', 0, 'NO_JOB');
          }
          const checklist = await fetchInspectorChecklistApi(token, meta.jobId);
          const savedEvidence = parsePhotoEvidence(
            checklist.responses && checklist.responses[String(itemId)] &&
              checklist.responses[String(itemId)].photoEvidence
          );
          if (!savedEvidence.some((savedPhoto) => evidenceMatches(evidence[0], savedPhoto))) {
            throw new ApiError(
              'The server accepted the answer but did not confirm that the photo is linked to this checklist item.',
              0,
              'EVIDENCE_NOT_LINKED'
            );
          }
        }
        await removePendingResponse(response);
        await refreshPendingCount();
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: {
              ...prev[itemId],
              saving: false,
              synced: true,
              error: null,
              ...(evidence.length ? { photo, photoEvidence: evidence } : null),
              pendingPhotoUri: null,
            },
          };
          answersRef.current = next;
          return next;
        });
        // The server confirmed the answer - read the checklist back so the
        // screen shows what the backend holds.
        scheduleChecklistRefresh(meta.jobId);
        return true;
      } catch (e) {
        // The answer is kept on the device and retried when the server is back.
        await queuePendingResponse(response);
        await refreshPendingCount();
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: {
              ...prev[itemId],
              saving: false,
              synced: false,
              error: e.message || 'Could not save this answer to the server.',
            },
          };
          answersRef.current = next;
          return next;
        });
        return false;
      }
    },
    [token, meta.assignmentId, meta.jobId, meta.isLocked, meta.canInspect, meta.lockReason, answers, job, selectedShip, refreshPendingCount, scheduleChecklistRefresh]
  );

  /** Set the grade of one checklist item and save it. */
  const setGrade = useCallback(
    (itemId, grade) => {
      if (checklistIsReadOnly(job || selectedShip, meta)) return false;
      setAnswers((prev) => {
        const next = { ...prev, [itemId]: { ...prev[itemId], status: grade } };
        answersRef.current = next;
        return next;
      });
      return persistAnswer(itemId, { status: grade });
    },
    [job, selectedShip, meta, persistAnswer]
  );

  /** Save the remark of one checklist item. */
  const setRemark = useCallback(
    (itemId, remark, measurementReading) => {
      if (checklistIsReadOnly(job || selectedShip, meta)) return false;
      const patch = {
        remark,
        ...(measurementReading != null ? { measurementReading } : null),
      };
      setAnswers((prev) => {
        const next = { ...prev, [itemId]: { ...prev[itemId], ...patch } };
        answersRef.current = next;
        return next;
      });
      return persistAnswer(itemId, patch);
    },
    [job, selectedShip, meta, persistAnswer]
  );

  /** Upload a photo and attach it to a checklist item. */
  const attachPhoto = useCallback(
    async (itemId, asset) => {
      if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
      if (checklistIsReadOnly(job || selectedShip, meta)) {
        throw new ApiError(
          meta.lockReason ||
            inspectionEditLock(job || selectedShip) ||
            'This checklist is locked by the server and no longer accepts evidence.',
          409,
          'CHECKLIST_LOCKED'
        );
      }
      const assetObj = typeof asset === 'string' ? { uri: asset } : asset || {};
      const uri = assetObj.uri;
      if (!uri) throw new ApiError('The selected photo has no usable URI.', 0, 'BAD_PHOTO_URI');
      const item = (meta.items || []).find((i) => i.id === itemId);
      const assignmentId = item?.assignmentId || meta.assignmentId;
      if (!assignmentId) {
        const err = new ApiError('No assignment loaded for this job.', 0, 'NO_ASSIGNMENT');
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: { ...prev[itemId], saving: false, synced: false, error: err.message },
          };
          answersRef.current = next;
          return next;
        });
        throw err;
      }
      setAnswers((prev) => {
        const next = {
          ...prev,
          [itemId]: { ...prev[itemId], saving: true, synced: false, error: null },
        };
        answersRef.current = next;
        return next;
      });
      try {
        const current = (answersRef.current && answersRef.current[itemId]) || answers[itemId] || {};
        // Prevent duplicate uploads when retrying the same asset after a link failure.
        const existingEvidence =
          (current.uploadedAssetUri === uri || current.pendingPhotoUri === uri) &&
          Array.isArray(current.photoEvidence) &&
          current.photoEvidence.length
            ? current.photoEvidence
            : [];
        let evidence;
        try {
          evidence = existingEvidence.length
            ? existingEvidence[0]
            : await uploadInspectionPhotoApi(token, {
                uri,
                fileName: assetObj.fileName || assetObj.name,
                mimeType: assetObj.mimeType || assetObj.type,
              });
        } catch (uploadErr) {
          const code = uploadErr && uploadErr.code;
          const msg = String((uploadErr && uploadErr.message) || uploadErr).toLowerCase();
          const networkFailure =
            code === 'PHOTO_UPLOAD_NETWORK' ||
            code === 'NETWORK' ||
            code === 'TIMEOUT' ||
            (!code &&
              (msg.includes('network request failed') ||
                msg.includes('cannot reach the ship server') ||
                msg.includes('timed out') ||
                msg.includes('unreachable')));
          if (networkFailure) {
            // Keep the photo in persistent app storage and queue it for upload
            // when connectivity returns.
            const dir = `${FileSystem.documentDirectory}ship_evidence/`;
            await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
            const name =
              (assetObj && (assetObj.fileName || assetObj.name)) ||
              (uri.split('/').pop() || 'photo.jpg');
            const dest = `${dir}${Date.now()}_${name}`;
            await FileSystem.copyAsync({ from: uri, to: dest });
            setAnswers((prev) => {
              const next = {
                ...prev,
                [itemId]: {
                  ...prev[itemId],
                  photo: dest,
                  photoEvidence: [],
                  pendingPhotoUri: dest,
                  saving: false,
                  synced: false,
                  error: null,
                },
              };
              answersRef.current = next;
              return next;
            });
            await queuePendingResponse({
              assignmentId,
              checklistItemId: itemId,
              grade: normalizeGrade(current.status),
              observationNotes: current.remark || '',
              measurementReading: current.measurementReading || '',
              pendingPhotoUri: dest,
              jobId: meta.jobId,
            });
            await refreshPendingCount();
            return 'pending';
          }
          throw uploadErr;
        }
        if (!evidence) {
          throw new ApiError('The server did not return the uploaded photo.', 0, 'NO_EVIDENCE');
        }
        const displayUrl = mediaUrlOf(evidence) || uri;
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: {
              ...prev[itemId],
              photo: displayUrl,
              photoEvidence: [evidence],
              uploadedAssetUri: uri,
              pendingPhotoUri: null,
              saving: false,
              synced: false,
            },
          };
          answersRef.current = next;
          return next;
        });

        // The backend makes `grade` mandatory on save-response, so a photo
        // cannot be linked to an item that has not been graded yet. The file
        // itself is already on the server; it is attached to the item as soon as
        // a grade is chosen (persistAnswer reads the stored photoEvidence).
        const latestItem = (answersRef.current && answersRef.current[itemId]) || current;
        const currentGrade = normalizeGrade(latestItem && latestItem.status);
        if (!currentGrade) {
          await queuePendingResponse({
            assignmentId,
            checklistItemId: itemId,
            grade: null,
            evidencePhotosJson: stringifyPhotos([evidence]),
            jobId: meta.jobId,
          });
          await refreshPendingCount();
          // The file is already on the server; it will be attached to the item
          // as soon as a grade is chosen (persistAnswer reads photoEvidence).
          setAnswers((prev) => {
            const next = {
              ...prev,
              [itemId]: {
                ...prev[itemId],
                saving: false,
                synced: false,
                pendingPhotoUri: null,
                error: null,
              },
            };
            answersRef.current = next;
            return next;
          });
          return 'unlinked';
        }

        const ok = await persistAnswer(itemId, {
          photo: displayUrl,
          photoEvidence: [evidence],
          uploadedAssetUri: uri,
          pendingPhotoUri: null,
        });
        if (!ok) {
          const latestAfterPersist = (answersRef.current && answersRef.current[itemId]) || {};
          const err = new ApiError(
            latestAfterPersist.error || 'The photo could not be linked to this item.',
            0,
            'LINK_FAILED'
          );
          throw err;
        }
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: { ...prev[itemId], pendingPhotoUri: null, synced: true, error: null },
          };
          answersRef.current = next;
          return next;
        });
        return true;
      } catch (e) {
        setAnswers((prev) => {
          const next = {
            ...prev,
            [itemId]: {
              ...prev[itemId],
              saving: false,
              synced: false,
              error: e && e.message ? e.message : 'The photo could not be uploaded.',
            },
          };
          answersRef.current = next;
          return next;
        });
        throw e;
      }
    },
    [token, meta.items, meta.assignmentId, meta.isLocked, meta.canInspect, meta.lockReason, answers, job, selectedShip, persistAnswer]
  );

  /** Push every answer that the server has not confirmed yet. */
  const flushPending = useCallback(async () => {
    if (!token) return 0;
    if (checklistIsReadOnly(job || selectedShip, meta)) return 0;
    const list = await getPendingResponses();
    if (!list.length) {
      setPendingCount(0);
      return 0;
    }
    try {
      await batchSaveInspectionResponsesApi(token, list);
      await clearPendingResponses();
      await refreshPendingCount();
      setAnswers((prev) => {
        const next = { ...prev };
        list.forEach((r) => {
          if (next[r.checklistItemId]) {
            next[r.checklistItemId] = { ...next[r.checklistItemId], synced: true, error: null, saving: false };
          }
        });
        return next;
      });
      scheduleChecklistRefresh(meta.jobId);
      return list.length;
    } catch {
      await refreshPendingCount();
      return 0;
    }
  }, [token, refreshPendingCount, meta.jobId, meta.isLocked, meta.canInspect, job, selectedShip, scheduleChecklistRefresh]);

  /** Save every answer of one checklist part (Part A / Part B) to the backend.
   *
   *  The backend has no dedicated "submit Part-A" operation: Part A and Part B
   *  are separate checklist assignments on the same job, and each answer is
   *  recorded with POST /mobile/inspector/save-response (or the batch variant).
   *  This helper (re)saves all of the part's answers in one batched request so
   *  the caller can wait for the backend's confirmation before moving on. It
   *  throws an Error (with a human message) when validation or the request
   *  fails, so the screen can stay where it is and show the real error.
   */
  const savePartResponses = useCallback(
    async (partCode) => {
      if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
      const targetPart = String(partCode || '')
        .trim()
        .toUpperCase()
        .replace(/^PART\s*/, '');
      const partItems = (meta.items || []).filter(
        (i) => String(i.part || '').trim().toUpperCase() === targetPart
      );
      if (!partItems.length) {
        throw new ApiError('This checklist has no items for that part.', 0, 'NO_PART_ITEMS');
      }

      const target = meta.jobId || (selectedShip && selectedShip.jobId);
      if (!target) throw new ApiError('This inspection has no job id.', 0, 'NO_JOB');

      if (checklistIsReadOnly(job || selectedShip, meta)) {
        throw new ApiError(
          meta.lockReason ||
            inspectionEditLock(job || selectedShip) ||
            'This checklist is locked by the server and cannot be saved.',
          409,
          'CHECKLIST_LOCKED'
        );
      }
      // Backend rule: every mandatory item of the part needs an answer.
      const missing = partItems.filter(
        (i) => i.mandatory !== false && !normalizeGrade((answers[i.id] && answers[i.id].status))
      );
      if (missing.length) {
        throw new ApiError(
          `${missing.length} required question${missing.length === 1 ? '' : 's'} in this part still ${
            missing.length === 1 ? 'has' : 'have'
          } no answer.`,
          400,
          'MISSING_REQUIRED_ANSWERS'
        );
      }

      const unansweredWithData = partItems.filter((i) => {
        const answer = answers[i.id] || {};
        if (normalizeGrade(answer.status)) return false;
        return Boolean(
          (answer.remark || '').trim() ||
            (answer.measurementReading || '').trim() ||
            answer.photo ||
            (Array.isArray(answer.photoEvidence) && answer.photoEvidence.length)
        );
      });
      if (unansweredWithData.length) {
        throw new ApiError(
          `${unansweredWithData.length} unanswered question${unansweredWithData.length === 1 ? ' has' : 's have'} saved details but no grade. Select a grade before continuing.`,
          400,
          'ANSWER_GRADE_REQUIRED'
        );
      }

      // Answers captured while offline must reach the server first.
      await flushPending();
      const stillPending = await getPendingResponses().catch(() => []);
      if (stillPending.length) {
        throw new ApiError(
          `${stillPending.length} answer${stillPending.length === 1 ? '' : 's'} could not be saved to the server. ` +
            'Reconnect and try again before continuing.',
          0,
          'PENDING_UNSENT'
        );
      }

      const responses = partItems
        .map((i) => {
          const a = answers[i.id] || {};
          const grade = normalizeGrade(a.status);
          if (!grade) return null; // unanswered optional item
          const assignmentId = a.assignmentId || i.assignmentId || meta.assignmentId;
          if (!assignmentId) {
            throw new ApiError(
              `The server assignment for "${i.name}" is missing. Reload this inspection and try again.`,
              0,
              'NO_ASSIGNMENT'
            );
          }
          const evidence = Array.isArray(a.photoEvidence) ? a.photoEvidence : [];
          return {
            assignmentId,
            checklistItemId: i.id,
            grade,
            observationNotes: a.remark == null ? '' : a.remark,
            measurementReading: a.measurementReading == null ? '' : a.measurementReading,
            evidencePhotosJson: evidence.length ? stringifyPhotos(evidence) : undefined,
          };
        })
        .filter(Boolean);

      if (!responses.length) {
        throw new ApiError(
          'There are no answered questions to save for this part. Answer at least one question before continuing.',
          400,
          'NO_PART_RESPONSES'
        );
      }
      await batchSaveInspectionResponsesApi(token, responses);
      const savedItemIds = new Set(responses.map((response) => String(response.checklistItemId)));

      setAnswers((prev) => {
        const next = { ...prev };
        partItems.forEach((i) => {
          if (next[i.id] && savedItemIds.has(String(i.id))) {
            next[i.id] = { ...next[i.id], saving: false, synced: true, error: null };
          }
        });
        return next;
      });
      scheduleChecklistRefresh(meta.jobId);
      return true;
    },
    [
      token,
      meta.items,
      meta.jobId,
      meta.isLocked,
      meta.canInspect,
      meta.lockReason,
      meta.assignmentId,
      answers,
      job,
      selectedShip,
      flushPending,
      scheduleChecklistRefresh,
    ]
  );

  /** Submit the finished inspection to the backend. */
  const submitInspection = useCallback(
    async (jobId, vesselId) => {
      if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');
      const target = jobId || meta.jobId || (selectedShip && selectedShip.jobId);
      const targetVesselId = vesselId || (selectedShip && selectedShip.id);
      if (!target) throw new ApiError('This inspection has no job id.', 0, 'NO_JOB');

      const access = await verifyInspectionAssignmentApi(token, target, inspector, {
        vesselId: targetVesselId,
      });
      if (!inspector && access.inspector) setInspector(access.inspector);
      if (!access.assigned) {
        throw new ApiError(
          'This inspection is not assigned to you, so it cannot be submitted.',
          403,
          'NOT_ASSIGNED'
        );
      }

      const lifecycleLock = inspectionEditLock(job || selectedShip);
      if (lifecycleLock || checklistIsReadOnly(job || selectedShip, meta)) {
        throw new ApiError(
          lifecycleLock || meta.lockReason || 'This checklist is locked and cannot be submitted.',
          409,
          'CHECKLIST_LOCKED'
        );
      }

      // The app validates the same gates the backend enforces, so a doomed
      // submission is stopped before any request is made.
      if (meta.jobId != null && String(meta.jobId) === String(target)) {
        if (meta.isLocked === true) {
          throw new ApiError(
            meta.lockReason || 'This checklist is locked by the server and cannot be submitted.',
            409,
            'CHECKLIST_LOCKED'
          );
        }
        if (meta.canInspect === false) {
          throw new ApiError(
            meta.lockReason || 'The server has not allowed this inspection to be executed.',
            409,
            'CANNOT_INSPECT'
          );
        }
        if (meta.verificationComplete === false) {
          throw new ApiError(
            'Certificate and document verification is still pending for this job.',
            409,
            'VERIFICATION_PENDING'
          );
        }
      }

      // Answers captured while offline must reach the server first; submitting
      // without them would send an incomplete inspection.
      await flushPending();
      const stillPending = await getPendingResponses().catch(() => []);
      if (stillPending.length) {
        throw new ApiError(
          `${stillPending.length} answer${stillPending.length === 1 ? '' : 's'} could not be saved to the server. ` +
            'Reconnect and try again before submitting.',
          0,
          'PENDING_UNSENT'
        );
      }

      const res = await submitInspectionApi(token, target);
      await clearPendingResponses();
      await refreshPendingCount();
      // Read the job and the checklist back so the reviewer status shown after
      // the submission is the one the server holds.
      await loadJobDetails(target, targetVesselId).catch(() => {});
      await refreshChecklist(target).catch(() => {});
      return res;
    },
    [
      token,
      meta.jobId,
      meta.isLocked,
      meta.canInspect,
      meta.verificationComplete,
      meta.lockReason,
      selectedShip,
      job,
      inspector,
      flushPending,
      refreshPendingCount,
      loadJobDetails,
      refreshChecklist,
    ]
  );

  const resetInspection = useCallback(() => {
    setMeta(emptyMeta());
    setAnswers({});
    setJob(null);
    setJobError('');
  }, []);

  const value = useMemo(
    () => ({
      token, setToken,
      inspector, setInspector,
      ships, setShips,
      selectedShip, setSelectedShip,
      // Checklist
      checklist: answers,
      checklistMeta: meta,
      parts: meta.parts || [],
      items: meta.items || [],
      sections: meta.sections || [],
      assignmentId: meta.assignmentId,
      loadChecklist,
      refreshChecklist,
      setGrade,
      setRemark,
      attachPhoto,
      persistAnswer,
      flushPending,
      savePartResponses,
      submitInspection,
      pendingCount,
      syncStatus,
      syncProgress,
      lastSyncAt,
      triggerSync,
      // Job record (reviewer status, review actions, approvals) & shared document sync
      job,
      jobLoading,
      jobError,
      loadJobDetails,
      syncJobState,
      jobDocsByJobId,
      jobReqsByJobId,
      syncJobDocuments,
      authReady,
      authRestoreError,
      setAuthRestoreError,
      signOut,
      resetInspection,
      // Backend connectivity
      backendStatus, checkingBackend, checkBackend,
    }),
    [
      token, inspector, ships, selectedShip, answers, meta, authReady, authRestoreError, signOut,
      loadChecklist, refreshChecklist, setGrade, setRemark, attachPhoto, persistAnswer, flushPending, savePartResponses, submitInspection, pendingCount, triggerSync,
      syncStatus, syncProgress, lastSyncAt,
      job, jobLoading, jobError, loadJobDetails, syncJobState, jobDocsByJobId, jobReqsByJobId, syncJobDocuments,
      resetInspection, backendStatus, checkingBackend, checkBackend,
    ]
  );

  return <InspectionContext.Provider value={value}>{children}</InspectionContext.Provider>;
}

export function useInspection() {
  const ctx = useContext(InspectionContext);
  if (!ctx) throw new Error('useInspection must be used inside InspectionProvider');
  return ctx;
}
