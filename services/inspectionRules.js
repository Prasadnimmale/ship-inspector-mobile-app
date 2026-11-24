// Document-readiness rules for starting an inspection.
//
// These are pure calculations over the documents the BACKEND returned; they hold
// no sample data of their own.
//
// The backend's mobile/inspector schema documents no canInspect / lockReason
// field (verified: 0 occurrences in the OpenAPI spec), so the gate is derived
// from the document states that ARE defined. If a real backend response ever
// carries canInspect / lockReason, the screens prefer those values and never
// override them.

import { DOC_STATUS } from './api';

export const INSPECTION_RULES = {
  // Every mandatory document must be Verified before the inspection may start.
  requireMandatoryDocumentsVerified: true,
};

export function docIsMandatory(d) {
  if (!d) return false;
  if (d.requirement && typeof d.requirement.isMandatory === 'boolean') {
    return d.requirement.isMandatory;
  }
  if (typeof d.isMandatory === 'boolean') return d.isMandatory;
  if (typeof d.required === 'boolean') return d.required;
  if (d.documentType) return String(d.documentType).toLowerCase() !== 'other';
  return false;
}

function normalizeRequirementStatus(raw) {
  if (raw == null || raw === '') return null;
  const key = String(raw).trim().toLowerCase().replace(/\s+/g, '_');
  if (key === 'accepted' || key === 'verified' || key === 'approved') return DOC_STATUS.VERIFIED;
  if (key === 'rejected' || key === 'declined') return DOC_STATUS.REJECTED;
  if (
    key === 'returned' ||
    key === 'requires_correction' ||
    key === 'correction_required' ||
    key === 'returned_for_correction'
  ) {
    return DOC_STATUS.CORRECTION;
  }
  if (
    key === 'pending' ||
    key === 'pending_review' ||
    key === 'pending_verification' ||
    key === 'submitted' ||
    key === 'uploaded'
  ) {
    return DOC_STATUS.PENDING;
  }
  if (key === 'under_review' || key === 'in_review' || key === 'reviewing') {
    return DOC_STATUS.UNDER_REVIEW;
  }
  return null;
}

/**
 * Evaluate document and requirement verification status for a job.
 *
 * Handles both:
 *  - explicit `DocumentRequirement` rows (`GET /api/v1/documents/requirements/{jobId}`),
 *    detecting missing mandatory documents as well as pending/rejected ones; and
 *  - statutory certificates uploaded directly to the job (`GET /api/v1/documents/list?jobId=...`),
 *    where optional documents (`isMandatory === false` or `documentType === 'other'`)
 *    do not block inspection or submission.
 */
