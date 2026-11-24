# SHIP Inspection App — Backend Integration Report

**Date:** Updated 2026-10-24 (initial audit 2026-10-23)  
**App:** React Native + Expo (`ship-inspection-expo`)  
**Backend:** `http://192.168.1.44:4000/api/v1` — "NavisAssure - Vessel Assurance Platform API" v1.0.0  
**Contract source:** live `GET /api/docs-json` (OpenAPI 3.0.0), snapshot kept at `%TEMP%\opencode\swagger.json`  
**Result:** the app is fully backend-driven. No mock/demo data remains. All endpoints used exist in the live spec. Credentialed end-to-end journeys are **not yet verified** because no test account was supplied.

---

## 1. What was done

1. Audited every screen, component, hook, navigation file and service for demo/mock/hardcoded data.
2. Fetched and indexed the live OpenAPI spec (160 paths / 174 operations / 90 unique operations) and matched every URL literal used by the app against it.
3. Kept the existing architecture (`services/api.js`, `mobileApi.js`, `checklistModel.js`, `inspectionAccess.js`, `InspectionContext.js`, `apiUrl.js`) and corrected stale assumptions instead of rewriting working code.
4. Removed all local/demo content and all silent mock fallbacks. Every read now comes from the API; empty results render empty states; failures render an error with retry.
5. Added focus-based refresh so Part A / Part B questions, documents, job readiness, reports and review data reflect the backend whenever a screen gains focus.
6. Made inspection access fail closed on unverifiable assignments (no fallback to the unscoped `GET /jobs` list).
7. Centralised the base URL and hardened auth/network error handling (see §6).
8. Documented the endpoint inventory and superseded historical notes in `API_INVENTORY.md`.

## Inspection checklist access and authorized reinspection

- Document verification state does not disable the mobile checklist navigation.
  Checklist reads continue to require the signed-in inspector's active job
  assignment through `services/inspectionAccess.js`.
- A completed/closed inspection cannot be started by the inspector until a
  reviewer/admin authorizes reinspection. The mobile action remains **Start
  Inspection** but is disabled while authorization is required. The backend
  endpoint is `POST /api/v1/jobs/{id}/reopen`; it
  requires a non-empty explanation and is restricted to the assigned Reviewer,
  Admin, or Super Admin.
- Reopening moves the same job to `returned` / `checklist_inspection`, clears
  only the current closure/submission markers, preserves checklist responses
  and findings, and withdraws any released final assurance certificate.
  The inspector's next mobile refresh then offers **Start Inspection**.
- Backend response saves reject completed/closed jobs until this authorized
  operation succeeds. No client-side status change or permission bypass is
  used.
- The API implementation is in the sibling platform source at
  `../ship/ship-inspection/backend`; the separately configured live API must be
  updated/deployed before this mobile app can call the new endpoint. The
  authenticated workflow has not been exercised against that live deployment.
- The Reviewer/Admin authorization control is available on the platform
  `JobDetailPage` closure tab; inspectors cannot reopen jobs themselves.

---

## 2. API ↔ screen integration table

All paths are relative to `http://192.168.1.44:4000/api/v1`. Every path below exists in the live OpenAPI document.

