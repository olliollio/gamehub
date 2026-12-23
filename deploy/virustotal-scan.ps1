# GameHub: prueft einen Installer bei VirusTotal und zeigt, wer anschlaegt
#
#   .\virustotal-scan.ps1 <Pfad zur .exe>         Ergebnis holen; kennt VirusTotal die Datei nicht, wird sie hochgeladen
#   .\virustotal-scan.ps1 <Pfad zur .exe> -Neu    immer hochladen und neu pruefen lassen
#
# installer-bauen.ps1 ruft das Skript vor der Frage nach dem Hochladen auf. Der API-Schluessel steht nur in
# der Textdatei -SchluesselDatei auf diesem PC. Er gehoert nicht ins Repo und wird nie angezeigt.
# Kostenloser Schluessel: 4 Abfragen pro Minute, nur fuer nicht geschaeftliche Nutzung.
#
# Rueckgabe: 0 = Ergebnis da, 1 = kein Ergebnis (kein Schluessel, kein Netz, Zeit abgelaufen).

param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Datei,
  [switch]$Neu,
  [string]$SchluesselDatei = (Join-Path $env:USERPROFILE 'GameHub-Updateschluessel\virustotal.txt'),
  [string]$Api = 'https://www.virustotal.com/api/v3',
  [int]$PauseSekunden = 20,
  [int]$HoechstensMinuten = 15
)

$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1 kennt HttpClient erst nach dem Laden und nimmt sonst altes TLS.
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

# Namen, unter denen die Webseite von VirusTotal diese Scanner zeigt
$Anzeige = @{ Cylance = 'Arctic Wolf'; APEX = 'SecureAge'; 'ESET-NOD32' = 'ESET'; McAfeeD = 'McAfee'; 'F-Secure' = 'WithSecure'; Paloalto = 'Palo Alto Networks' }
# Diese stehen auf gamehubdb.io unter "No detection by" (website/src/components/Safety.astro)
$Webseite = 'Microsoft', 'ESET-NOD32', 'Malwarebytes', 'Symantec', 'McAfeeD', 'TrendMicro', 'CrowdStrike', 'GData', 'Avira', 'F-Secure', 'Fortinet', 'Paloalto'

function Name-Von([string]$n) { if ($Anzeige.ContainsKey($n)) { $Anzeige[$n] } else { $n } }

# Eine Anfrage. $null = VirusTotal kennt die Datei nicht (404).
function Frage([string]$Methode, [string]$Pfad, $Inhalt) {
  for ($versuch = 1; ; $versuch++) {
    $req = New-Object System.Net.Http.HttpRequestMessage ((New-Object System.Net.Http.HttpMethod $Methode), "$Api$Pfad")
    if ($Inhalt) { $req.Content = & $Inhalt }
    $res = $Client.SendAsync($req).GetAwaiter().GetResult()
    $code = [int]$res.StatusCode
    $text = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    if ($code -eq 404) { return $null }
    if ($code -eq 429 -and $versuch -lt 4) {
      Write-Host '  VirusTotal bremst (zu viele Abfragen), eine Minute Pause ...'
      Start-Sleep -Seconds ([Math]::Max($PauseSekunden, [Math]::Min(60, $PauseSekunden * 3)))
      continue
    }
    if ($code -eq 401 -or $code -eq 403) { throw 'VirusTotal lehnt den API-Schluessel ab.' }
    if ($code -ge 400) { throw "VirusTotal antwortet mit Fehler $code." }
    return ($text | ConvertFrom-Json)
  }
}

