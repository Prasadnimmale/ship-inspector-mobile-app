// Inspection grade vocabulary.
//
// The backend's SaveInspectionResponseDto.grade enum is exactly
// RED | AMBER | GREEN | NA (verified in api-baseline/openapi.json), so the app
// stores answers using those words.
//
// NA is a real answer: it marks a checklist item that does not apply to this
// vessel, so the inspection can be completed without forcing a meaningless
// GREEN/RED.
//
// The app historically stored 'PASS' / 'FAIL'. Those are kept as aliases so any
// checklist already saved on a device keeps working:
//     PASS  === GREEN
//     FAIL  === RED
// Every reader in the app goes through normalizeGrade(), so old and new values
// can never be mis-read as each other.

export const GRADE = {
  GREEN: 'GREEN',
  AMBER: 'AMBER',
  RED: 'RED',
  NA: 'NA',
};

/** Display order used by the answer buttons. */
export const GRADE_ORDER = [GRADE.GREEN, GRADE.AMBER, GRADE.RED, GRADE.NA];

/** Colours + icon per grade. Navy/white/blue app palette, status-tinted. */
export const GRADE_META = {
  [GRADE.GREEN]: {
    label: 'GREEN',
    icon: 'check-circle',
    fg: '#15803D',
    bg: '#E3F7E9',
    border: '#9BDDB0',
    solid: '#16A34A',
  },
  [GRADE.AMBER]: {
    label: 'AMBER',
    icon: 'alert-triangle',
    fg: '#B26A00',
    bg: '#FFF1D6',
    border: '#F2D9A6',
    solid: '#E8930C',
  },
  [GRADE.RED]: {
    label: 'RED',
    icon: 'x-circle',
    fg: '#E5484D',
    bg: '#FFE3E3',
    border: '#F0B4B4',
    solid: '#E5484D',
  },
  [GRADE.NA]: {
    label: 'NA',
    icon: 'minus-circle',
    fg: '#5B6B85',
    bg: '#EEF1F6',
    border: '#DCE3F0',
    solid: '#8494AC',
  },
};

/**
 * Map any stored/backend value onto a GRADE, or null when unanswered.
 * 'PASS'/'FAIL' are the app's legacy words; 'GREEN'/'RED'/'AMBER'/'NA' are the
 * backend's current ones.
 */
export function normalizeGrade(value) {
  if (value == null || value === '') return null;
  const v = String(value).trim().toUpperCase();
  if (v === 'PASS' || v === 'GREEN') return GRADE.GREEN;
  if (v === 'FAIL' || v === 'RED') return GRADE.RED;
  if (v === 'AMBER') return GRADE.AMBER;
  if (v === 'NA' || v === 'N/A') return GRADE.NA;
  return null;
}

export function isAnswered(value) {
  return normalizeGrade(value) != null;
}

export function isGreen(value) {
  return normalizeGrade(value) === GRADE.GREEN;
}

export function isAmber(value) {
  return normalizeGrade(value) === GRADE.AMBER;
}

export function isRed(value) {
  return normalizeGrade(value) === GRADE.RED;
}

/** Meta for a stored value; null when unanswered. */
export function gradeMeta(value) {
  const g = normalizeGrade(value);
  return g ? GRADE_META[g] : null;
}

/**
 * Does this answer call for a remark / photo? GREEN is a clean pass; AMBER and
 * RED are the actionable grades.
 */
export function needsEvidence(value) {
  const g = normalizeGrade(value);
  return g === GRADE.AMBER || g === GRADE.RED;
}

/**
 * A short, honest label for a stored answer, for lists and summaries.
 * Returns 'Pending' for an unanswered item.
 */
export function gradeLabel(value) {
  const g = normalizeGrade(value);
  return g ? GRADE_META[g].label : 'Pending';
}
