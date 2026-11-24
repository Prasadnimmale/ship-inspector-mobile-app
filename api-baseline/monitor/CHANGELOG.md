# SHIP API change log

Append-only history of backend OpenAPI changes detected by `scripts/api-monitor.cjs`.

## 2026-10-19T07:17:29.945Z  (`c384918c639f9085`)

- Paths: 144 -> 156 | Operations: 157 -> 170
- SHA-256: c0f11339c47325be6e85c9129f431c86cd1538a0de105909d2f7d0a8bd5a58f8
- `ADDITIVE` **endpoint.added** `GET /api/v1/mobile/inspector/dashboard` - new endpoint
- `ADDITIVE` **endpoint.added** `GET /api/v1/mobile/inspector/jobs/{jobId}` - new endpoint
- `ADDITIVE` **endpoint.added** `GET /api/v1/mobile/inspector/jobs/{jobId}/checklist` - new endpoint
- `ADDITIVE` **endpoint.added** `GET /api/v1/mobile/inspector/jobs/{jobId}/documents` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/checklists/upload-photo` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/checklists/uploadInspectionPhoto` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/batch-save-responses` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/documents/{id}/review` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/jobs/{jobId}/submit` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/save-response` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/mobile/inspector/upload-photo` - new endpoint
- `ADDITIVE` **endpoint.added** `PUT /api/v1/findings/{id}` - new endpoint
- `ADDITIVE` **endpoint.added** `PUT /api/v1/findings/updateFinding/{id}` - new endpoint
- `ADDITIVE` **schema.added** `UpdateFindingDto` - new schema
- `ADDITIVE` **schema.property.added** `ReviewDocumentDto.remarks` - new property
- `INFO` **schema.required.removed** `ReviewDocumentDto.decision` - no longer required

## 2026-10-22T07:22:01.849Z  (`118ca95661bbdc3a`)

- Paths: 156 -> 160 | Operations: 170 -> 174
- SHA-256: c18ea3f370dcf586ef670ceffd4800fb0995e9b1667cef65dc4decec186fc51f
- `ADDITIVE` **endpoint.added** `GET /api/v1/documents/{id}/preview` - new endpoint
- `ADDITIVE` **endpoint.added** `GET /api/v1/documents/previewDocument/{id}` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/jobs/{id}/review` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/jobs/reviewJob/{id}` - new endpoint

## 2026-10-26T07:22:02.081Z  (`0b382d290d1a36f7`)

- Paths: 160 -> 163 | Operations: 174 -> 178
- SHA-256: cd108e8ef8773633bd8b9c0132f79a85e5eb951a25156070cc38eff3d0aa7e6f
- `ADDITIVE` **endpoint.added** `DELETE /api/v1/users/deleteScreen/{id}` - new endpoint
- `ADDITIVE` **endpoint.added** `DELETE /api/v1/users/screens/{id}` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/users/reorderScreens` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/users/screens/reorder` - new endpoint
- `ADDITIVE` **schema.property.added** `CreateScreenDto.feature` - new property
- `ADDITIVE` **schema.property.added** `CreateScreenDto.moduleOrder` - new property
- `ADDITIVE` **schema.property.added** `CreateScreenDto.subModule` - new property
- `ADDITIVE` **schema.property.added** `UpdateScreenDto.feature` - new property
- `ADDITIVE` **schema.property.added** `UpdateScreenDto.moduleOrder` - new property
- `ADDITIVE` **schema.property.added** `UpdateScreenDto.subModule` - new property

## 2026-10-26T13:22:01.649Z  (`0629ef0c8c34b571`)

- Paths: 163 -> 170 | Operations: 178 -> 186
- SHA-256: 00c3fe7017f15240cf0cbeb3cf9ce6a6bfe1dba7ea5b4a9c9f0df566ae2240c5
- `ADDITIVE` **endpoint.added** `GET /api/v1/findings` - new endpoint
- `ADDITIVE` **endpoint.added** `GET /api/v1/findings/evidence/{evidenceId}/preview` - new endpoint
- `ADDITIVE` **endpoint.added** `GET /api/v1/findings/getAllFindings` - new endpoint
- `ADDITIVE` **endpoint.added** `GET /api/v1/findings/previewFindingEvidence/{evidenceId}` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/documents/{id}/lock` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/documents/{id}/unlock` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/documents/lockDocumentForReview/{id}` - new endpoint
- `ADDITIVE` **endpoint.added** `POST /api/v1/documents/unlockDocumentReview/{id}` - new endpoint
- `ADDITIVE` **schema.property.added** `ReviewInspectionDecisionDto.action` - new property
- `ADDITIVE` **schema.property.added** `ReviewInspectionDecisionDto.checklistAssignmentId` - new property
- `ADDITIVE` **schema.property.added** `ReviewInspectionDecisionDto.comments` - new property
- `BREAKING` **schema.property.changed** `ReviewInspectionDecisionDto.decision` - definition changed
- `INFO` **schema.required.removed** `ReviewInspectionDecisionDto.decision` - no longer required
- `INFO` **schema.required.removed** `ReviewInspectionDecisionDto.explanation` - no longer required

## 2026-10-30T07:22:02.695Z  (`869141239609d8f4`)

- Paths: 170 -> 175 | Operations: 186 -> 191
- SHA-256: 08668ca0570284cadf61ec2ca0076555e320cdde6e94e73c86388567833d9806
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

