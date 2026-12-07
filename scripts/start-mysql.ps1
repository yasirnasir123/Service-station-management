$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$config = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $projectRoot '.env')) {
    if ($line -match '^([A-Z_]+)=(.*)$') { $config[$Matches[1]] = $Matches[2].Trim().Trim('"') }
}
if (-not $config.MYSQL_HOME -or -not $config.MYSQL_DATA) { throw 'Set MYSQL_HOME and MYSQL_DATA for your standalone MySQL installation in .env.' }
$mysqlExe = Join-Path $config.MYSQL_HOME 'bin\mysqld.exe'
if (-not (Test-Path -LiteralPath $mysqlExe)) { throw 'Standalone mysqld.exe not found.' }
$port = if ($config.DB_PORT) { [int]$config.DB_PORT } else { 3306 }
$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($listener) { Write-Output "Port $port already has a server listening. Verify with /api/health."; exit 0 }
if (-not (Test-Path -LiteralPath (Join-Path $config.MYSQL_DATA 'auto.cnf'))) { throw 'MySQL data directory is not initialized. Follow the standalone MySQL setup instructions.' }
$arguments = @('--no-defaults', ('--basedir="' + $config.MYSQL_HOME + '"'), ('--datadir="' + $config.MYSQL_DATA + '"'), "--port=$port", '--bind-address=127.0.0.1', '--mysqlx=OFF', '--default-time-zone=+00:00', ('--log-error="' + (Join-Path $config.MYSQL_DATA 'station-mysql.log') + '"'))
Start-Process -FilePath $mysqlExe -ArgumentList $arguments -WindowStyle Hidden
Write-Output "Standalone MySQL starting on 127.0.0.1:$port. Run npm start next."
