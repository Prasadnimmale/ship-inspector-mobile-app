
# SHIP — Backend API Inventory & Integration Map

> Persistent inventory for the **NavisAssure Vessel Assurance Platform API**.
> This file is the baseline for every future review. Do **not** put passwords, tokens or secrets in it.

| | |
|---|---|
| **Last checked** | 2026-10-30T07:22:02.695Z (auto monitor) |
| **Backend base URL** | `http://192.168.1.44:4000` |
| **API prefix** | `/api/v1` |
| **Swagger UI** | `http://192.168.1.44:4000/api/docs` |
| **OpenAPI JSON** | `http://192.168.1.44:4000/api/docs-json` |
| **Spec snapshot (working)** | `api-baseline/openapi.json` — spec-valid normalized copy |
| **Spec snapshot (raw)** | `api-baseline/openapi.raw-from-server.json` — verbatim server bytes |
| **Raw SHA-256** | `08668ca0570284cadf61ec2ca0076555e320cdde6e94e73c86388567833d9806` |
| **Working SHA-256** | `77ae230f1d3662a7b75900be90b911028dc3bb1fce9bf39dbec625107725f22a` |
| **Spec title / version** | *NavisAssure - Vessel Assurance Platform API* · `1.0.0` · OpenAPI `3.0.0` |
| **Scale** | **175 paths · 191 operations · 96 unique operations** |
| **Auth scheme** | `bearer` — HTTP Bearer JWT (`Authorization: Bearer <token>`) |
| **Response envelope** | `{ success, data, timestamp }` (login returns `201`, POSTs `201`) |
| **Mobile app checked** | `services/api.js` (35 KB) + 19 screens + navigation |

---

<!-- MONITOR:BEGIN -->

## Automated monitoring status

_This block is maintained by `scripts/api-monitor.cjs`. Do not edit it by hand._
_The header table above is also refreshed by the monitor. The detailed sections
below were written during the last manual review and may lag the live spec._

| | |
|---|---|
| Last successful check | 2026-10-30T07:22:02.695Z |
| Spec URL | `http://192.168.1.44:4000/api/docs-json` |
| Raw baseline SHA-256 | `08668ca0570284cadf61ec2ca0076555e320cdde6e94e73c86388567833d9806` |
| Working SHA-256 | `77ae230f1d3662a7b75900be90b911028dc3bb1fce9bf39dbec625107725f22a` |
| Paths / operations | 175 / 191 |
| Unique operations | 96 |
| Last change id | `869141239609d8f4` |
| Changes in last check | 13 |

### Latest detected changes

- `ADDITIVE` **endpoint.added** `POST /api/v1/checklists/response` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/checklists/upload` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/photo` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/upload` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/uploadInspectionPhoto` - new endpoint
- `ADDITIVE` **schema.property.added** `SaveInspectionResponseDto.evidencePhotos` - new property
- `ADDITIVE` **schema.property.added** `SaveInspectionResponseDto.photos` - new property
- `ADDITIVE` **schema.property.added** `SaveInspectionResponseDto.reviewerNotes` - new property
- `ADDITIVE` **schema.property.added** `SaveInspectionResponseDto.reviewerPhotos` - new property
- `ADDITIVE` **schema.property.added** `SaveInspectionResponseDto.reviewerPhotosJson` - new property
- `BREAKING` **requestBody.changed** `POST /api/v1/findings/{id}/verify` - request body schema changed
- `BREAKING` **requestBody.changed** `POST /api/v1/findings/verifyFindingClosure/{id}` - request body schema changed
- `BREAKING` **schema.property.changed** `SaveInspectionResponseDto.evidencePhotosJson` - definition changed

> Normalisation applied to the working copy: removed bearer.name, bearer.in (apiKey-only keys on an http security scheme). The raw capture is unchanged.

Full history: `api-baseline/monitor/CHANGELOG.md` - latest report: `api-baseline/monitor/latest-report.md`

<!-- MONITOR:END -->

---

## 2026-10-23 integration status (read this before the historical sections)

The app is now **fully backend-driven**; no mock/demo data remains in
`services/ components/ screens/ navigation/`. The authoritative runtime map is
the table in §5, with these corrections:

- The **assignment authority is `GET /api/v1/mobile/inspector/dashboard`**
  (read through `services/inspectionAccess.js`). `GET /api/v1/assignments`
  answers **403 for the inspector role** and is not used.
- Checklist loading/saving uses the **`/mobile/inspector/*`** endpoints, not the
  generic `/checklists/*` routes.
- Document verification uses `GET /documents/list`, `GET /documents/{id}`,
  `POST /documents/{id}/reviews`, `GET /documents/{id}/download` and
  `GET /vessels/{id}/activity`.
- `PhotoEvidenceScreen` uploads real photos via
  `POST /mobile/inspector/upload-photo`; it is **not** local-only.
- Reports are read from `GET /reports`; there is no report submission endpoint.
- §8 (proposals) and §13 (recommended next actions) are **historical**: the
  migrations they describe have since been completed. §12.6 is superseded.

See `INTEGRATION_REPORT.md` for the current screen-by-screen verification and
the tests that were actually run.

---

## 1. Access status

| Check | Result |
|---|---|
| Swagger UI `GET /api/docs` | ✅ reachable (HTML) |
| OpenAPI JSON `GET /api/docs-json` | ✅ reachable — 74,518 bytes, valid JSON |
| Credentialed login `POST /api/v1/auth` | ✅ HTTP **201**, returns `{ accessToken, user }` |
| `GET /health` (no auth) | ✅ 200 — `{ status, api{status,environment,port}, database{status,type,latencyMs} }` |
| Authenticated reads | ✅ all 18 probed endpoints returned 200 (see §11) |

Access was fully successful. No guessing was required for any endpoint below.

---

## 2. How this inventory was produced (and its limits)

**Produced by:**
1. Downloading the live OpenAPI JSON to `api-baseline/openapi.json`.
2. Parsing it into unique operations grouped by `operationId` (78 at the time of this review).
3. Scanning the app source for every API path literal — all calls are centralised in `services/api.js`.
4. Live-probing 18 read-only endpoints with a real Bearer token.
5. Dumping the **real** response field names for the app-relevant endpoints (no invented fields).

