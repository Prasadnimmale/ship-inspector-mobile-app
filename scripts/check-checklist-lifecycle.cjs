// Focused checks for checklist viewing/editing and document verification rules across inspection states.
const fs = require('fs');
const path = require('path');

const DOC_STATUS = {
  VERIFIED: 'verified',
  PENDING: 'pending_verification',
  CORRECTION: 'requires_correction',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
};

const sourcePath = path.join(__dirname, '..', 'services', 'inspectionRules.js');
const source = fs
  .readFileSync(sourcePath, 'utf8')
  .replace(/^import \{ DOC_STATUS \} from '\.\/api';\r?\n/m, '')
  .replace(/^export /gm, '')
  .concat(
    '\nmodule.exports = { docIsMandatory, evaluateDocumentVerification, inspectionReadiness, inspectionEditLock, checklistIsReadOnly, canNavigateToChecklist };'
  );

const mod = {};
new Function('module', 'exports', 'DOC_STATUS', source)(mod, mod.exports, DOC_STATUS);
const {
  docIsMandatory,
  evaluateDocumentVerification,
  inspectionEditLock,
  checklistIsReadOnly,
  canNavigateToChecklist,
} = mod.exports;

const cases = [
  { status: 'open', readOnly: false },
  { status: 'in_progress', readOnly: false },
  { status: 'closed', readOnly: true },
];
let failures = 0;

for (const { status, readOnly } of cases) {
  const job = { status };
  const actualReadOnly = checklistIsReadOnly(job, { canInspect: true, isLocked: false });
  const actualLock = Boolean(inspectionEditLock(job));
  if (actualReadOnly !== readOnly || actualLock !== readOnly) {
    failures += 1;
    console.error(`FAIL  ${status}: readOnly=${actualReadOnly}, lifecycleLocked=${actualLock}`);
  } else {
    console.log(`PASS  ${status}: ${readOnly ? 'locked' : 'editable'}`);
  }
}

const backendLocked = checklistIsReadOnly(
  { status: 'open' },
  { canInspect: false, isLocked: true }
);
if (!backendLocked) {
  failures += 1;
  console.error('FAIL  backend lock remains read-only for an open inspection');
} else {
  console.log('PASS  backend lock remains read-only for an open inspection');
}

const returnedForRework = checklistIsReadOnly(
  { status: 'returned', stage: 'checklist_inspection' },
  { canInspect: true, isLocked: false }
);
if (returnedForRework) {
  failures += 1;
  console.error('FAIL  returned inspection at checklist stage remains editable');
} else {
  console.log('PASS  returned inspection at checklist stage remains editable');
}

const documentStates = ['inspector_verified', 'reviewer_verified', 'pending', 'rejected', 'no_documents_required'];
const navigationContexts = ['open', 'in_progress'].flatMap((status) =>
  documentStates.map((documentState) => ({ status, documentState, jobId: 'job-123' }))
);
for (const context of navigationContexts) {
  if (!canNavigateToChecklist(context.jobId)) {
    failures += 1;
    console.error(`FAIL  ${context.status}/${context.documentState}: checklist navigation was blocked`);
  }
}
if (canNavigateToChecklist(null) || canNavigateToChecklist('') || !canNavigateToChecklist('job-123')) {
  failures += 1;
  console.error('FAIL  checklist navigation requires a job id');
} else {
  console.log('PASS  document states do not block checklist navigation, and a job id is required');
}

// Document verification & submission eligibility rules
const verifiedBoth = evaluateDocumentVerification({
  docs: [
    { id: 6, title: 'Certificate of Registry', documentType: 'registry_certificate', status: DOC_STATUS.VERIFIED, jobId: 5, vesselId: 5 },
    { id: 7, title: 'Classification Society Certificate', documentType: 'class_certificate', status: DOC_STATUS.VERIFIED, jobId: 5, vesselId: 5 },
  ],
  requirements: [],
  jobId: 5,
  vesselId: 5,
  checklistMeta: { verificationComplete: true, canInspect: true },
  job: { id: 5, documentVerificationPassed: true },
});
if (!verifiedBoth.verificationPassed || verifiedBoth.requiredCount !== 2 || verifiedBoth.verifiedCount !== 2) {
  failures += 1;
  console.error('FAIL  all required documents verified passes verification');
} else {
  console.log('PASS  all required documents verified passes verification');
}

const pendingDoc = evaluateDocumentVerification({
  docs: [
    { id: 6, title: 'Certificate of Registry', documentType: 'registry_certificate', status: DOC_STATUS.VERIFIED, jobId: 5, vesselId: 5 },
    { id: 7, title: 'Classification Society Certificate', documentType: 'class_certificate', status: DOC_STATUS.PENDING, jobId: 5, vesselId: 5 },
  ],
  jobId: 5,
  vesselId: 5,
});
if (pendingDoc.verificationPassed || !pendingDoc.blockReasons.some((r) => r.includes('pending verification'))) {
  failures += 1;
  console.error('FAIL  pending required document blocks submission');
} else {
  console.log('PASS  pending required document blocks submission');
}

const rejectedDoc = evaluateDocumentVerification({
  docs: [
    { id: 7, title: 'Classification Society Certificate', documentType: 'class_certificate', status: DOC_STATUS.CORRECTION, reviewComments: 'Stamp illegible', jobId: 5, vesselId: 5 },
  ],
  jobId: 5,
  vesselId: 5,
});
if (rejectedDoc.verificationPassed || !rejectedDoc.blockReasons.some((r) => r.includes('Stamp illegible'))) {
  failures += 1;
  console.error('FAIL  rejected/returned required document blocks submission with reason');
} else {
  console.log('PASS  rejected/returned required document blocks submission with reason');
}

const missingDoc = evaluateDocumentVerification({
  docs: [
    { id: 6, title: 'Certificate of Registry', documentType: 'registry_certificate', status: DOC_STATUS.VERIFIED, jobId: 5, vesselId: 5 },
  ],
  requirements: [
    { id: 1, title: 'Certificate of Registry', documentType: 'registry_certificate', isMandatory: true },
    { id: 2, title: 'Safety Management Certificate (SMC)', documentType: 'smc', isMandatory: true, documents: [] },
  ],
  jobId: 5,
  vesselId: 5,
});
if (missingDoc.verificationPassed || !missingDoc.blockReasons.some((r) => r.includes('Safety Management Certificate (SMC)'))) {
  failures += 1;
  console.error('FAIL  missing required document blocks submission and identifies missing document');
} else {
  console.log('PASS  missing required document blocks submission and identifies missing document');
}

const optionalDoc = evaluateDocumentVerification({
  docs: [
    { id: 6, title: 'Certificate of Registry', documentType: 'registry_certificate', status: DOC_STATUS.VERIFIED, jobId: 5, vesselId: 5 },
    { id: 99, title: 'Supporting Notes', documentType: 'other', status: DOC_STATUS.PENDING, jobId: 5, vesselId: 5 },
  ],
  jobId: 5,
  vesselId: 5,
});
if (!optionalDoc.verificationPassed || optionalDoc.optionalCount !== 1 || docIsMandatory({ documentType: 'other' })) {
  failures += 1;
  console.error('FAIL  optional document does not block submission');
} else {
  console.log('PASS  optional document does not block submission');
}

console.log(`\n${cases.length + 2 + documentStates.length * 2 + 1 + 5} lifecycle checks, ${failures} failed`);
process.exit(failures ? 1 : 0);