| Screen | Backend operation(s) | Purpose | Status |
|---|---|---|---|
| `LoginScreen` | `POST /auth/login` | Email/password sign-in, stores JWT + user | Spec-verified; live login pending credentials |
| `SplashScreen` / `InspectionContext` bootstrap | `GET /auth/profile`; `POST /auth/logout` | Restore session, validate stored token, server-side logout | Spec-verified; live token pending credentials |
| `HelpSupportScreen` | base URL probe (`/api/v1`) | Real server reachability test; no fake "all systems normal" | Verified live (HTTP response / network error) |
| `DashboardScreen` | `GET /mobile/inspector/dashboard` (assignment authority); `GET /dashboard/stats`; `GET /documents/list` | Assignment-scoped active jobs, counts, document readiness | Spec-verified; live data pending credentials |
| `CategoriesScreen` (My Inspections) | `GET /mobile/inspector/dashboard` | Assignment-scoped job list only (reviewer/revoked/other-user/superseded dropped) | Spec-verified; live data pending credentials |
| `InspectionDetailsScreen` | `GET /mobile/inspector/jobs/{jobId}`; `GET /documents/list?jobId=` (or `?vesselId=`) | Real job detail, readiness lock flags, checklist/document summary | Spec-verified; live data pending credentials |
| Reviewer/Admin `JobDetailPage` | `POST /jobs/{id}/reopen` | Authorized reinspection with mandatory explanation; withdraws prior released certificate | Implemented in sibling backend/portal source; deploy and verify before use |
| `SectionChecklistScreen` (Part A / Part B) | `GET /mobile/inspector/jobs/{jobId}/checklist`; `POST /mobile/inspector/save-response`; `POST /mobile/inspector/batch-save-responses` | Real sections/questions/options/instructions; per-answer save + retry queue | Spec-verified; live read/write pending credentials |
| `RemarksScreen` | `POST /mobile/inspector/save-response` (remarks field) | Persist inspector remarks against a real checklist item | Spec-verified; live write pending credentials |
| `PhotoEvidenceScreen` | `POST /mobile/inspector/upload-photo` (multipart) | Upload real evidence photo linked to assignment/item | Spec-verified; live upload pending credentials |
| `ReviewSubmitScreen` | `GET /mobile/inspector/jobs/{jobId}/checklist`; `POST /mobile/inspector/jobs/{jobId}/submit` | Final review from live responses; submit triggers backend Punch List | Spec-verified; live submit pending credentials |
| `DocumentVerificationScreen` | `GET /documents/list`; `GET /documents/{id}/download?version=` (via `DocumentPreview`) | Real document names/types/status/expiry; authenticated inline preview of real PDF/JPG/PNG | Spec-verified; live documents pending credentials |
| `DocumentReviewScreen` | `GET /documents/{id}`; `GET /documents/{id}/download`; `GET /vessels/{vesselId}/activity`; `POST /documents/{id}/reviews` | Open real file, real audit trail, decision `accepted` / `returned` with comments | Spec-verified; live review pending credentials |
| `StatusScreen` (Reports) | `GET /reports` | Real report list; empty list is the normal state until a job closes | Spec-verified; live list pending credentials |
| `NotificationsScreen` | `GET /notifications`; `POST /notifications/{id}/read`; `POST /notifications/read-all` | Real inbox and read state | Spec-verified; live data pending credentials |
| `ProfileScreen` | `GET /auth/profile`; `GET /notifications` | Real name/role/id/mobile/email/location + unread badge | Spec-verified; live profile pending credentials |
| `EditProfileScreen` | `GET /auth/profile`; `GET /users/{id}` (PUT) | Load and save real profile fields | Spec-verified; live update pending credentials |
| `ChangePasswordScreen` | `POST /users/{id}/reset-password`; `POST /auth/login` | Verify current password by re-login, then documented reset | Spec-verified; live change pending credentials |
| `components/DocumentPreview` | `GET /documents/{id}/download?version=` | Authenticated byte download to cache, then image render / share sheet | Spec-verified |
| Navigation / auth guard | `GET /auth/profile` (via context) | Session validation and role gate | Spec-verified |

**Endpoints deliberately *not* used** (wrong scope or unsafe): `GET /assignments` (403 for inspectors; the mobile dashboard is the assignment authority), `GET /jobs` (not inspector-scoped), and any admin-only write operation.

---

## 3. Removed demo / mock / hardcoded content

