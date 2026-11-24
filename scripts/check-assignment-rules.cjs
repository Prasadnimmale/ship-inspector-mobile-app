// Unit checks for the assignment guard used by My Inspections / Home.
//
//   node scripts/check-assignment-rules.cjs
//
// These are CONTRACT TESTS, not app data: every fixture below uses only field
// names documented by the backend (assignedUserId, assignedRole,
// inspectionJobId, vesselId, status). The live assignment response schema is
// unpublished, so the normaliser is deliberately tolerant; the point of these
// checks is the policy:
//
//   * another inspector's job is never accepted
//   * reviewer / revoked / superseded assignments are not inspector work
//   * an assignment without a verifiable user is rejected
//   * a job whose assignment names a different vessel is rejected
//   * the dashboard is filtered by the same rule
//   * no assignments means no jobs
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'services', 'checklistModel.js');
const src = fs
  .readFileSync(SRC, 'utf8')
  .replace(/^export /gm, '')
  .concat(
    '\nmodule.exports = { extractAssignments, selectInspectorAssignments, filterJobsByAssignments, extractJobs, assignmentForJob };'
  );

const mod = {};
// eslint-disable-next-line no-new-func
new Function('module', 'exports', src)(mod, mod.exports);
const {
  extractAssignments,
  selectInspectorAssignments,
  filterJobsByAssignments,
  extractJobs,
  assignmentForJob,
} = mod.exports;

let pass = 0;
let fail = 0;
function ok(cond, label) {
  cond ? pass++ : fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
}

const A = 'user-a';
const B = 'user-b';

const rows = [
  { id: 'as-1', inspectionJobId: 'job-1', vesselId: 'vessel-1', assignedUserId: A, assignedRole: 'inspector', status: 'active' },
  { id: 'as-2', inspectionJobId: 'job-2', vesselId: 'vessel-2', assignedUserId: B, assignedRole: 'inspector', status: 'active' },
  { id: 'as-3', inspectionJobId: 'job-3', vesselId: 'vessel-1', assignedUserId: A, assignedRole: 'reviewer', status: 'active' },
  { id: 'as-4', inspectionJobId: 'job-4', vesselId: 'vessel-1', assignedUserId: A, assignedRole: 'inspector', status: 'revoked' },
  { id: 'as-5', inspectionJobId: 'job-5', vesselId: 'vessel-1', assignedUserId: A, assignedRole: 'inspector', status: 'superseded' },
];

const payloads = [
  { data: rows },
  { assignments: rows },
  { active: [rows[0], rows[1], rows[2]], history: [rows[3], rows[4]] },
  {
    data: rows.map((r) => ({
      id: r.id,
      inspectionJob: { id: r.inspectionJobId, vesselId: r.vesselId },
      assignedUser: { id: r.assignedUserId },
      assignedRole: r.assignedRole,
      status: r.status,
    })),
  },
];

payloads.forEach((payload, index) => {
  const extracted = extractAssignments(payload);
  ok(extracted.length === rows.length, `extractAssignments reads payload shape #${index + 1}`);
});

const all = extractAssignments({ data: rows });

const mine = selectInspectorAssignments(all, A);
ok(mine.length === 1 && mine[0].id === 'as-1', 'only user A active inspector assignment is selected');

const other = selectInspectorAssignments(all, B);
ok(other.length === 1 && other[0].id === 'as-2', 'user B gets only their own assignment');

const unverified = selectInspectorAssignments(
  [{ id: 'x', inspectionJobId: 'job-x', assignedRole: 'inspector', status: 'active' }],
  A
);
ok(unverified.length === 0, 'assignment without a verifiable assigned user is rejected');

const reviewer = selectInspectorAssignments(
  [{ id: 'r', inspectionJobId: 'job-r', assignedUserId: A, assignedRole: 'reviewer', status: 'active' }],
  A
);
ok(reviewer.length === 0, 'reviewer assignment is not treated as inspector work');

const jobs = [
  { id: 'job-1', vesselId: 'vessel-1' },
  { id: 'job-2', vesselId: 'vessel-2' },
  { id: 'job-3', vesselId: 'vessel-1' },
  { id: 'job-4', vesselId: 'vessel-1' },
  { id: 'job-9', vesselId: 'vessel-1' },
];
const filtered = filterJobsByAssignments(jobs, all, A);
ok(filtered.length === 1 && filtered[0].id === 'job-1', 'unassigned / other-user / reviewer / revoked jobs are dropped');
ok(filtered[0].assignmentId === 'as-1', 'kept job carries its assignment id');

const mismatched = filterJobsByAssignments([{ id: 'job-1', vesselId: 'vessel-OTHER' }], all, A);
ok(mismatched.length === 0, 'assignment for another vessel cannot authorise a job');

const dashboard = {
  activeJobs: [{ id: 'job-1', jobCode: 'J1', vesselName: 'V1', vesselId: 'vessel-1' }],
  recentJobs: [{ id: 'job-2', jobCode: 'J2', vesselName: 'V2', vesselId: 'vessel-2' }],
};
const dashboardJobs = extractJobs(dashboard);
ok(dashboardJobs.length === 2, 'extractJobs can read multiple dashboard buckets');
ok(filterJobsByAssignments(dashboardJobs, all, A).length === 1, 'dashboard jobs are still assignment-filtered');

ok(assignmentForJob(all, 'job-1', A)?.id === 'as-1', 'assignmentForJob finds the active assignment');
ok(assignmentForJob(all, 'job-2', A) === null, 'assignmentForJob rejects another user job');
ok(assignmentForJob(all, 'job-4', A) === null, 'assignmentForJob rejects a revoked assignment');

ok(filterJobsByAssignments(jobs, [], A).length === 0, 'no assignments means no jobs');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
