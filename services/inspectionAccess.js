// Assignment-based access to inspection jobs.
//
// WHY THE DASHBOARD IS THE AUTHORITY
//
// The backend exposes several "job list" concepts and only one of them is
// scoped to the signed-in inspector:
//
//   GET /api/v1/jobs
//       The generic inspection-job listing. NOT scoped to the caller - never
//       used by this app.
//
//   GET /api/v1/assignments?assignedUserId=<me>&status=active
//       The website's admin-facing assignment listing. The live backend
//       answers 403 for the inspector role, so it cannot be the mobile
//       authority (verified against the running server).
//
//   GET /api/v1/mobile/inspector/dashboard
//       The backend's inspector-scoped dashboard. It returns exactly the jobs
//       the signed-in inspector is assigned to. This is the authority used
//       here.
//
// The remaining job endpoints (job detail, checklist, documents) are NOT
// assignment-scoped by the backend - an inspector that is not assigned to a
// job can still read them directly. The app therefore never calls them before
// this module has confirmed the job id against the inspector's dashboard.
//
// A job is returned only when the dashboard names that exact job. Everything
// else is dropped: jobs of another inspector, reviewer assignments, revoked
// assignments and jobs whose assignment belongs to a different vessel. When
// the dashboard cannot be read the app fails closed - it never guesses.

import { fetchProfileApi, toInspector, ApiError } from './api';
import { fetchInspectorDashboardApi, fetchInspectorJobApi } from './mobileApi';
import { scopeInspectorJobs, isInspectorAccount } from './checklistModel';

// Short-lived assignment cache (20s TTL) so concurrent or rapid refreshes of
// checklist + job details do not block on duplicate /mobile/inspector/dashboard
// round-trips before fetching the job or checklist itself.
const ASSIGNMENT_CACHE_TTL_MS = 20000;
let cachedAssignmentEntry = null;

export function clearAssignmentCache() {
  cachedAssignmentEntry = null;
}

/** Resolve the signed-in inspector, asking the profile endpoint when needed. */
async function resolveInspector(token, inspector) {
  if (inspector && inspector.id != null && inspector.id !== '') return inspector;
  if (
    cachedAssignmentEntry &&
    cachedAssignmentEntry.token === token &&
    cachedAssignmentEntry.inspector &&
    cachedAssignmentEntry.inspector.id != null
  ) {
    return cachedAssignmentEntry.inspector;
  }
  if (!token) throw new ApiError('You are not signed in.', 0, 'NO_TOKEN');

  const user = await fetchProfileApi(token);
  const me = toInspector(user);
  if (!me || me.id == null || me.id === '') {
    throw new ApiError(
      'The server did not identify your inspector account. Sign in again and retry.',
      0,
      'NO_INSPECTOR_ID'
    );
  }
  return me;
}

/**
 * The mobile checklist belongs to inspector accounts only. Any other role
 * (admin, reviewer, ...) is rejected instead of being shown every job.
 */
function requireInspector(me) {
  if (!isInspectorAccount(me)) {
    throw new ApiError(
      'This checklist workspace is only available to accounts with the inspector role.',
      403,
      'NOT_INSPECTOR'
    );
  }
  return me;
}

/**
 * The jobs the backend says belong to the signed-in inspector.
 * Throws when the dashboard cannot be read - the app must never fall back to
 * an unscoped job list.
 */
async function loadScopedJobs(token, inspector, { vesselId, preferCache = false } = {}) {
  const me = requireInspector(await resolveInspector(token, inspector));
  const now = Date.now();
  let dashboard = null;
  if (
    preferCache &&
    cachedAssignmentEntry &&
    cachedAssignmentEntry.token === token &&
    String(cachedAssignmentEntry.inspectorId) === String(me.id) &&
    now - cachedAssignmentEntry.timestamp < ASSIGNMENT_CACHE_TTL_MS
  ) {
    dashboard = cachedAssignmentEntry.dashboard;
  } else {
    dashboard = await fetchInspectorDashboardApi(token);
    cachedAssignmentEntry = {
      token,
      inspectorId: me.id,
      inspector: me,
      dashboard,
      timestamp: Date.now(),
    };
  }
  const jobs = scopeInspectorJobs(dashboard, me, { vesselId });
  return { inspector: me, jobs };
}

/**
 * Jobs the signed-in inspector is really assigned to.
 *
 * Returns { jobs, inspector }. `jobs` is empty when the backend reports no
 * assignment for this inspector - that is the only "no work" signal, the
 * generic job list is never consulted.
 */
export async function fetchAssignedInspectionsApi(token, { inspector } = {}) {
  const { inspector: me, jobs } = await loadScopedJobs(token, inspector, { preferCache: false });
  return { jobs, inspector: me };
}

/**
 * Is this exact job assigned to the signed-in inspector?
 *
 * Called before the job detail, the checklist and the submission are loaded,
 * so a stale screen, an old navigation parameter or a job opened from another
 * account can never reach those endpoints.
 *
 * Returns { assigned, job, inspector }. `job` is the dashboard row (the
 * server-side proof of the assignment), never a value guessed from a list.
 */
export async function verifyInspectionAssignmentApi(token, jobId, inspector, { vesselId } = {}) {
  if (jobId == null || jobId === '') {
    return { assigned: false, job: null, inspector: null };
  }
  let { inspector: me, jobs } = await loadScopedJobs(token, inspector, {
    vesselId,
    preferCache: true,
  });
  let job = jobs.find((j) => String(j.id) === String(jobId)) || null;
  if (!job) {
    // If not found in the short-lived cache (e.g. just assigned), re-read live dashboard.
    const fresh = await loadScopedJobs(token, me, { vesselId, preferCache: false });
    me = fresh.inspector;
    job = fresh.jobs.find((j) => String(j.id) === String(jobId)) || null;
  }
  return { assigned: !!job, job, inspector: me };
}

/**
 * The full job record of an assigned inspection.
 *
 * The dashboard decides whether the job may be opened; only then is the
 * job-detail endpoint read. The vessel is checked again against the job so a
 * job of a different vessel can never be opened with this inspection's id.
 */
export async function fetchAssignedInspectionJobApi(token, jobId, inspector, { vesselId } = {}) {
  const access = await verifyInspectionAssignmentApi(token, jobId, inspector, { vesselId });
  if (!access.assigned) {
    throw new ApiError(
      'This inspection is not assigned to your account.',
      403,
      'NOT_ASSIGNED'
    );
  }

  const job = await fetchInspectorJobApi(token, jobId);
  if (!job) {
    throw new ApiError('The inspection could not be loaded.', 0, 'NO_JOB');
  }
  if (vesselId != null && job.vesselId != null && String(job.vesselId) !== String(vesselId)) {
    throw new ApiError(
      'This inspection belongs to a different vessel.',
      403,
      'VESSEL_MISMATCH'
    );
  }
  return { job, inspector: access.inspector, assignmentJob: access.job };
}
