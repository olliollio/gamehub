# Builds the website for www.gamehubdb.io and puts it on the VPS (needs your SSH key on the VPS).
#   .\deploy\website-vps\deploy-website-vps.ps1
# Only touches /docker/gamehub-web on the VPS. LauncherDB is not changed.
# Failures are caught via $LASTEXITCODE: ssh/docker write progress to stderr, which 'Stop' would treat as an error.
$ErrorActionPreference = 'Continue'
$Vps = 'root@187.7.30.223'
$Remote = '/docker/gamehub-web'
$Here = $PSScriptRoot
$Website = Join-Path $Here '..\..\website' | Resolve-Path

Write-Host '1/4 Building the website...'
Push-Location $Website
try {
  if (-not (Test-Path node_modules)) { npm ci; if ($LASTEXITCODE) { throw 'npm ci failed' } }
  npm run build:gamehubdb
  if ($LASTEXITCODE) { throw 'Build failed' }
} finally { Pop-Location }

Write-Host '2/4 Packing...'
$Tar = Join-Path $env:TEMP 'gamehub-web.tar.gz'
tar -czf $Tar -C (Join-Path $Website 'dist') .
if ($LASTEXITCODE) { throw 'tar failed' }

Write-Host '3/4 Uploading...'
ssh $Vps "mkdir -p $Remote"
scp $Tar "$Here\docker-compose.yml" "$Here\Caddyfile" "${Vps}:$Remote/"
if ($LASTEXITCODE) { throw 'Upload failed' }

Write-Host '4/4 Switching to the new version...'
# Unpack next to the live folder, then swap, so visitors never see a half-copied site.
ssh $Vps "set -e; cd $Remote; rm -rf site.new; mkdir site.new; tar -xzf gamehub-web.tar.gz -C site.new; rm gamehub-web.tar.gz; mkdir -p site; rm -rf site.old; mv site site.old; mv site.new site; docker compose up -d --remove-orphans; docker compose restart web >/dev/null; rm -rf site.old"
if ($LASTEXITCODE) { throw 'Switch failed' }
Remove-Item $Tar
Write-Host 'Done: https://www.gamehubdb.io'