| Removed | Where it was | Replacement |
|---|---|---|
| `services/mockData.js` and exports `MOCK_DOCUMENTS`, `ALL_ITEMS`, mock jobs/ships | Source tree | Deleted; all data loaded from backend |
| Local checklist seeded from `mockData.ALL_ITEMS` | Checklist / Section / Remarks / Evidence screens | `GET /mobile/inspector/jobs/{jobId}/checklist` |
| Local `documents` array + `MOCK_DOCUMENTS` import | `InspectionDetailsScreen`, `DocumentVerificationScreen` | `GET /documents/list` (job-scoped) |
| Fake report list | `StatusScreen` | `GET /reports` (real empty state until job close) |
| Hardcoded dashboard counts / static assignment list | `DashboardScreen` | `GET /mobile/inspector/dashboard`, `GET /dashboard/stats`, `GET /documents/list` |
| Client-invented assignment fallback (`GET /jobs` when assignment unknown) | `CategoriesScreen`, `inspectionAccess.js` | Fail closed; mobile dashboard only |
| Stub `submitReportApi()` | `services/api.js` | `POST /mobile/inspector/jobs/{jobId}/submit` |
| Invented grade scale `PASS`/`FAIL` | Checklist UI | Backend enum `RED` / `AMBER` / `GREEN` / `NA` |
| Hardcoded profile "Base Port — Not available" | `ProfileScreen` | Real `city/state/country` from `GET /auth/profile` |
| Hardcoded/unverifiable document statuses, page counts, file names | Document screens | Server fields; page counts derived from the real downloaded bytes |
| Placeholder/fake document opening | Document screens | Authenticated download endpoint + real image render / OS share sheet |
| Stale FAQ claiming documents could be saved to device | `HelpSupportScreen` | FAQ now describes real preview and share-sheet behaviour |
| Silent fallback to sample data on API failure | All read screens | Explicit error state + Retry; empty API result => empty state |
| Invented values for missing backend fields | Mappers (`api.js`, `checklistModel.js`) | Em dash / "Not available" / "unknown" — never fabricated |

**Retained intentionally:** bundled presentation images (`ship1`–`ship3`, `port`, `certificate`, etc.). They are decorative UI assets for cards and empty states, never presented as vessel/document data. A backend document with no image is shown as an empty placeholder, not a bundled certificate.

---

## 4. Missing / unsupported backend features

These were requested by the UI/product history but have **no verified mobile API**, so they are reported as unavailable rather than faked:

| Feature | Situation |
|---|---|
| Document upload / re-upload from the app | Spec has `POST /documents` and `POST /documents/{id}/reupload`, but no mobile upload contract is published and no upload UI is wired. App is view/review-only. |
| Findings / Punch List screen | Inspector app has no findings screen; backend generates the Punch List on submit for the reviewer. `GET /findings/job/{jobId}` exists but is not used by a mobile inspector screen. |
| Reviewer accept/return of an inspection | `POST /jobs/{id}/review-decision` exists, but there is no reviewer inspection screen. Only certificate decisions are wired. |
| Report detail / download | Only `GET /reports` list is integrated; no report detail/download screen. `GET /reports` returns `[]` until a job closes. No `POST /reports`. |
| Notification creation | App reads/marks notifications; per spec there is no mobile create-notification endpoint expected. |
| Unpublished mobile response schemas | `GET /mobile/inspector/*` operations are in Swagger but their response schemas are not published. `checklistModel.js` tolerates field-name variants without inventing values; exact payload shapes could not be contract-verified. |

---

## 5. Auth, networking and error handling