**Limits — read before trusting any "new/changed" claim:**

- ⚠️ **No previous inventory existed in this project.** `API_INVENTORY.md` did not exist; only `README.md`. So at the time of this first review I **could not** state that any endpoint was "new", "changed" or "removed". *This file is the very first baseline*; the automated monitor now supplies real deltas (§10).
- ⚠️ **The web admin panel source is not in this workspace.** The project is React Native + Expo only (`assets/ components/ hooks/ navigation/ screens/ services/`, no web folder). Admin-side recommendations below name **endpoints and modules**, not web files.
- ⚠️ The Swagger `required` flags are unreliable in at least one place (`GET /audit-logs` marks all five filter params required, yet it answers 200 with none — see §12).
- ⚠️ **Counts in these long-form sections are from the last manual review** and will lag the live spec. The monitoring block at the top of this file is always current.

---

## 3. Structural finding: every endpoint exists on two paths

The spec exposed **144 paths but only 78 handlers** at the time of this review. Almost every operation has **two aliases** — a legacy "verb" path and a RESTful path — served by the same controller method:

```
GET  /api/v1/assignments  ≡  GET  /api/v1/assignments/getAllAssignments
GET  /api/v1/dashboard    ≡  GET  /api/v1/dashboard/stats
GET  /api/v1/documents    ≡  GET  /api/v1/documents/list
POST /api/v1/auth         ≡  POST /api/v1/auth/login
POST /api/v1/notifications/{id}/read ≡ POST /api/v1/notifications/markNotificationAsRead/{id}
```

**Implication:** the unique operations are the real surface. The app currently mixes both styles
(`/documents/list` legacy vs `/documents/{id}/reviews` RESTful). **Do not rewrite working calls** — but
standardise on the RESTful form for *new* code (low-priority cleanup, §13).

---

## 4. Status legend

| Mark | Meaning |
|---|---|
| ✅ **Used** | Wired into a screen and working in the app today |
| 🟨 **Client ready** | Function exists in `services/api.js` but no screen calls it |
| ⬜ **Not integrated** | No client code; endpoint available for future use |
| 🔒 **Web/admin** | Intended for the web admin panel (or admin role) |
| 📱 **Mobile candidate** | Recommended for the mobile inspector/reviewer app |

---

## 5. Current mobile integration (what already works)

The inspector flow is fully backend-driven. `services/mobileApi.js` wraps the
mobile inspector endpoints and `services/checklistModel.js` normalises their
(unpublished) response payloads; no checklist, question, vessel or answer is
defined in the app.

| # | Method + path | Client function | Screen(s) | Status |
|---|---|---|---|---|
| 1 | `POST /api/v1/auth/login` | `loginApi` | `LoginScreen` | ✅ |
| 2 | `POST /api/v1/auth/logout` | `logoutApi` | `InspectionContext.signOut` | ✅ |
| 3 | `GET /api/v1/auth/profile` | `fetchProfileApi` | session restore, `EditProfileScreen` | ✅ |
| 4 | `GET /api/v1/dashboard/stats` | `fetchDashboardStatsApi` | `DashboardScreen` | ✅ |
| 5 | `GET /api/v1/assignments?assignedUserId=<me>&status=active` | *(not used — 403 for inspectors)* | — | ❌ not used |
| 6 | `GET /api/v1/mobile/inspector/dashboard` | `fetchInspectorDashboardApi` via `fetchAssignedInspectionsApi` | `CategoriesScreen`, `DashboardScreen`, checklist/submit gate | ✅ (assignment authority) |
| 7 | `GET /api/v1/mobile/inspector/jobs/{jobId}` | `fetchInspectorJobApi` | `InspectionDetailsScreen` | ✅ |
| 8 | `GET /api/v1/mobile/inspector/jobs/{jobId}/checklist` | `fetchInspectorChecklistApi` | `SectionChecklistScreen`, `ReviewSubmitScreen` | ✅ |
| 9 | `POST /api/v1/mobile/inspector/save-response` | `saveInspectionResponseApi` | `ChecklistItem`, `RemarksScreen`, `PhotoEvidenceScreen` | ✅ |
| 10 | `POST /api/v1/mobile/inspector/batch-save-responses` | `batchSaveInspectionResponsesApi` | Part-A / Part-B save confirmation and pending-answer retry (`flushPending`) | ✅ |
| 11 | `POST /api/v1/mobile/inspector/upload-photo` | `uploadInspectionPhotoApi` | `PhotoEvidenceScreen` | ✅ |
| 12 | `POST /api/v1/mobile/inspector/jobs/{jobId}/submit` | `submitInspectionApi` | `ReviewSubmitScreen` | ✅ |
| 13 | `GET /api/v1/reports` | `fetchReportsApi` | `StatusScreen` (Reports) | ✅ |
| 14 | `GET /api/v1/documents/list` | `fetchDocumentsApi` | `InspectionDetailsScreen`, `DocumentVerificationScreen` | ✅ |
| 15 | `GET /api/v1/documents/{id}` | `fetchDocumentApi` | `DocumentReviewScreen` | ✅ |
| 16 | `POST /api/v1/documents/{id}/reviews` | `reviewDocumentApi` | `DocumentReviewScreen` | ✅ |
| 17 | `GET /api/v1/documents/{id}/download` | `downloadDocumentFileApi` | `components/DocumentPreview.js` | ✅ |
| 18 | `GET /api/v1/vessels/{id}/activity` | `fetchVesselActivityApi` | `DocumentReviewScreen` (audit trail) | ✅ |

Notes:

- The documented `GET /documents/{id}/download` operation requires bearer
  authentication and accepts the optional `version` query, but OpenAPI does not
  publish a 200 response media type or schema. The mobile downloader reads the
  response as binary, checks HTTP 200, `Content-Type`, `Content-Length` and the
  detected file signature, then previews images from a verified local URI.
  Preview type is taken from the downloaded bytes rather than relying only on
  document metadata; PDFs continue through the platform's document-opening
  flow. End-to-end file verification requires an authenticated inspector and
  real uploaded documents.