$Client = $null
try {
  $exe = Get-Item -LiteralPath $Datei
  if ($exe.Length -gt 32MB) { throw 'Die Datei ist groesser als 32 MB, das nimmt der einfache Upload nicht an.' }
  if (-not (Test-Path -LiteralPath $SchluesselDatei)) { throw "Kein API-Schluessel in $SchluesselDatei." }
  $schluessel = (Get-Content -LiteralPath $SchluesselDatei -Raw).Trim().Trim([char]0xFEFF)
  if ($schluessel -notmatch '^[0-9a-fA-F]{64}$') { throw "In $SchluesselDatei steht kein gueltiger API-Schluessel (64 Zeichen)." }

  $Client = New-Object System.Net.Http.HttpClient
  $Client.Timeout = [TimeSpan]::FromMinutes(5)
  $Client.DefaultRequestHeaders.Add('x-apikey', $schluessel)

  $sha = (Get-FileHash -LiteralPath $exe.FullName -Algorithm SHA256).Hash.ToLower()
  Write-Host "VirusTotal: $($exe.Name)"

  $bericht = $null
  if (-not $Neu) { $bericht = Frage 'GET' "/files/$sha" }
  if (-not $bericht -or -not $bericht.data.attributes.last_analysis_date) {
    Write-Host '  Lade die Datei hoch ...'
    $antwort = Frage 'POST' '/files' {
      $form = New-Object System.Net.Http.MultipartFormDataContent
      $teil = New-Object System.Net.Http.ByteArrayContent (, [IO.File]::ReadAllBytes($exe.FullName))
      $form.Add($teil, 'file', $exe.Name)
      , $form
    }
    $id = $antwort.data.id
    if (-not $id) { throw 'VirusTotal hat den Upload nicht angenommen.' }
    Write-Host '  Die Scanner arbeiten, das dauert meist 1 bis 5 Minuten ...'
    $ende = (Get-Date).AddMinutes($HoechstensMinuten)
    while ($true) {
      Start-Sleep -Seconds $PauseSekunden
      $stand = Frage 'GET' "/analyses/$id"
      if ($stand -and $stand.data.attributes.status -eq 'completed') { break }
      if ((Get-Date) -gt $ende) { throw "Nach $HoechstensMinuten Minuten noch kein Ergebnis. Spaeter ansehen: https://www.virustotal.com/gui/file/$sha" }
    }
    $bericht = Frage 'GET' "/files/$sha"
    if (-not $bericht) { throw 'VirusTotal zeigt noch keinen Bericht.' }
  }

  $a = $bericht.data.attributes
  $s = $a.last_analysis_stats
  $treffer = [int]$s.malicious + [int]$s.suspicious
  $alle = $treffer + [int]$s.undetected + [int]$s.harmless
  $ergebnisse = @($a.last_analysis_results.PSObject.Properties | ForEach-Object { $_.Value })
  $rot = @($ergebnisse | Where-Object { $_.category -in 'malicious', 'suspicious' })
  $stumm = @($ergebnisse | Where-Object { $_.category -in 'timeout', 'confirmed-timeout', 'failure' })
  # Fehlt einer der grossen Namen unter "nichts gefunden", muss die Liste auf der Webseite angepasst werden.
  $sauber = @($ergebnisse | Where-Object { $_.category -in 'undetected', 'harmless' } | ForEach-Object { $_.engine_name })
  $fehlt = @($Webseite | Where-Object { $_ -notin $sauber })

  Write-Host ''
  Write-Host "  $treffer von $alle Scannern schlagen an" -ForegroundColor $(if ($treffer -le 4) { 'Green' } else { 'Yellow' })
  foreach ($e in $rot) { Write-Host "    $(Name-Von $e.engine_name): $($e.result)" }
  if ($stumm.Count) { Write-Host "  Ohne Antwort: $(($stumm | ForEach-Object { Name-Von $_.engine_name }) -join ', ')" }
  if ($fehlt.Count) { Write-Host "  ACHTUNG, steht auf der Webseite als sauber, hier aber nicht: $(($fehlt | ForEach-Object { Name-Von $_ }) -join ', ')" -ForegroundColor Yellow }
  $zeit = [DateTimeOffset]::FromUnixTimeSeconds([long]$a.last_analysis_date).LocalDateTime
  Write-Host "  Geprueft: $($zeit.ToString('dd.MM.yyyy HH:mm'))"
  Write-Host "  SHA-256:  $sha"
  Write-Host "  Bericht:  https://www.virustotal.com/gui/file/$sha"
  Write-Host ''
  exit 0
}
catch {
  Write-Host "  VirusTotal: $($_.Exception.Message)" -ForegroundColor Yellow
  exit 1
}
finally {
  if ($Client) { $Client.Dispose() }
}
