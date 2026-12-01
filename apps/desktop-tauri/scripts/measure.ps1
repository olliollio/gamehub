<#
  Measures a running GameHub (Electron or Tauri) the way Beans measured theirs: the whole
  process tree (app plus its browser/WebView2 helper processes), sampled every 2 seconds for a
  minute while the launcher sits idle.

  Usage:  powershell -ExecutionPolicy Bypass -File measure.ps1 -Name gamehub-tauri (Tauri)
          powershell -ExecutionPolicy Bypass -File measure.ps1 -Name electron     (Electron, dev start)
          powershell -ExecutionPolicy Bypass -File measure.ps1 -Name GameHub      (Electron, installed)
#>
param(
  [Parameter(Mandatory = $true)][string]$Name,
  [int]$Seconds = 60
)

function Get-Tree([int]$RootId) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
  $ids = New-Object System.Collections.Generic.List[int]
  $ids.Add($RootId)
  $i = 0
  while ($i -lt $ids.Count) {
    foreach ($p in $all) { if ($p.ParentProcessId -eq $ids[$i] -and -not $ids.Contains([int]$p.ProcessId)) { $ids.Add([int]$p.ProcessId) } }
    $i++
  }
  return $ids
}

$procs = Get-Process -Name $Name -ErrorAction SilentlyContinue
if (-not $procs) { Write-Output "No process named '$Name' is running."; exit 1 }
# The root is the process whose parent is not one of its own kind.
$ownIds = $procs.Id
$root = ($procs | Where-Object { (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").ParentProcessId -notin $ownIds } | Select-Object -First 1)
$samples = @()
for ($t = 0; $t -lt $Seconds; $t += 2) {
  $ids = Get-Tree $root.Id
  $perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains [int]$_.IDProcess }
  $samples += [pscustomobject]@{
    Processes = $ids.Count
    PrivateMB = ($perf | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB
    WorkingSetMB = ($perf | Measure-Object WorkingSet -Sum).Sum / 1MB
  }
  Start-Sleep -Seconds 2
}
$avg = { param($p) [math]::Round(($samples | Measure-Object $p -Average).Average, 0) }
Write-Output ("{0}: {1} processes, memory (private working set, like Task Manager) {2} MB, working set incl. shared {3} MB, averaged over {4} s" -f `
  $Name, ($samples[-1].Processes), (& $avg 'PrivateMB'), (& $avg 'WorkingSetMB'), $Seconds)