- The mobile endpoints publish **request** bodies in OpenAPI
  (`SaveInspectionResponseDto`, `BatchSaveInspectionResponseDto`) but **no
  response schema**. `services/checklistModel.js` therefore reads the fields the
  backend really uses (`requirementText`, `guidanceNotes`, `orderIndex`,
  `partType`, `checklistSnapshotJson`, …) without inventing values.
- One job can carry more than one checklist assignment (Part A / Part B). Each
  normalised item keeps its own `assignmentId`, so answers are saved against the
  correct checklist assignment.
- The backend has no separate Part-A or Part-B completion endpoint. The app
  confirms each part with `POST /mobile/inspector/batch-save-responses`, using
  the documented `responses` DTO, and opens the next step only after the API
  request succeeds. The preview reloads saved answers from the job checklist
  endpoint; edit actions return to the requested part without changing the job
  or vessel identifiers.
- **Personnel assignment is the access authority.** The inspector-scoped mobile dashboard is the
  authority for "may this inspector see this job?". My Inspections, the Home
  shortcuts, checklist loading and submission all require an active
  `assignedRole=inspector` assignment for the signed-in user and that exact
  `inspectionJobId` (`services/inspectionAccess.js`). A job ID is also rejected
  when its assignment names a different vessel. Reviewer assignments are not
  treated as inspector work.
- Stage and status are displayed separately: `stage` says where the inspection
  is, `status` carries submission/review state (`under_review`, `returned`,
  `approved`, ...). Neither is inferred from the assignment row.
- Review is in-app (`ReviewSubmitScreen`). There is no `Linking.openURL`,
  web-view or browser navigation anywhere in the app.
- Document verification remains on its own screens
  (`DocumentVerificationScreen` / `DocumentReviewScreen`); the checklist does
  not duplicate document previews.

**Key gap:** the mobile app now fails closed unless the assignment API confirms
the job, but that is still client-side enforcement. The backend source is not in
this workspace, so server-side authorization could not be inspected or changed.
The mobile endpoints must independently reject a job/checklist/submit request
when the JWT's user has no active assignment for that job. The live response
shapes also remain unpublished; verifying them end-to-end needs an inspector
test account.

---

## 6. Full endpoint inventory (unique operations at last manual review)

### 6.1 Authentication — 3 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `POST /api/v1/auth` | Login with email + password → JWT | public | ✅ | `LoginScreen` | login |
| `POST /api/v1/auth/logout` | Logout, records session closure | ✔ | ✅ | `ProfileScreen` sign-out | — |
| `GET /api/v1/auth/profile` | Current authenticated user profile | ✔ | ✅ | session restore, `EditProfileScreen` | — |

`LoginDto` required: `email`, `password`.
Profile returns: `id, email, fullName, phone, isActive, roleId, aadhar*, address, city, state, pincode, country, createdAt, updatedAt` (+ `role` when nested).

### 6.2 Users — 16 operations 🔒 mostly admin

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/users` | List users; `page, limit, search, role, isActive` | ✔ | ⬜ | — | 🔒 user management |
| `POST /api/v1/users` | Create platform user (`201/409`) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/users/{id}` | User details by ID | ✔ | ⬜ | own profile uses `/auth/profile` | 🔒 |
| `PUT /api/v1/users/{id}` | Update profile + role assignment | ✔ | ✅ | `EditProfileScreen` ⚠️ see §12.1 | 🔒 |
| `PATCH /api/v1/users/{id}/reset-password` | Reset a user password | ✔ | ✅ | `ChangePasswordScreen` | 🔒 |
| `PATCH /api/v1/users/{id}/status` | Activate/deactivate user | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/users/aadhar/{filename}` | Download owner Aadhaar image | ✔ | ⬜ | — | 🔒 |
| `POST /api/v1/users/assignScreensToRole` | Assign screens to a role | ✔ | ⬜ | — | 🔒 RBAC |
| `GET /api/v1/users/menus` | **Dynamic menus permitted for the caller's role** | ✔ | ⬜ | 📱 **see §8.1** | 🔒 |
| `GET /api/v1/users/roles` | Roles + permissions + screens | ✔ | ⬜ | role display | 🔒 |
| `POST /api/v1/users/roles` | Create custom role | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/users/screens` | Registered screens/components | ✔ | ⬜ | — | 🔒 |
| `POST /api/v1/users/screens` | Register a new screen | ✔ | ⬜ | — | 🔒 |
| `PUT /api/v1/users/screens/{id}` | Update screen/component | ✔ | ⬜ | — | 🔒 |
| `PATCH /api/v1/users/screens/{id}/status` | Toggle screen active | ✔ | ⬜ | — | 🔒 |
| `POST /api/v1/users/uploadAadhar` | Upload owner Aadhaar document | ✔ | ⬜ | — | 🔒 |

`GET /users` returns `{ items[], total, page, limit, totalPages }`. `GET /users/menus` returns 14 rows
`{ id, screenKey, title, routePath, icon, module, description, orderIndex, isActive }` — `icon` is an
**Ant Design** identifier, i.e. built for the web panel.

### 6.3 Vessels — 6 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/vessels` | Vessels accessible to caller | ✔ | ✅ | `DashboardScreen` | 🔒 |
| `POST /api/v1/vessels` | Register vessel (Admin/Super Admin only) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/vessels/{id}` | Vessel by ID (record-level authz) | ✔ | ⬜ | 📱 vessel detail | 🔒 |
| `PUT /api/v1/vessels/{id}` | Update vessel details | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/vessels/{id}/activity` | Vessel audit trail / activity | ✔ | ✅ | `DocumentReviewScreen` | 🔒 |
| `GET /api/v1/vessels/{id}/workflow` | Vessel workflow timeline + job statuses | ✔ | ⬜ | 📱 **see §8.3** | 🔒 |