- **Single base URL:** `services/apiUrl.js` resolves `EXPO_PUBLIC_API_URL` (currently `http://192.168.1.44:4000/api/v1`), normalises scheme/port/`/api/v1`, and never falls back to `localhost` or the Metro host. No URL is hardcoded in screens.
- **Bearer token:** attached to every authenticated request and to document downloads. Tokens are never logged or embedded in URLs (the download URL is only used by the in-app authenticated fetch).
- Native session tokens are stored in Expo SecureStore. Existing tokens are migrated from AsyncStorage on first read; web retains its AsyncStorage fallback. Tokens are never logged or embedded in URLs.
- Secure-storage restoration failures are shown on the login screen instead of being silently treated as a signed-out session.
- **401 / token expiry:** stored session is cleared and the user is returned to login.
- **403:** surfaced as a permission error; no retry loop, no degraded data.
- **Network / timeout:** `AbortController` timeout, explicit "cannot reach server" message, Retry available.
- **5xx / malformed body:** `ApiError` with HTTP status; screens render an error state rather than empty data.
- **Envelope:** tolerates `{ success, data, timestamp }`; no success is fabricated when `success` is false.
- **Assignment security:** a job is shown only if an active `assignedRole=inspector` assignment for the signed-in user names that job (and matching vessel when known). Reviewer, revoked, superseded and other-user assignments are rejected.

---

## 6. Files changed

| File | Change |
|---|---|
| `services/api.js` | Live auth/profile/users/notifications/dashboard/jobs/vessels/reports/documents/activity; authenticated document download to cache; document review; error mapping; no stubs. |
| `services/storage.js` | Native JWT storage via Expo SecureStore, one-time migration from legacy AsyncStorage, and web fallback. |
| `package.json`, `package-lock.json`, `app.json` | Added SDK-compatible `expo-secure-store` dependency and config plugin. |
| `services/mobileApi.js` | Mobile inspector dashboard, job, checklist, documents, save-response, batch-save, multipart photo upload, submit. |
| `services/apiUrl.js` | Robust base-URL resolution/normalisation, no localhost/metro leakage. |
| `services/checklistModel.js` | Tolerant normalisation of the unpublished checklist payloads; no invented values. |
| `services/InspectionContext.js` | Backend checklist state, assignment verification, save queue, photo upload, refresh, submit, logout, and explicit session-restore errors. |
| `services/inspectionAccess.js` | Fail-closed assignment gate via mobile dashboard; no unscoped `/jobs` fallback. |
| `services/inspectionRules.js` | Readiness/description rules derived from backend job/document data only. |
| `services/grades.js` | Backend grade enum `RED/AMBER/GREEN/NA`. |
| `services/pdfPages.js`, `services/blobPolyfill.js` | Real PDF/JPG/PNG handling for authenticated previews. |
| `screens/DashboardScreen.js` | Live dashboard/stats/documents; focus refresh. |
| `screens/CategoriesScreen.js` | Live assignment-scoped jobs; focus refresh; corrected authority comment. |
| `screens/InspectionDetailsScreen.js` | Live job/docs; document verification no longer disables checklist navigation; closed-job guidance; focus refresh. |
| `screens/SectionChecklistScreen.js` | Live Part A/Part B; real save endpoints; retry. |
| `screens/RemarksScreen.js` | Real remarks persistence. |
| `screens/PhotoEvidenceScreen.js` | Real photo upload (no local-only evidence). |
| `screens/ReviewSubmitScreen.js` | Live final review + submit; focus refresh. |
| `screens/DocumentVerificationScreen.js` | Live document list, focus refresh, real counts, authenticated preview. |
| `screens/DocumentReviewScreen.js` | Live document/audit/decision; focus refresh; `accepted`/`returned` only. |
| `screens/StatusScreen.js` | Live reports + empty state + explicit Retry on error. |
| `screens/ProfileScreen.js` | Real location and profile fields. |
| `screens/EditProfileScreen.js` | Documented profile update. |
| `screens/ChangePasswordScreen.js` | Re-auth then documented password reset. |
| `screens/NotificationsScreen.js` | Live notifications and read actions. |
| `screens/HelpSupportScreen.js` | Real connectivity probe; corrected FAQ. |
| `screens/LoginScreen.js` | Real login only; no demo bypass; surfaces session-restore errors. |
| `screens/SplashScreen.js` | Session bootstrap via `/auth/profile`. |
| `components/DocumentPreview.js` | Authenticated download, image preview, PDF share sheet. |
| `components/ConnectionBanner.js` | Real connectivity state. |
| `API_INVENTORY.md` | Live endpoint inventory, 2026-10-23 status block, superseded historical notes corrected. |
| `INTEGRATION_REPORT.md` | This report. |