export function evaluateDocumentVerification({
  docs = [],
  requirements = [],
  jobId = null,
  vesselId = null,
  checklistMeta = null,
  job = null,
} = {}) {
  const docsProvided = Array.isArray(docs);
  const rawDocs = docsProvided ? docs.filter(Boolean) : [];
  const scopedDocs = rawDocs.filter((d) => {
    if (jobId != null && d.jobId != null && String(d.jobId) !== String(jobId)) return false;
    if (vesselId != null && d.vesselId != null && String(d.vesselId) !== String(vesselId)) return false;
    return true;
  });
  const reqList = Array.isArray(requirements)
    ? requirements.filter(
        (r) => r && (jobId == null || r.inspectionJobId == null || String(r.inspectionJobId) === String(jobId))
      )
    : [];

  const matchedDocIds = new Set();
  const missingRequired = [];
  const rejectedRequired = [];
  const pendingRequired = [];
  const optionalDocs = [];
  let verifiedCount = 0;
  let optionalCount = 0;

  // 1. Evaluate explicit DocumentRequirement rows when present on the job.
  reqList.forEach((req) => {
    const isReqMandatory = req.isMandatory !== false;
    const reqTitle = req.title || req.documentType || 'Required document';

    // Find matching document(s) in scopedDocs or embedded req.documents
    const matchingDocs = scopedDocs.filter(
      (d) =>
        (d.requirementId != null && String(d.requirementId) === String(req.id)) ||
        (d.requirement && d.requirement.id != null && String(d.requirement.id) === String(req.id)) ||
        (req.documentType && d.documentType === req.documentType)
    );
    matchingDocs.forEach((d) => {
      if (d.id != null) matchedDocIds.add(String(d.id));
    });

    if (!isReqMandatory) {
      matchingDocs.forEach((d) => optionalDocs.push(d));
      optionalCount += Math.max(1, matchingDocs.length);
      return;
    }

    const reqStatus = normalizeRequirementStatus(req.status);
    if (matchingDocs.length === 0) {
      const embeddedDocs = Array.isArray(req.documents) ? req.documents : [];
      if (embeddedDocs.length === 0) {
        if (reqStatus === DOC_STATUS.VERIFIED) {
          verifiedCount += 1;
        } else {
          missingRequired.push({
            id: req.id,
            title: reqTitle,
            documentType: req.documentType || null,
          });
        }
        return;
      }
      const latestEmbedded = embeddedDocs[embeddedDocs.length - 1];
      const embStatus = normalizeRequirementStatus(latestEmbedded.status) || reqStatus;
      if (embStatus === DOC_STATUS.VERIFIED) {
        verifiedCount += 1;
      } else if (embStatus === DOC_STATUS.REJECTED || embStatus === DOC_STATUS.CORRECTION) {
        rejectedRequired.push({
          id: latestEmbedded.id || req.id,
          title: latestEmbedded.title || reqTitle,
          statusLabel: embStatus,
          reason:
            latestEmbedded.reviewComments ||
            (latestEmbedded.latestReview &&
              (latestEmbedded.latestReview.comments || latestEmbedded.latestReview.reason)) ||
            null,
        });
      } else {
        pendingRequired.push({
          id: latestEmbedded.id || req.id,
          title: latestEmbedded.title || reqTitle,
          statusLabel: embStatus || DOC_STATUS.PENDING,
        });
      }
      return;
    }

    // If any matching document for this requirement is verified, the requirement is satisfied.
    const verifiedDoc = matchingDocs.find(
      (d) => (d.status || normalizeRequirementStatus(d.rawStatus)) === DOC_STATUS.VERIFIED
    );
    if (verifiedDoc) {
      verifiedCount += 1;
      return;
    }

    const rejectedDoc = matchingDocs.find((d) => {
      const st = d.status || normalizeRequirementStatus(d.rawStatus);
      return st === DOC_STATUS.REJECTED || st === DOC_STATUS.CORRECTION;
    });
    if (rejectedDoc) {
      const reviewReason =
        rejectedDoc.reviewComments ||
        (rejectedDoc.latestReview && (rejectedDoc.latestReview.comments || rejectedDoc.latestReview.reason)) ||
        null;
      rejectedRequired.push({
        id: rejectedDoc.id,
        title: rejectedDoc.title || reqTitle,
        statusLabel: rejectedDoc.statusLabel || rejectedDoc.status || DOC_STATUS.REJECTED,
        reason: reviewReason,
      });
      return;
    }

    const firstDoc = matchingDocs[0];
    pendingRequired.push({
      id: firstDoc.id,
      title: firstDoc.title || reqTitle,
      statusLabel: firstDoc.statusLabel || firstDoc.status || DOC_STATUS.PENDING,
    });
  });

  // 2. Evaluate job documents not already covered by an explicit requirement row.
  scopedDocs.forEach((d) => {
    if (d.id != null && matchedDocIds.has(String(d.id))) return;
    if (!docIsMandatory(d)) {
      optionalDocs.push(d);
      optionalCount += 1;
      return;
    }
    const st = d.status || normalizeRequirementStatus(d.rawStatus);
    const title = d.title || d.documentTypeLabel || 'Required certificate';
    if (st === DOC_STATUS.VERIFIED) {
      verifiedCount += 1;
    } else if (st === DOC_STATUS.REJECTED || st === DOC_STATUS.CORRECTION) {
      const reviewReason =
        d.reviewComments ||
        (d.latestReview && (d.latestReview.comments || d.latestReview.reason)) ||
        null;
      rejectedRequired.push({
        id: d.id,
        title,
        statusLabel: d.statusLabel || st,
        reason: reviewReason,
      });
    } else {
      pendingRequired.push({
        id: d.id,
        title,
        statusLabel: d.statusLabel || st || DOC_STATUS.PENDING,
      });
    }
  });

  const requiredCount =
    verifiedCount + missingRequired.length + rejectedRequired.length + pendingRequired.length;

  const blockReasons = [];
  if (missingRequired.length > 0) {
    blockReasons.push(
      `Missing required document${missingRequired.length === 1 ? '' : 's'}: ${missingRequired
        .map((m) => m.title)
        .join(', ')}.`
    );
  }
  if (rejectedRequired.length > 0) {
    const details = rejectedRequired
      .map((r) => (r.reason ? `${r.title} (${r.statusLabel}: ${r.reason})` : `${r.title} (${r.statusLabel})`))
      .join('; ');
    blockReasons.push(
      `Required document${rejectedRequired.length === 1 ? ' was' : 's were'} rejected or returned for correction: ${details}.`
    );
  }
  if (pendingRequired.length > 0) {
    blockReasons.push(
      `${pendingRequired.length} required document${
        pendingRequired.length === 1 ? ' is' : 's are'
      } pending verification: ${pendingRequired.map((p) => p.title).join(', ')}.`
    );
  }

  // If no documents or requirement rows exist yet, check authoritative backend flags.
  if (requiredCount === 0 && scopedDocs.length === 0 && reqList.length === 0) {
    if (
      (checklistMeta && checklistMeta.verificationComplete === false) ||
      (job && job.documentVerificationPassed === false)
    ) {
      blockReasons.push(
        (checklistMeta && checklistMeta.lockReason) ||
          (job && job.lockReason) ||
          'Certificate and document verification is not complete for this job.'
      );
    }
  }

  const verificationPassed = blockReasons.length === 0;

  return {
    canInspect: verificationPassed,
    verificationPassed,
    lockReason: blockReasons[0] || null,
    blockReasons,
    verified: verifiedCount,
    verifiedCount,
    pending: pendingRequired.length + missingRequired.length,
    rejected: rejectedRequired.length,
    missing: missingRequired.length,
    required: requiredCount,
    requiredCount,
    optional: optionalCount,
    optionalCount,
    total: scopedDocs.length,
    missingRequired,
    missingRequirements: missingRequired,
    rejectedRequired,
    rejectedDocs: rejectedRequired,
    pendingRequired,
    pendingDocs: pendingRequired,
    optionalDocs,
  };
}