### 6.4 Inspection Jobs — 6 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/jobs` | All jobs; `vesselId, stage, status` | ✔ | 🟨 client ready | 📱 **see §8.2** | 🔒 |
| `POST /api/v1/jobs` | Create job + assign inspector & reviewer (Admin) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/jobs/{id}` | Complete job details | ✔ | ⬜ | 📱 **see §8.3** | 🔒 |
| `POST /api/v1/jobs/{id}/close` | Final closure + release certificate | ✔ | ⬜ | — | 🔒 |
| `POST /api/v1/jobs/{id}/review-decision` | Accept or return inspection (Reviewer only) | ✔ | ⬜ | 📱 **see §8.5** | 🔒 |
| `GET /api/v1/jobs/{id}/timeline` | Workflow timeline + work-item table | ✔ | ⬜ | 📱 | 🔒 |

`GET /jobs` (4 rows) returns embedded `vessel{}`, `primaryInspector{}`, `reviewer{}`, `project`,
`findings[]`, `documents[]`.
`GET /jobs/{id}` adds `assignments[]` (7), **`checklistAssignments[]` (3)** (each with `template{}` and
`checklistSnapshotJson`), `reviewActions[]`, `approvals[]`, `reports[]`, `closedByUser`.

### 6.5 Checklists — 8 operations 📱 high value

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/checklists/templates` | Approved templates | ✔ | ⬜ | 📱 | 🔒 |
| `POST /api/v1/checklists/templates` | Create template (Admin only) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/checklists/templates/{id}` | Template + **sections + items** | ✔ | ⬜ | 📱 | 🔒 |
| `POST /api/v1/checklists/assign` | Assign template to job (Admin only) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/checklists/job/{jobId}` | Assigned checklist + sections + items + **responses** | ✔ | ⬜ | 📱 **see §8.4** | 🔒 |
| `POST /api/v1/checklists/responses` | Record grade/observation/reading/photos | ✔ | ⬜ | 📱 **see §8.4** | — |
| `POST /api/v1/checklists/responses/batch` | Batch-save responses | ✔ | ⬜ | 📱 **see §8.4** | — |
| `POST /api/v1/checklists/job/{jobId}/submit` | Submit completed inspection for review | ✔ | ⬜ | 📱 **see §8.5** | — |

`GET /checklists/templates/{id}` shape (verified live):

```
template { id, code, title, partType, vesselType, version, description, isApproved, isActive,
           sections[ { id, templateId, title, orderIndex,
                       items[ { id, sectionId, itemCode, requirementText, guidanceNotes,
                                orderIndex, isMandatory } ] } ] }
```

`SaveInspectionResponseDto` required `[assignmentId, checklistItemId, grade]`;
`grade` enum **`["RED","AMBER","GREEN","NA"]`**; optional `observationNotes`, `measurementReading`,
`evidencePhotosJson`.
`BatchSaveInspectionResponseDto` required `[responses]`.

### 6.6 Findings — 9 operations 📱

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `POST /api/v1/findings` | Create an inspection finding | ✔ | ⬜ | 📱 derive from FAIL/RED items | 🔒 |
| `GET /api/v1/findings/{id}` | Finding + evidence + extension requests | ✔ | ⬜ | 📱 | 🔒 |
| `POST /api/v1/findings/{id}/evidence` | Upload rectification photo/document | ✔ | ⬜ | 📱 `PhotoEvidenceScreen` | — |
| `POST /api/v1/findings/{id}/extension-requests` | Request deadline extension | ✔ | ⬜ | 📱 | 🔒 |
| `POST /api/v1/findings/{id}/responses` | Vessel-owner response | ✔ | ⬜ | (owner role) | 🔒 |
| `POST /api/v1/findings/{id}/verify` | Verify evidence / return (Reviewer only) | ✔ | ⬜ | 📱 `ReviewSubmitScreen` | 🔒 |
| `GET /api/v1/findings/evidence/{evidenceId}/download` | Secure evidence download | ✔ | ⬜ | 📱 | 🔒 |
| `GET /api/v1/findings/job/{jobId}` | Findings + overdue indicators | ✔ | ⬜ | 📱 `InspectionDetailsScreen` | 🔒 |
| `POST /api/v1/findings/resolveFindingExtension/{id}` | Approve/reject extension (Reviewer/Admin) | ✔ | ⬜ | 📱 | 🔒 |

`CreateFindingDto` required `[inspectionJobId, findingCode, description, severity, recommendedAction, dueDate]`;
`severity` enum **`["CRITICAL","HIGH","MEDIUM","LOW"]`**.
`VerifyFindingDto` required `[status, verificationNotes]`;
`status` enum **`["VERIFIED","CLOSED","RETURNED_FOR_CORRECTION"]`**.