`package.json` scripts used for verification (`check:connection`, `check:assignments`) were already present and remain green.

---

## 7. Tests performed

| Check | Command | Result |
|---|---|---|
| Syntax/parse of all project JS | Babel parse check (41 project files) | 41 parsed, 0 errors |
| Android production bundle | `npx expo export --platform android` | Success — 1 Android bundle (2.8 MB) exported after final edits |
| URL normalisation + live connectivity | `npm run check:connection` | **13 passed, 0 failed, 4 skipped** (skip = credentials not set) |
| Assignment authorisation rules | `npm run check:assignments` | **17 passed, 0 failed** |
| Protected endpoint without token | `GET /documents/list` | HTTP 401 |
| Protected endpoint with invalid token | `GET /documents/list` | HTTP 401 |
| Login with malformed body | `POST /auth/login` | HTTP 400 |
| Unknown endpoint | `GET /api/v1/not-a-real-route` | HTTP 404 |
| Unreachable host | transport probe | Network error (`UND_ERR_CONNECT_TIMEOUT`), not a fake success |
| OpenAPI contract match | every app URL literal compared to live `docs-json` | 100% of used endpoints exist |
| Demo-data scan | `mockData|MOCK_|demoData|DEMO_|fake|dummy|sample data` across app source | No mock data; only comments explaining the absence of fakes |

Not executed (blocked): real login, dashboard load, checklist read/write, photo upload, submit, document download/review, profile update, password change. No test account (`SHIP_TEST_EMAIL` / `SHIP_TEST_PASSWORD`) was provided.

---

## 8. Verification status against the real backend

**Verified live (unauthenticated contract & transport):**
- Backend reachable at `http://192.168.1.44:4000/api/v1`.
- Base-path 404, unknown-route 404, malformed login 400 behave correctly.
- Protected document endpoints reject missing/invalid Bearer tokens with 401.
- Network failures are real transport errors, not swallowed.
- Every endpoint called by the app is present in the live OpenAPI document.

**Verified by static/contract analysis (implementation is wired to the documented endpoint):**
- All screen → endpoint mappings in §2.
- Auth header, envelope handling, error mapping, assignment gating, focus refresh, empty/error states.

**Not yet verified against live data (needs credentials):**
- Successful login and token persistence.
- Inspector dashboard / assignment list contents.
- Part A / Part B questions, options, instructions and grades for a real job.
- Saving a response, batch save, photo upload, submit.
- Document list/download/preview/review and audit trail.
- Reports list, notifications, profile update, password change.

To finish end-to-end verification:

```powershell
$env:SHIP_TEST_EMAIL="inspector@example.com"
$env:SHIP_TEST_PASSWORD="********"
npm run check:connection
```

Then run the app and walk: Login → Dashboard → My Inspections → Job → Part A/B → Remarks → Photo → Review & Submit → Documents → Document Review → Reports → Profile.

---

## 9. Honest limitations

- The mobile inspector response schemas are not published in Swagger; normalisation is defensive, so an unexpected payload shape will surface as an error/empty state rather than invented content.
- The documented login DTO requires `email` and `password`; mobile-number login is not supported by the current backend contract.
- Document decision enum is exactly `accepted | returned`; the UI labels "Reject" and "Request Correction" both map to `returned` because that is all the backend accepts.
- `GET /reports` legitimately returns `[]` until a job is closed; this is shown as an empty state, not an error.
- Document upload/re-upload, findings and report-detail remain unavailable in this app because no verified mobile UI contract/flow exists for them.
- The project is not a Git repository, so changes are not captured in version control.

---

## 10. Follow-up audit and verification (2026-10-24)

### Current live API contract