/**
 * Work out whether the inspection may start from a list of documents.
 * Returns { canInspect, lockReason, verified, pending, rejected, required, ... }.
 */
export function inspectionReadiness(docs, rules = INSPECTION_RULES, requirements = []) {
  const list = Array.isArray(docs) ? docs : [];
  if (!rules || !rules.requireMandatoryDocumentsVerified) {
    const required = list.filter(docIsMandatory);
    const verified = required.filter((d) => (d.status || normalizeRequirementStatus(d.rawStatus)) === DOC_STATUS.VERIFIED).length;
    const rejected = required.filter((d) => {
      const st = d.status || normalizeRequirementStatus(d.rawStatus);
      return st === DOC_STATUS.REJECTED || st === DOC_STATUS.CORRECTION;
    }).length;
    const pending = required.length - verified - rejected;
    return {
      canInspect: true,
      verificationPassed: true,
      lockReason: null,
      blockReasons: [],
      verified,
      pending,
      rejected,
      missing: 0,
      required: required.length,
      optional: list.length - required.length,
      total: list.length,
    };
  }
  return evaluateDocumentVerification({ docs: list, requirements });
}

/** The status line shown on the New Inspection screen. */
export function readinessLabel(r) {
  if (!r || r.required === 0) return 'No documents required';
  if (r.rejected > 0) return 'Documents Rejected — Action Needed';
  if (r.verified === r.required) return 'Documents Verified';
  return 'Documents Pending Verification';
}

/** Tone used by the readiness banner. */
export function readinessTone(r) {
  if (!r || r.required === 0) return 'neutral';
  if (r.rejected > 0) return 'danger';
  if (r.verified === r.required) return 'success';
  return 'warn';
}

/**
 * The stage/status lock on checklist editing, derived from the job the backend
 * returned.
 *
 * WHY THIS IS NEEDED
 * The mobile job-detail endpoint computes `canInspect` from
 * `documentVerificationPassed` alone. A submitted job is therefore still
 * reported as `canInspect: true` even though the checklist endpoint marks it
 * locked and save-response/submit reject it. The app treats the job-detail flag
 * as the start gate, so it has to apply the same lifecycle rule the checklist
 * endpoint applies: a submitted / reviewed / closed job cannot be started.
 *
 * Returns the reason string, or null when the job is still editable.
 * `status: returned` + `stage: checklist_inspection` is deliberately NOT
 * locked - that is the backend's state for an inspection returned to the
 * inspector for rework.
 */
export function inspectionEditLock(job) {
  if (!job) return null;
  const stage = String(job.stage || job.workflowStage || '').trim().toLowerCase();
  const status = String(job.status || job.inspectionStatus || '').trim().toLowerCase();

  if (stage === 'inspection_review' || status === 'submitted') {
    return 'This inspection has been submitted and is waiting for the reviewer. Editing is locked until it is returned.';
  }
  if (stage === 'final_closure') {
    return 'This inspection is in final closure and can no longer be edited.';
  }
  if (stage === 'completed' || stage === 'cancelled' || status === 'approved' || status === 'closed') {
    return 'This inspection is closed and can no longer be edited.';
  }
  // NOTE: `checklistSubmittedAt` is deliberately not used here. The backend
  // keeps that timestamp when an inspection is returned for rework (status
  // `returned`, stage `checklist_inspection`), which is editable again.
  return null;
}

/** Navigation does not grant access; checklist reads still verify the inspector assignment. */
export function canNavigateToChecklist(jobId) {
  return jobId != null && String(jobId).trim().length > 0;
}

/** A checklist can be viewed while backend or lifecycle rules prevent edits. */
export function checklistIsReadOnly(job, checklistMeta = {}) {
  return (
    checklistMeta.isLocked === true ||
    checklistMeta.canInspect === false ||
    Boolean(inspectionEditLock(job))
  );
}
