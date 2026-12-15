# Registers the label service to start at logon for the current user (Task Scheduler).
# Run from the folder that holds cmms-label-service.exe and config.json:
#   powershell -ExecutionPolicy Bypass -File install-startup.ps1
$exe = Join-Path $PSScriptRoot "cmms-label-service.exe"
if (-not (Test-Path $exe)) { $exe = Join-Path $PSScriptRoot "dist\cmms-label-service.exe" }
if (-not (Test-Path $exe)) { Write-Error "cmms-label-service.exe not found next to this script or in dist\"; exit 1 }
$action = New-ScheduledTaskAction -Execute $exe -WorkingDirectory (Split-Path $exe)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "CMMS Label Service" -Action $action -Trigger $trigger -Settings $settings -Description "Local TSC label print service for the CMMS" -Force | Out-Null
Start-ScheduledTask -TaskName "CMMS Label Service"
Write-Host "Installed. Check: http://127.0.0.1:9123/health"