- The configured mobile API base is `http://192.168.1.44:4000/api/v1`; the Swagger UI/JSON are at `/api/docs` and `/api/docs-json`, respectively. The app does not call the Swagger page.
- Live `GET /api/docs-json` returned HTTP 200. The spec validates as OpenAPI 3.0.0, 160 paths, 81,532 bytes; its SHA-256 matches the stored baseline, so the dry-run monitor detected **no contract changes**.
- The live spec contains the login, inspector dashboard, job checklist, batch-save, photo-upload, document-list/download and reports operations used by the app. The documented `LoginDto` requires `email` and `password`.
- Live behavior checks returned: `GET /api/v1/health` → 200; unauthenticated inspector dashboard and document-list reads → 401; empty login body → 400; unknown API route → 404. These confirm health, authentication enforcement and request validation without using credentials.

### Tests run for this follow-up

| Check | Command | Result |
|---|---|---|
| API URL unit checks + live reachability/route behavior | `npm run check:connection` | **13 passed, 0 failed, 4 skipped**; skips require test credentials. |
| Inspector assignment policy | `npm run check:assignments` | **17 passed, 0 failed**. |
| Live Swagger contract and baseline comparison | `npm run api:monitor:dry` | HTTP 200; valid 160-path spec; baseline hash unchanged; no files written. |
| Expo package compatibility | `npx expo install --check` | Passed; dependencies are up to date. |
| Android, iOS and web bundle | `npx expo export --platform all --output-dir .expo/backend-integration-validation-final` | Passed for Android and iOS; web export completed. |
| Project JavaScript syntax | Babel parse check | **41 files parsed, 0 errors**. |
| Secure token storage | Mocked native/web storage check | Passed for SecureStore save/clear, legacy-token migration, and web fallback. |
| TypeScript | — | Not applicable: this JavaScript project has no TypeScript configuration. |

### Still requires an inspector account / actual assigned inspection

No login credentials were supplied. Therefore successful sign-in, real assigned records, document rendering, checklist reads/writes, photo uploads, submissions, and reviewer/admin visibility of saved changes were **not** exercised end-to-end. The live 401 checks prove protected routes require authentication; they do not prove the authenticated workflows. To complete those checks, run the app against this API from a reachable development device and test with an authorized inspector account and an assigned job.

No backend or Wi-Fi change was made. The live API was reachable from this environment during the follow-up checks; a physical phone must still be able to reach `192.168.1.44:4000` on its network.

---

## 11. Closed-inspection checklist access fix (2026-10-24)

- Inspection details now distinguishes the read action from the edit/start gate: an assigned job whose backend status is `closed` exposes **View Checklist** even though `canInspect` is false. Opening the screen still verifies the inspector's assignment against the mobile dashboard before fetching the existing checklist.
- The checklist is read-only when the job lifecycle or the checklist response locks it. Saved answers and remarks remain visible; item details/photo evidence can be opened for viewing, while grades, remark inputs, photo uploads, part saves, edits and submission remain unavailable. Part tabs can be browsed in this mode.
- Mutation safeguards also live in `InspectionContext`, so callers cannot change grades/remarks, upload photos, retry queued writes, save parts or submit a closed checklist by bypassing the disabled UI. The job is not reopened or modified.
- `mapJobToShip` now retains the backend inspection status for lifecycle decisions; checklist metadata continues to come from the assigned-checklist API.
- `npm run check:checklist-lifecycle` covers `open`, `in_progress`, `closed`, backend-locked inspections and returned inspections. Result: **5 passed, 0 failed**. Assignment policy remains **17 passed, 0 failed**, and `npx expo export --platform android` passed.
- **Backend limitation:** this workspace contains no backend source. The live OpenAPI spec documents the authenticated checklist-read and response-write operations, but no inspector test credentials/assigned job were supplied to verify how the live backend treats a closed job. The client continues to require authentication and an active inspector assignment; if the checklist GET itself returns a server-side 403 for closed jobs, the backend must separately permit authorized reads while continuing to reject writes. Do not weaken the assignment or write authorization to work around that response.
