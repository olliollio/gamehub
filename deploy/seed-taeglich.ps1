# GameHub: taeglicher Seed (Mod-Listen aller DayZ-Server an die GameHub-API schicken)
#
#   .\seed-taeglich.ps1              Seed jetzt laufen lassen (ca. 25 Minuten)
#   .\seed-taeglich.ps1 -Einrichten  als taegliche Windows-Aufgabe "GameHub Seed" eintragen (12:00 Uhr)
#   .\seed-taeglich.ps1 -Entfernen   die Aufgabe wieder entfernen
#
# War der PC um 12 Uhr aus, holt Windows den Lauf nach, sobald du dich anmeldest (3 Minuten
# spaeter, damit das Netz bereit ist). Laeuft DayZ, wartet der Seed, bis es beendet ist.
# Protokolle: seed-logs\seed-JJJJ-MM-TT.log neben diesem Skript (die letzten 14 bleiben).

param([switch]$Einrichten, [switch]$Entfernen, [string]$Uhrzeit = '12:00')

$ErrorActionPreference = 'Stop'
$TaskName = 'GameHub Seed'
$Here = $PSScriptRoot
$Repo = Join-Path $Here 'gamehub'

if ($Entfernen) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Aufgabe '$TaskName' entfernt."
  return
}

if ($Einrichten) {
  $script = Join-Path $Here 'seed-taeglich.ps1'
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" -WorkingDirectory $Here
  $trigger = New-ScheduledTaskTrigger -Daily -At $Uhrzeit
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 6) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'Liest die Mod-Listen aller DayZ-Server und schickt sie an die GameHub-API (seed-taeglich.ps1).' -Force | Out-Null
  Write-Host "Aufgabe '$TaskName' eingerichtet: taeglich $Uhrzeit, verpasste Laeufe werden nachgeholt."
  return
}

$Logs = Join-Path $Here 'seed-logs'
New-Item -ItemType Directory -Force -Path $Logs | Out-Null
$Log = Join-Path $Logs ("seed-{0:yyyy-MM-dd}.log" -f (Get-Date))
function Write-Log($text) {
  $line = "{0:HH:mm:ss} {1}" -f (Get-Date), $text
  Write-Host $line
  Add-Content -Path $Log -Value $line -Encoding UTF8
}

# Kurz nach dem Hochfahren: dem Netz ein paar Minuten geben.
$uptime = (Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
if ($uptime.TotalMinutes -lt 10) {
  Write-Log 'PC gerade gestartet, warte 3 Minuten.'
  Start-Sleep -Seconds 180
}

# Nicht waehrend DayZ laeuft: der Seed belastet die Leitung. Hoechstens 6 Stunden warten.
$waited = 0
while (Get-Process -Name 'DayZ_x64', 'DayZ_BE', 'DayZ' -ErrorAction SilentlyContinue) {
  if ($waited -ge 360) { Write-Log 'DayZ laeuft seit 6 Stunden, Seed heute ausgelassen.'; exit 0 }
  if ($waited -eq 0) { Write-Log 'DayZ laeuft, warte bis es beendet ist.' }
  Start-Sleep -Seconds 600
  $waited += 10
}

Write-Log 'Seed startet.'
Set-Location $Repo
$ErrorActionPreference = 'Continue'
& npm.cmd run seed 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -notmatch '^\s*$' } | Add-Content -Path $Log -Encoding UTF8
$code = $LASTEXITCODE
Write-Log "Seed beendet (Exit-Code $code)."

# Alte Protokolle aufraeumen: die letzten 14 bleiben.
Get-ChildItem $Logs -Filter 'seed-*.log' | Sort-Object Name -Descending | Select-Object -Skip 14 | Remove-Item -ErrorAction SilentlyContinue
exit $code
