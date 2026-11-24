# Ship Inspection — Inspector Mobile App (Expo)

Inspector-only mobile app. The Reviewer uses a separate web app (not included).

The backend (API + database) is a **separate project** that runs on its own
machine — it is not part of this folder.

## Run with Expo Go

1. `npm install`
2. Start Metro: `npx expo start` (use `npx expo start -c` to clear a stale cache)
3. Open Expo Go on the phone and scan the QR code. The phone and the backend
   must be on the same Wi-Fi.

## Backend address (important)

The app must know where the API is. This is configured in the **`.env`** file at
the project root (see `.env.example`):

```
EXPO_PUBLIC_API_URL=http://192.168.1.44:4000/api/v1
```

- `192.168.1.44` is the machine that runs the backend API (DESKTOP-ATJH4PQ).
- Metro may run on a **different** machine (the developer laptop). The app does
  **not** guess the backend from Metro, so set this explicitly.
- `EXPO_PUBLIC_*` values are read when Metro starts — after editing `.env`
  restart with `npx expo start -c` and reload the app.
- Never use `localhost` / `127.0.0.1`: on a phone that is the phone itself.

Resolution order (`services/api.js` → `resolveApiBaseUrl`):

1. `EXPO_PUBLIC_API_URL` — full base URL (wins)
2. `EXPO_PUBLIC_API_HOST` — host only; `:4000/api/v1` is added
3. `EXPO_PUBLIC_USE_METRO_HOST=1` — opt-in; backend on the same machine as Metro
4. Default host `192.168.1.44` when none of the above is set

## Login

The app signs in against the real backend with **email + password**
(`POST /api/v1/auth/login` → `{ accessToken, user }`). There is no demo/mock
login in this build.

## Troubleshooting "Cannot reach the SHIP server"

1. On the backend machine, confirm the API process is running and listening on
   port 4000 (on Windows: `netstat -ano | findstr :4000`).
2. Confirm the address in `.env` matches that machine's current LAN IP
   (`ipconfig` on the backend machine).
3. Confirm both devices are on the same Wi-Fi.
4. If the connection still fails, open **Profile → Help & Support → Test
   connection** in the app for an instant reachability check.

Note: the backend must send the CORS/cleartext policy that allows this device.
Android release builds also need cleartext HTTP allowed for a plain `http://`
backend address.

## API contract (verified against the running server)

- Envelope: every response is `{ success, data, timestamp }`.
- Swagger UI: `http://<backend-host>:4000/api/docs`
- Swagger JSON: `http://<backend-host>:4000/api/docs-json`
- `POST  /api/v1/auth/login`      `{ email, password }` → `{ accessToken, user }`
- `GET   /api/v1/auth/profile`
- `GET   /api/v1/dashboard/stats`
- `GET   /api/v1/assignments?assignedUserId=<me>&status=active` — the inspector's job assignments
- `GET   /api/v1/vessels`, `GET /api/v1/jobs` — general listings, not scoped to the caller
- `GET   /api/v1/documents/...` and `GET /api/v1/documents/{id}/download`

Error responses use the HTTP status code as the signal (bodies may be empty).

## Inspection checklist (real backend data)

The app does **not** ship a checklist. The questions, sections and any answers
already saved are loaded from the backend's mobile inspector API:

- `GET  /api/v1/assignments?assignedUserId=<me>&status=active` — **authority** for which jobs belong to the signed-in inspector
- `GET  /api/v1/mobile/inspector/dashboard` — job rows for the inspector
- `GET  /api/v1/mobile/inspector/jobs/{jobId}` — one assigned job
- `GET  /api/v1/mobile/inspector/jobs/{jobId}/checklist` — the assigned checklist + saved responses
- `POST /api/v1/mobile/inspector/save-response` — save one answer (`RED|AMBER|GREEN|NA`)
- `POST /api/v1/mobile/inspector/batch-save-responses` — flush answers captured offline
- `POST /api/v1/mobile/inspector/upload-photo` — photo evidence
- `POST /api/v1/mobile/inspector/jobs/{jobId}/submit` — submit the inspection

Every job shown on Home or Inspections is filtered against the active assignment
list for the signed-in inspector. `GET /api/v1/jobs` is a general listing and is
**not** used for My Inspections. The checklist and submit actions re-check the
assignment before calling the mobile endpoint, so a stale screen or a job left
over from another account cannot open a checklist. `GET /api/v1/reports` drives
the Reports tab.

The review step is the in-app **Review & Submit** screen (`ReviewSubmitScreen`).
The app contains no browser, web-view or external-URL navigation — the checklist
never leaves the app to be reviewed.

## Backend API monitoring

The backend is under active development, so its OpenAPI document is checked
automatically every 6 hours for added / changed / removed endpoints.

```powershell
npm run api:monitor        # check now
npm run api:monitor:dry    # check without writing anything
npm run api:monitor:test   # 45 self-tests, no backend needed
```

- Full operator guide: **[`MONITORING.md`](MONITORING.md)**
- Latest result: `api-baseline/monitor/latest-report.md`
- Change history: `api-baseline/monitor/CHANGELOG.md`
- Endpoint inventory: **[`API_INVENTORY.md`](API_INVENTORY.md)**

The monitor is independent of the app: it only reads the public
`/api/docs-json` endpoint and writes to `api-baseline/` and `API_INVENTORY.md`.

## Structure

`screens/` `components/` `navigation/` `services/` `hooks/` `assets/images/`
