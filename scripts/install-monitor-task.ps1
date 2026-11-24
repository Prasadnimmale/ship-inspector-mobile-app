<#
.SYNOPSIS
  Register (or remove) the SHIP API monitor as a Windows Scheduled Task.

.DESCRIPTION
  Creates a task named "SHIP-API-Monitor" that runs scripts/api-monitor.cjs
  every N hours (default 6) and also shortly after you log on.

  The task runs as the CURRENT user in the interactive session, which is what
  gives it access to the LAN backend (192.168.1.44). A task running as
  SYSTEM is usually fine too, but the interactive option is the safest default.

  The backend lives on a private LAN address, so this must run on a machine
  that can reach 192.168.1.0/24. Cloud schedulers cannot reach it.

.PARAMETER IntervalHours
  How often to run. Default 6. Use -IntervalHours 1 for hourly.

.PARAMETER Remove
  Delete the scheduled task instead of creating it.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-monitor-task.ps1
  powershell -ExecutionPolicy Bypass -File scripts\install-monitor-task.ps1 -IntervalHours 1
  powershell -ExecutionPolicy Bypass -File scripts\install-monitor-task.ps1 -Remove

.NOTES
  Run this from an ELEVATED PowerShell if registration is refused.
  Creating a task for the current user normally does NOT need elevation.
#>

[CmdletBinding()]
param(
  [int]$IntervalHours = 6,
  [switch]$Remove,
  [string]$TaskName = 'SHIP-API-Monitor'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$monitor = Join-Path $repoRoot 'scripts\api-monitor.cjs'

if ($Remove) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task '$TaskName'." -ForegroundColor Green
  } else {
    Write-Host "No scheduled task named '$TaskName' was found." -ForegroundColor Yellow
  }
  return
}

if (-not (Test-Path $monitor)) {
  throw "Monitor script not found: $monitor"
}

# Prefer the node.exe that is on PATH; fall back to the usual install location.
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) {
  $candidate = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path $candidate) { $node = $candidate }
}
if (-not $node) { throw 'node.exe was not found. Install Node.js first.' }

Write-Host "Node      : $node"
Write-Host "Monitor   : $monitor"
Write-Host "Interval  : every $IntervalHours hour(s) + at logon"
Write-Host "Task name : $TaskName"
Write-Host ''

$action = New-ScheduledTaskAction -Execute $node -Argument ('"{0}" --once' -f $monitor) -WorkingDirectory $repoRoot

# Repeat every N hours, indefinitely, starting at the next round-ish time.
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddMinutes(5) `
  -RepetitionInterval (New-TimeSpan -Hours $IntervalHours)

$logon = New-ScheduledTaskTrigger -AtLogOn

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
  -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host 'Replaced the existing task.' -ForegroundColor Yellow
}

Register-ScheduledTask -TaskName $TaskName `
  -Action $action -Trigger @($trigger, $logon) -Settings $settings -Principal $principal `
  -Description 'Checks the NavisAssure backend OpenAPI document for changes and updates api-baseline/.' | Out-Null

Write-Host "Registered scheduled task '$TaskName'." -ForegroundColor Green
Write-Host ''
Write-Host 'Verify with:'
Write-Host "  Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State"
Write-Host "  Start-ScheduledTask -TaskName $TaskName     # run it now"
Write-Host "  Get-ScheduledTaskInfo -TaskName $TaskName    # last/next run + result"
Write-Host ''
Write-Host "Remove with:"
Write-Host "  powershell -ExecutionPolicy Bypass -File scripts\install-monitor-task.ps1 -Remove"