### 6.7 Documents — 8 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `POST /api/v1/documents` | Upload vessel certificate/document | ✔ | ⬜ | 📱 **see §8.6** | 🔒 |
| `GET /api/v1/documents` | Fleet documents + version/review history | ✔ | ✅ | `DocumentVerificationScreen` | 🔒 |
| `GET /api/v1/documents/{id}` | Document + version history + reviews | ✔ | ✅ | `DocumentReviewScreen` | 🔒 |
| `GET /api/v1/documents/{id}/download` | Secure authorized download | ✔ | ✅ | `DocumentPreview` | 🔒 |
| `POST /api/v1/documents/{id}/reupload` | Corrected re-upload (new version) | ✔ | ⬜ | 📱 **see §8.6** | 🔒 |
| `POST /api/v1/documents/{id}/reviews` | Accept or return (**mandatory reason**) | ✔ | ✅ | `DocumentReviewScreen` | 🔒 |
| `GET /api/v1/documents/job/{jobId}` | Documents + verification state for a job | ✔ | ⬜ | 📱 job-scoped documents | 🔒 |
| `POST /api/v1/documents/requirements` | Add requirement to job (Admin only) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/documents/requirements/{jobId}` | Mandatory/optional certificate requirements | ✔ | ⬜ | 📱 pre-upload checklist | 🔒 |

`UploadDocumentDto` required `[vesselId, title, documentType]`; `documentType` enum:
`registry_certificate, class_certificate, safety_equipment_certificate, iopp_certificate, ism_smc,
crew_manifest, load_line_certificate, insurance_p_and_i, other`.
`ReviewDocumentDto` required `[decision]`; decision enum **`["accepted","returned"]`** ⚠️ see §12.4.

### 6.8 Assignments & reassignment — 8 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/assignments` | List assignments; `vesselId, assignedUserId, status` | ✔ | ⬜ | 📱 "my inspections" | 🔒 |
| `POST /api/v1/assignments` | Create initial role assignment (Admin only) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/assignments/job/{jobId}` | Active assignments + history timeline | ✔ | ⬜ | 📱 job detail | 🔒 |
| `POST /api/v1/assignments/reassign` | Reassign w/ mandatory reason (Admin only) | ✔ | ⬜ | — | 🔒 |
| `POST /api/v1/assignments/requests` | Request reassignment (Reviewer/Inspector) | ✔ | ⬜ | 📱 | 🔒 |
| `GET /api/v1/assignments/requests` | Get reassignment requests (`jobId`) | ✔ | ⬜ | 📱 | 🔒 |
| `POST /api/v1/assignments/requests/{id}/resolve` | Approve/reject request (Admin only) | ✔ | ⬜ | — | 🔒 |
| `POST /api/v1/assignments/vessel-assign` | Assign inspector+reviewer with Part A/B checklists | ✔ | ⬜ | — | 🔒 |

`assignedRole` / `targetRole` enum `["inspector","reviewer"]`;
`assignmentScope` enum `["full_cycle","document_verification","checklist_inspection","reinspection"]`.

### 6.9 Reports — 2 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/reports` | Generated assurance reports (`jobId`) | ✔ | ✅ | `StatusScreen` Reports tab | 🔒 |
| `GET /api/v1/reports/{id}` | Report details | ✔ | ⬜ | 📱 | 🔒 |

**Current data:** `GET /reports` → `data: []` (empty). Reports are generated by closing/approving a job
(`POST /jobs/{id}/close`). Until a job is closed there is nothing to list.
⚠️ There is **no** `POST /reports` — `submitReportApi()` correctly throws `NOT_IMPLEMENTED`.

### 6.10 Dashboard — 1 operation

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/dashboard` | Role-specific metrics, overdue alerts, team workload | ✔ | ✅ | `DashboardScreen` | 🔒 |

Returns `{ role, summary{ totalVessels, activeJobs, pendingReviews, pendingDocuments, overdueFindingsCount, pendingReassignments }, overdueFindings[], workload[{ name, role, count }] }`.

### 6.11 Notifications — 3 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/notifications` | Caller's in-app notifications | ✔ | ✅ | `NotificationsScreen`, `ProfileScreen` | 🔒 |
| `POST /api/v1/notifications/{id}/read` | Mark one read | ✔ | ✅ | `NotificationsScreen` | 🔒 |
| `POST /api/v1/notifications/read-all` | Mark all read | ✔ | ✅ | `NotificationsScreen` | 🔒 |

⚠️ No **create** notification endpoint — notifications are generated server-side by workflow events.

