# SHIP Backend API Monitor

Automatically watches the NavisAssure backend OpenAPI document
(`http://192.168.1.44:4000/api/docs-json`), detects what changed, updates the saved
baseline, and lets you know when something useful or breaking appears.

Everything is plain Node.js — **no npm packages were added** and the mobile app is untouched.

---

## 1. Quick answers

| Question | Answer |
|---|---|
| Is the API documentation reachable? | **Yes** — `GET /api/docs` → 200, `GET /api/docs-json` → 200 (JSON). Verified from this machine. |
| What runs the checks? | **Windows Task Scheduler**, task name **`SHIP-API-Monitor`**. |
| How often? | **Every 6 hours**, plus immediately after logon if you add that trigger (see §5). |
| Where do results go? | `api-baseline/monitor/latest-report.md`, `CHANGELOG.md`, `monitor.log`, and the block at the top of `API_INVENTORY.md`. |
| How am I notified? | Report file always. Optional **webhook** (Slack/Discord/Teams/Make/Zapier/anything) and optional **Windows toast** if BurntToast is installed. See §6. |
| Credentials needed? | **None.** The docs endpoint is public. A token can be configured if that ever changes. |
| Public URL needed? | **No — and none would help.** See §2. |

---

## 2. Important: this must run on the LAN (not in the cloud)

The backend is on `192.168.1.44`, a **private LAN address**. GitHub Actions, Vercel cron,
Cloudflare Workers and similar cloud schedulers **cannot** reach it. There is no way around this
without exposing the backend to the internet, which you should not do.

Therefore the monitor runs on a machine inside `192.168.1.0/24` — this laptop is the right place.

---

## 3. What was created

| File | Purpose |
|---|---|
| `scripts/api-monitor.cjs` | The monitor. Fetch → validate → diff → save → notify. |
| `scripts/api-monitor-selftest.cjs` | 45 self-tests (failure handling + diff engine). No backend needed. |
| `scripts/install-monitor-task.ps1` | Creates/removes the Windows Scheduled Task. |
| `scripts/run-api-monitor.cmd` | Double-clickable manual run. |
| `api-baseline/monitor/CHANGELOG.md` | Append-only history of every detected change. |
| `api-baseline/monitor/latest-report.md` | Human-readable result of the most recent check. |
| `api-baseline/monitor/monitor.log` | Run log, rotated at 2 MB. |
| `api-baseline/monitor/state.json` | Last check time, hashes, already-notified change ids. |
| `api-baseline/monitor/snapshots/` | One dated raw snapshot per detected change. |
| `api-baseline/openapi.raw-from-server.json` | Latest **verbatim** server bytes (the diff source). |
| `api-baseline/openapi.json` | Latest **spec-valid** working copy. |

Modified: `package.json` (scripts only), `.env.example`, `.gitignore`, `API_INVENTORY.md`.

**No app screen, component, style or navigation file was changed.**

---

## 4. Running it by hand

```powershell
cd C:\Users\intel\Desktop\shippp

npm run api:monitor          # one check, updates the baseline if valid
npm run api:monitor:dry      # fetch + validate + diff, writes NOTHING
npm run api:monitor:test     # self-test, no backend required
```

or double-click `scripts\run-api-monitor.cmd`.

Useful flags:

```powershell
node scripts\api-monitor.cjs --print-config          # show resolved settings
node scripts\api-monitor.cjs --json                  # machine-readable report on stdout
node scripts\api-monitor.cjs --refresh-inventory     # refresh API_INVENTORY.md even if unchanged
node scripts\api-monitor.cjs --no-notify             # update but do not notify
```

Exit code `0` = check OK. Exit code `1` = fetch/validation problem (baseline untouched).

---

## 5. Automatic execution (Windows Task Scheduler)

Already registered:

```powershell
schtasks /Query /TN "SHIP-API-Monitor" /FO LIST /V
```

Re-create it, change the interval, or remove it:

```powershell
# every 6 hours (default)
npm run api:monitor:install-task

# every hour
powershell -ExecutionPolicy Bypass -File scripts\install-monitor-task.ps1 -IntervalHours 1

# remove
npm run api:monitor:remove-task
```

The task name is `SHIP-API-Monitor`. It runs:

```
C:\Program Files\nodejs\node.exe  "...\scripts\run-api-monitor.cmd"
```

with the project root as the working directory, as **you**, interactive, with a 15-minute limit
and `IgnoreNew` (a slow run is never started twice).

**Run it right now to confirm:**

```powershell
schtasks /Run /TN "SHIP-API-Monitor"
Start-Sleep 10
Get-ScheduledTaskInfo -TaskName "SHIP-API-Monitor" | Select-Object LastRunTime, LastTaskResult, NextRunTime
```

`LastTaskResult` must be `0`.

### Notes and limits

- **Logon trigger:** `Register-ScheduledTask` needs elevation on this machine, so the task was
  created with `schtasks.exe` (hourly trigger only). To also run at logon, open **Task Scheduler →
  SHIP-API-Monitor → Triggers → New → At log on** (GUI needs no extra rights), or re-run
  `install-monitor-task.ps1` from an **Administrator** PowerShell, which adds both triggers.
- The task runs **only while you are logged on**. To run while logged off you must store your
  password with the task, which requires elevation.
- The laptop must be **awake and on the same network**. If it is asleep the check is simply
  skipped and `-StartWhenAvailable` catches up afterwards.

---

## 6. Notifications

Priority order: **report file (always) → webhook (if configured) → Windows toast (if available)**.

### a) Report file — always on, no setup