### 6.12 Projects — 3 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/projects` | All projects (`vesselId`) | ✔ | ⬜ | 📱 optional grouping | 🔒 |
| `POST /api/v1/projects` | Create project (Admin only) | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/projects/{id}` | Project by ID | ✔ | ⬜ | — | 🔒 |

### 6.13 Audit logs, settings, health — 4 operations

| Method + path | Purpose | Auth | Status | Mobile | Web |
|---|---|---|---|---|---|
| `GET /api/v1/audit-logs` | Append-only audit trail | ✔ | ⬜ | 📱 optional | 🔒 |
| `GET /api/v1/settings` | All system settings | ✔ | ⬜ | — | 🔒 |
| `PUT /api/v1/settings` | Update a setting | ✔ | ⬜ | — | 🔒 |
| `GET /api/v1/health` | API + DB health | **public** | ✅ | `HelpSupportScreen` probe | 🔒 monitoring |

`GET /audit-logs` returns `{ items[{ id, actorUserId, actorName, actorRole, actionType, entityType,
entityId, vesselId, inspectionJobId, previousStatus, newStatus, assignmentId, reason, versionId,
correlationId, ipAddress, userAgent, metadataJson, createdAt }], total }`.

---

## 7. Request-body DTOs (from the spec, verbatim)

Only bodies the app would ever send. `required` fields listed.

| DTO | Required | Notable fields / enums |
|---|---|---|
| `LoginDto` | `email, password` | — |
| `UpdateUserDto` | — | `fullName, phone, roleId, isActive, aadhar*, address, city, state, pincode, country` |
| `ResetPasswordDto` | `newPassword` | min 8 chars |
| `SaveInspectionResponseDto` | `assignmentId, checklistItemId, grade` | `grade ∈ RED/AMBER/GREEN/NA`, `observationNotes, measurementReading, evidencePhotosJson` |
| `BatchSaveInspectionResponseDto` | `responses` | array |
| `CreateFindingDto` | `inspectionJobId, findingCode, description, severity, recommendedAction, dueDate` | `severity ∈ CRITICAL/HIGH/MEDIUM/LOW` |
| `UploadFindingEvidenceDto` | — | `evidenceNotes` |
| `CreateExtensionRequestDto` | `requestedDays, reason` | — |
| `ResolveExtensionRequestDto` | `approved` | `reviewerNotes` |
| `VerifyFindingDto` | `status, verificationNotes` | `status ∈ VERIFIED/CLOSED/RETURNED_FOR_CORRECTION` |
| `ReviewDocumentDto` | `decision` | `decision ∈ accepted/returned`, `comments` |
| `UploadDocumentDto` | `vesselId, title, documentType` | `inspectionJobId, requirementId, expiryDate, uploadNotes` |
| `ReuploadDocumentDto` | — | `expiryDate, uploadNotes` |
| `CreateDocumentRequirementDto` | `inspectionJobId, documentType, title` | `isMandatory` |
| `ReviewInspectionDecisionDto` | `decision, explanation` | `decision ∈ accept/return` |
| `FinalClosureDto` | `closureNotes` | — |
| `CreateInspectionJobDto` | `jobCode, title, vesselId, primaryInspectorId, reviewerId` | `projectId, templateId, targetDueDate, assignmentReason` |
| `CreateVesselDto` | `imoNumber, name, vesselType, flagState` | `grossTonnage, deadweightTonnage, yearBuilt, classificationSociety, ownerId` |
| `CreateProjectDto` | `vesselId, title` | `targetStartDate, targetEndDate` |
| `AssignVesselPersonnelDto` | `vesselId, primaryInspectorId, reviewerId, reason` | `inspectionJobId, partBTemplateId, assignmentScope` |
| `CreateAssignmentDto` | `vesselId, inspectionJobId, assignedUserId, assignedRole, reason` | `assignmentScope` |
| `ReassignDto` | `inspectionJobId, assignedRole, newUserId, reason` | `assignmentScope` |
| `CreateReassignmentRequestDto` | `inspectionJobId, targetRole, reason` | `proposedAssigneeId` |
| `ResolveReassignmentRequestDto` | `approved` | `adminResponseNotes, newUserId` |
| `AssignChecklistDto` | `inspectionJobId, templateId` | — |
| `CreateUserDto` | `email, password, fullName` | `roleId, roleSlug, aadhar*, address…` |
| `CreateRoleDto` | `name, description` | `permissionIds, screenIds` |
| `CreateScreenDto` | `screenKey, title, routePath` | `icon (Ant Design), module, orderIndex, isActive` |

---

## 8. Mobile screen-by-screen integration recommendations (HISTORICAL)

> **Superseded.** These were proposals from the first review. The current code
> already loads its checklist, documents, reports and assignments from the
> backend; see §5 and `INTEGRATION_REPORT.md` for the live mapping. The notes
> below are kept only for context.

### 8.1 `ProfileScreen` / navigation — role-driven menus
- **API:** `GET /users/menus`
- **Why:** the backend already returns the screens permitted for the signed-in role (14 rows for admin,
  with `routePath` + `icon`). Today tab visibility is hard-coded; a reviewer and an inspector see the
  same tabs.
- **Caveat:** `icon` values are **Ant Design** names, not Feather — the app must map them. Use `routePath`
  only as a hint; keep the app's own route names.

### 8.2 `CategoriesScreen` (Inspections tab) — assignment-scoped real jobs
- **API:** `GET /assignments?assignedUserId=<me>&status=active` (authority), then
  `GET /mobile/inspector/dashboard` for job rows.
- **Why:** the generic `GET /jobs` listing is **not** scoped to the signed-in
  inspector. Using it as a fallback surfaced jobs belonging to other inspectors,
  and their assigned Part A / Part B checklists. The fallback has been removed.
- **Rule:** keep a job only when an active `assignedRole=inspector` assignment
  belongs to the signed-in user, names that `inspectionJobId`, and (when both are
  known) names the same vessel. Reviewer, revoked and superseded assignments are
  rejected.
- **Files:** `screens/CategoriesScreen.js`, `screens/DashboardScreen.js`,
  `services/inspectionAccess.js`, `services/checklistModel.js`,
  `services/InspectionContext.js`.

### 8.3 `InspectionDetailsScreen` — real job detail
- **APIs:** `GET /jobs/{id}`, `GET /vessels/{id}/workflow`, `GET /assignments/job/{jobId}`,
  `GET /documents/job/{jobId}`, `GET /findings/job/{jobId}`
- **Why:** removes `import { MOCK_DOCUMENTS } from '../services/mockData'` and the local `documents` array;
  gives assignments, checklist assignments, review actions, approvals and reports for the job.
- **Files:** `screens/InspectionDetailsScreen.js`.

### 8.4 `ChecklistScreen` / `SectionChecklistScreen` / `RemarksScreen` / `PhotoEvidenceScreen`
- **APIs:** `GET /checklists/job/{jobId}` (sections + items + existing responses),
  `POST /checklists/responses`, `POST /checklists/responses/batch`
- **Why:** the whole checklist is currently local-only state seeded from `mockData.ALL_ITEMS`. The real
  item identity is `checklistItemId`, and the real grade scale is **RED/AMBER/GREEN/NA** — the app
  currently uses `PASS`/`FAIL`.
- **Note:** `POST /checklists/responses` requires `assignmentId` — obtain it from `GET /jobs/{id}.assignments[]`.
- **Files:** `services/InspectionContext.js`, `screens/ChecklistScreen.js`, `screens/SectionChecklistScreen.js`,
  `screens/RemarksScreen.js`, `screens/PhotoEvidenceScreen.js`, `components/ChecklistItem.js`.

### 8.5 `ReviewSubmitScreen` — real submission & reviewer decisions
- **APIs:** `POST /checklists/job/{jobId}/submit` (inspector submits),
  `POST /jobs/{id}/review-decision` (reviewer accepts/returns)
- **Why:** `submitReportApi()` is a stub today. Submitting the checklist is the real "submit inspection"
  action; the reviewer's accept/return uses `decision ∈ accept/return` + mandatory `explanation`.
- **Files:** `services/api.js` (replace the stub), `screens/ReviewSubmitScreen.js`.

### 8.6 `DocumentVerificationScreen` / `DocumentReviewScreen` — upload & re-upload
- **APIs:** `POST /documents` (new certificate), `POST /documents/{id}/reupload` (correct a returned doc),
  `GET /documents/requirements/{jobId}`
- **Why:** the module can already **view and review** documents but cannot **upload**. An inspector who is
  asked to correct a document has no way to do it in-app.
- **Files:** `services/api.js`, `screens/DocumentReviewScreen.js`, `components/DocumentPreview.js`.

### 8.7 `DashboardScreen` — findings & overdue
- **APIs:** `GET /findings/job/{jobId}`, `GET /jobs/{id}/timeline`
- **Why:** dashboard already shows `overdueFindingsCount`; tapping it should open real findings, not a
  static list.

### 8.8 Reports tab (`StatusScreen`)
- **APIs:** `GET /reports`, `GET /reports/{id}`
- **Why:** currently mock. Caveat: returns `[]` until a job is closed, so an empty state is the normal
  first-run experience.

---

## 9. Web admin panel recommendations

The web panel source is **not in this workspace**, so file-level mapping is impossible. Endpoint groups
that clearly belong to it (all 🔒 above):

- **User & RBAC management:** `users` (16 ops), incl. `roles`, `screens`, `menus`, `assignScreensToRole`, `uploadAadhar`.
- **Vessel registry:** `POST/PUT /vessels`.
- **Projects:** `projects` (3 ops).
- **Job creation & assignment:** `POST /jobs`, `POST /assignments`, `POST /assignments/reassign`,
  `POST /assignments/vessel-assign`, `POST /assignments/requests/{id}/resolve`, `POST /jobs/{id}/close`.
- **Checklist authoring:** `POST /checklists/templates`, `POST /checklists/assign`.
- **Document requirements:** `POST /documents/requirements`.
- **System settings & audit:** `settings` (2 ops), `audit-logs`.

⚠️ Several of these summaries say *"(Admin only)"*, but the spec does **not** encode it as a distinct
security scope beyond `bearer` — the restriction is enforced server-side per role (§12.1).

---

## 10. New / changed / removed APIs

**Now answered automatically.** `scripts/api-monitor.cjs` compares every fetch against the saved baseline
and writes real added / removed / changed rows. See the monitoring block at the top of this file and
`api-baseline/monitor/CHANGELOG.md` for the full history.

For the record: at the time this document was first written there was **no** previous inventory or saved
spec, so no endpoint could be labelled new/changed/removed. The baseline created then is what makes the
deltas below possible.

### First deltas detected by the monitor (2026-10-19)

Baseline `144 paths / 157 ops` → current `156 paths / 170 ops`. All additive, **no breaking changes**.

| Change | Detail | Where it belongs |
|---|---|---|
| **NEW GROUP** `GET /mobile/inspector/dashboard` | Backend now ships mobile-purpose-built endpoints | Mobile: Dashboard |
| `GET /mobile/inspector/jobs/{jobId}` | Job detail incl. checklist + documents in one call | Mobile: My Inspections, Inspection Details |
| `GET /mobile/inspector/jobs/{jobId}/checklist` | Checklist for a job | Mobile: Checklist |
| `GET /mobile/inspector/jobs/{jobId}/documents` | Documents for a job | Mobile: Documents, Document Review |
| `POST /mobile/inspector/save-response`, `batch-save-responses` | Checklist answer persistence | Mobile: Checklist, Remarks |
| `POST /mobile/inspector/upload-photo`, `POST /checklists/upload-photo`, `.../uploadInspectionPhoto` | Photo evidence upload | Mobile: Checklist, Evidence |
| `POST /mobile/inspector/jobs/{jobId}/submit` | Submit the whole inspection | Mobile: Reports / submit |
| `POST /mobile/inspector/documents/{id}/review` | Document verification from mobile | Mobile: Document Review |
| `PUT /findings/{id}` (+ `updateFinding` alias) | Findings are now editable | Mobile: Findings, Evidence |
| `schema UpdateFindingDto` | DTO for the above | - |
| `ReviewDocumentDto.remarks` added | Reviewer can leave remarks | Document Verification |
| `ReviewDocumentDto.decision` became optional | Was required | see §12 |

> These are **contract** changes. Confirm with a live call before building on them.

**Indirect evidence of past change** (from comments already in `services/api.js`, not from a baseline):

| Item | Evidence | Note |
|---|---|---|
| `POST /api/v1/reports` | `submitReportApi()` comment: app previously POSTed to `/reports`; server now answers 404 and the spec exposes only `GET /reports` | Report submission was moved to the checklist submit flow |
| `PUT/PATCH /api/v1/users/*` | Earlier investigation found these 401/403 for an inspector | Spec summary does **not** say "Admin only" — ambiguous (§12.1) |

---

## 11. Live probe results (2026-10-19 06:48 UTC)

All read-only, with a real Bearer token. Token never printed.

| Endpoint | Status | ms | Shape |
|---|---|---|---|
| `GET /health` (public) | 200 | 730 | `{status, api{}, database{}}` |
| `POST /auth` | **201** | 779 | `{success, data{accessToken, user}, timestamp}` |
| `GET /auth/profile` | 200 | 110 | user object |
| `GET /dashboard` | 200 | 74 | `{role, summary, overdueFindings, workload}` |
| `GET /jobs` | 200 | 119 | array(4) |
| `GET /vessels` | 200 | 91 | array(5) |
| `GET /users` | 200 | 128 | `{items(10), total, page, limit, totalPages}` |
| `GET /users/roles` | 200 | 55 | array(5) |
| `GET /users/screens` | 200 | 63 | array(15) |
| `GET /users/menus` | 200 | 74 | array(14) |
| `GET /projects` | 200 | 42 | array(3) |
| `GET /assignments` | 200 | 90 | array(15) |
| `GET /assignments/requests` | 200 | 72 | array(0) |
| `GET /checklists/templates` | 200 | 82 | array(3) |
| `GET /checklists/templates/{id}` | 200 | — | template + sections + items |
| `GET /documents` | 200 | 82 | array(4) |
| `GET /reports` | 200 | 84 | array(0) |
| `GET /notifications` | 200 | 37 | array(0) |
| `GET /settings` | 200 | 39 | array(3) |
| `GET /audit-logs` | 200 | 73 | `{items(50), total}` |

**Everything responded.** No endpoint the app depends on is broken.

---

## 12. Risks & missing information

### 12.1 Are `PUT/PATCH /users/{id}` restricted to admin?
The spec summary for `updateUser` reads *"Update user profile details and role assignment"* with **no
"(Admin only)"**, unlike `createVessel` / `createJob` / `resolveReassignmentRequest` which say so
explicitly. Yet earlier live testing showed these calls failing (401/403) for a non-admin. **Needs backend
clarification:** either the app's "Edit Profile" and "Change Password" are admin-only features, or the
server needs a self-service route (`PUT /users/me`, `PATCH /users/me/password`).

### 12.2 Reject vs Requires Correction cannot be distinguished
`ReviewDocumentDto.decision` is **only** `accepted | returned`, and `VerifyFindingDto.status` has
`RETURNED_FOR_CORRECTION` (findings only). The Document Verification UI's separate "Reject" and "Requires
Correction" buttons therefore cannot produce two different backend states. Either collapse them in the UI,
or request a new enum value.

### 12.3 Document status enum is not published
`GET /documents` returns a `status` string but the spec defines no enum for it. The app's `DOC_STATUS`
map is inferred, not authoritative. Needs the backend to publish the enum (or confirm it in Swagger).

### 12.4 `POST /documents/{id}/reviews` — "mandatory reason"
The summary says *"accept or return with mandatory reason"*, but `ReviewDocumentDto` marks only
`decision` as required; `comments` is optional. Contradiction — confirm whether `comments` is required
when `decision = returned`.

### 12.5 `GET /audit-logs` marks every filter required
`vesselId*, inspectionJobId*, actorUserId*, limit*, offset*` are all flagged required, yet the live call
with **no** parameters returned 200. The spec is wrong here; do not build UI around those "required" flags.

### 12.6 Finding evidence and finding list are not surfaced in the app
`POST /findings/{id}/evidence` exists, but the app does not create or list
findings; the backend derives the Punch List from the submitted checklist.
Checklist photo evidence is uploaded through
`POST /mobile/inspector/upload-photo` and attached to the answer.

### 12.7 Known backend data bug (carry-over)
Document `pacific_voyager_registry_2026.pdf` reports DB `fileSize = 1,048,576` but the stored file is
**104 bytes** (a placeholder PDF). This is a **backend data problem**, not an app bug — the document will
appear corrupt when previewed. Needs re-upload/repair server-side.

### 12.8 Conflict to confirm: "Do not use SVG"
The current integration rules include *"Do not use SVG."* However the project already ships an SVG asset
(`assets/svg/avatar.svg`, wired through `react-native-svg-transformer` in `metro.config.js`) which was
explicitly requested in the previous task. **Please confirm** whether "no SVG" applies only to new API-work
UI, or whether the existing avatar SVG should be reverted to a raster/font approach.

### 12.9 Web panel source missing
Admin-side file mapping cannot be produced from this workspace.

### 12.10 Monitoring limitation
This environment cannot run a scheduled monitor. §14 gives a manual, repeatable alternative.

---

## 13. Recommended next actions (HISTORICAL)

> **Superseded.** Items 1–4 and 7 were completed during the backend
> integration. Items 5–6 (document upload/re-upload, findings) remain genuine
> capability gaps. See `INTEGRATION_REPORT.md` §"Missing / unsupported APIs".
- §12.1 users self-service route or role guard
- §12.2 a real "requires correction" document decision
- §12.3 document `status` enum
- §12.4 required `comments` on return
- §12.5 clean up the `audit-logs` required flags
- §12.7 repair document id 1

---

## 14. Monitoring process

Two ways, both writing to the same baseline.

### Automated (default)

`scripts/api-monitor.cjs` runs every **6 hours** via the Windows Scheduled Task **`SHIP-API-Monitor`**
(plus after each logon if you add that trigger). It fetches, validates, diffs, updates the baseline,
appends to `api-baseline/monitor/CHANGELOG.md`, refreshes the block at the top of this file, and notifies
on meaningful changes. See **`MONITORING.md`** for the full operator guide.

```powershell
npm run api:monitor              # run one check now
npm run api:monitor:dry          # fetch + diff, write nothing
npm run api:monitor:test         # 45-assertion self-test (no backend needed)
npm run api:monitor:install-task # (re)create the 6-hourly task
npm run api:monitor:remove-task  # delete the task
```

Never overwrites a good baseline with a bad spec: unreachable host, HTML instead of JSON, invalid JSON,
an empty document, an obviously truncated spec, and non-2xx responses are all rejected and logged.

### Manual fallback (if the task is unavailable)

```powershell
cd C:\Users\intel\Desktop\shippp
node scripts\api-monitor.cjs --once
```

Then:
1. Read `api-baseline/monitor/latest-report.md`.
2. If it reports no changes, nothing to do.
3. If it reports changes, update **§6** (endpoint inventory), **§8/§9** (screen mapping) and **§10**
   (deltas) by hand — the monitor updates the header and the monitoring block automatically, but the
   long-form sections are still authored by a human.
4. Re-run the live probe (§11) before relying on a new endpoint.

---

## 15. Baseline files

| Path | Contents |
|---|---|
| `api-baseline/openapi.json` | Current OpenAPI spec, **normalized to be spec-valid** (the working baseline) |
| `api-baseline/openapi.raw-from-server.json` | **Verbatim** capture of the server response — the true comparison source |
| `api-baseline/openapi-2026-10-19_121428.json` | Timestamped copy of the very first snapshot |
| `api-baseline/monitor/snapshots/` | One dated raw snapshot per detected change |
| `api-baseline/monitor/state.json` | Last check time, hashes, already-notified change ids |
| `api-baseline/monitor/CHANGELOG.md` | Append-only change history |
| `api-baseline/monitor/latest-report.md` | Human-readable result of the last check |
| `api-baseline/monitor/monitor.log` | Run log (rotated at 2 MB) |
| `API_INVENTORY.md` | This document |

The current raw/working SHA-256 pair is always in the table at the top of this file (kept up to date by
the monitor) and in `api-baseline/monitor/state.json`.

### Normalization applied on 2026-10-19

The server's Swagger output contains a spec violation: the `bearer` security scheme is declared
`type: "http"` but also carries `name: "JWT Authorization"` and `in: "header"`, which the OpenAPI 3.0
schema permits **only** for `type: "apiKey"` (`HTTPSecurityScheme.additionalProperties = false`).
Those two keys are removed from the **working** copy only, on every run. Effect: **none** on meaning —
for an `http`/`bearer` scheme the `name`/`in` keys are ignored by every client. No path, operation,
operationId or schema is otherwise touched.

> **Backend fix (recommended):** this is emitted by the NestJS Swagger config. Wherever
> `.addBearerAuth({ ... })` is called, drop the apiKey-only options so it becomes
> `.addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer')`.
> Until then the raw capture keeps reproducing the violation.

*No credentials, tokens or secrets are stored in this file or in `api-baseline/`.*