- `api-baseline/monitor/latest-report.md` — the last check, with severity and screen mapping.
- `api-baseline/monitor/CHANGELOG.md` — the full history.
- The monitoring block near the top of `API_INVENTORY.md`.

### b) Webhook — recommended (Slack, Discord, Teams, Make, Zapier, n8n, your own endpoint)

Add to `.env` (this file is git-ignored):

```ini
SHIP_MONITOR_WEBHOOK_URL=https://hooks.slack.com/services/XXXX/YYYY/ZZZZ
SHIP_MONITOR_WEBHOOK_KIND=slack
```

`SHIP_MONITOR_WEBHOOK_KIND` may be `generic` (default, sends the full structured payload),
`slack` (`{ "text": ... }`) or `discord` (`{ "content": ... }`).

**Treat the webhook URL as a secret** — anyone holding it can post to your channel. It is never
written to the log.

Verified working: a local receiver answered HTTP 200 and received
`{"source":"ship-api-monitor","changeId":"...","changes":[...],"text":"..."}`.

### c) Windows toast — optional

The **BurntToast** PowerShell module is not installed, so toasts are skipped (and reported as
`unavailable` in the log). To enable, in an elevated PowerShell:

```powershell
Install-Module BurntToast -Scope AllUsers
```

Disable with `SHIP_MONITOR_TOAST=0`.

### Deduplication

Each detected change gets a stable id (`changeId`). That id is stored in
`api-baseline/monitor/state.json` after it is notified, so the same change is **never announced
twice**. A run that finds no changes sends nothing at all. Purely informational changes
(description/version text) are logged but do not raise an alert.

---

## 7. What it detects

Per operation (`METHOD /path`):

- endpoints **added**, **removed**
- `operationId` renames
- parameters added / removed / made required / type or enum changed
- request-body schema changes
- response codes added / removed
- security requirement changes

Plus components: schemas added/removed, properties added/removed/changed, `required` changes,
and security schemes added/removed. Info-level: spec `title`/`version`.

Severity: **BREAKING** (removals, tightened requirements, type changes) vs **ADDITIVE** vs **INFO**.

Each change is mapped to the SHIP screens it affects (Login, Dashboard, My Inspections, Vessel
Details, Checklist, Findings, Evidence, Reports, Documents; web admin: Vessel Management,
Inspector Assignment, User Management, Report Review, Document Verification). A screen is only
suggested when the API shape actually supports it.

> A documentation change proves the **contract** changed — not that the feature works.
> Confirm with a live call before building on it.

---

## 8. Safety guarantees (all covered by `npm run api:monitor:test`)

The last good baseline is **never** replaced by a bad one. The following are fetched, rejected,
logged, and leave the baseline byte-identical:

| Failure | Result |
|---|---|
| Host unreachable / connection refused | rejected, logged |
| HTTP non-2xx (e.g. 404) | rejected, logged |
| HTML returned (Swagger UI page or proxy error) | rejected, logged |
| Invalid JSON | rejected, logged |
| `{}` / missing `openapi` / empty `paths` | rejected, logged |
| Fewer than `SHIP_MONITOR_MIN_PATHS` paths (default 50) | rejected, logged |
| Spec shrank more than `SHIP_MONITOR_SHRINK_PCT`% (default 40) | rejected, logged |

Other guarantees: all baseline writes are atomic (temp file + rename); a `--dry-run` writes
nothing, not even state; the log never contains credentials or tokens.

---

## 9. Testing

```powershell
npm run api:monitor:test
```

Expected: `SELF-TEST: 45 passed, 0 failed`. It spins up a temporary local server, feeds the monitor
six bad responses plus a good one, and unit-tests the diff engine and normalisation. No backend and
no network access required.

End-to-end check against the real backend:

```powershell
npm run api:monitor:dry      # validates + diffs, changes nothing
Get-Content api-baseline\monitor\latest-report.md
```

---

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `fetch failed` in the log | Backend off, or this machine is off the LAN. Test: `curl http://192.168.1.44:4000/api/docs-json`. |
| `validation FAILED ... minimum accepted is 50` | The response is incomplete/truncated. The baseline is safe. Re-run when the backend is healthy. |
| `path count shrank ... exceeds the 40% threshold` | Large intentional refactor. Lower `SHIP_MONITOR_SHRINK_PCT` after reviewing the spec yourself; the old baseline is kept until then. |
| Task `LastTaskResult` is not 0 | Open `api-baseline/monitor/monitor.log`, last lines explain it. |
| No notification arrived | No changes were found, or webhook not configured, or the change was already notified (dedupe). Check `.env` and the log. |
| `windows toast: unavailable` | BurntToast is not installed (§6c). Not an error. |
| `API_INVENTORY.md has no MONITOR block markers` | The `<!-- MONITOR:BEGIN -->` / `<!-- MONITOR:END -->` markers were deleted. Restore them. |
| Wrong backend address | The monitor reads `EXPO_PUBLIC_API_URL` from `.env`. Override with `SHIP_MONITOR_SPEC_URL`. |

---

## 11. Credentials and secrets

- **The monitor needs no credentials.** `/api/docs-json` is public.
- If the docs endpoint is ever protected, set `SHIP_MONITOR_TOKEN` in `.env`. It is sent as
  `Authorization: Bearer <token>` and is **never** logged or written to any baseline/report file.
- `.env` is listed in `.gitignore` because it may hold the webhook URL. Do not commit it.
- No password, token or private key is stored in `API_INVENTORY.md`, `api-baseline/`, or any log.
