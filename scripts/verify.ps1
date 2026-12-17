[CmdletBinding()]
param([string]$ReportDirectory = 'artifacts/verification')
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath 'ONIStudio.sln')) { throw 'Run from the repository root.' }
$report = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportDirectory)
[IO.Directory]::CreateDirectory($report) | Out-Null
$results = [ordered]@{}

function Invoke-VerificationStep([string]$Name, [scriptblock]$Command) {
    Write-Host "Checking $Name"
    $timer = [Diagnostics.Stopwatch]::StartNew()
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$Name failed ($LASTEXITCODE)" }
    $results[$Name] = [math]::Round($timer.Elapsed.TotalSeconds, 2)
}

Invoke-VerificationStep 'lint' { npm.cmd --prefix ONIStudio/ui run lint }
Invoke-VerificationStep 'frontend' { npm.cmd --prefix ONIStudio/ui run build }
Invoke-VerificationStep 'desktop' { dotnet build ONIStudio/ONIStudio.csproj -c Release -warnaserror }
Invoke-VerificationStep 'solution' { dotnet build ONIStudio.sln -c Release -warnaserror }
Invoke-VerificationStep 'unit' { npm.cmd --prefix ONIStudio/ui test }
Invoke-VerificationStep 'browser' { npm.cmd --prefix ONIStudio/ui run test:browser }
Invoke-VerificationStep 'dotnet' {
    dotnet test ONIStudio.Tests/ONIStudio.Tests.csproj -c Release --no-build --logger "trx;LogFileName=tests.trx" --results-directory $report
}

$source = 'ONIStudio/ui/dist'
$target = 'ONIStudio/bin/Release/net8.0-windows/ui/dist'
$html = Get-Content -LiteralPath "$source/index.html" -Raw
$refs = [regex]::Matches($html,'(?:src|href)="[./]*([^"]+\.(?:js|css))"') | ForEach-Object { $_.Groups[1].Value }
if (!($refs -match '\.js$') -or !($refs -match '\.css$')) { throw 'Missing JS or CSS entry' }
$workers = Get-ChildItem -LiteralPath "$source/assets" -Filter 'gif.worker-*.js' | ForEach-Object { "assets/$($_.Name)" }
$hashes = [ordered]@{}
foreach ($file in @('index.html') + @($refs) + @($workers | Where-Object { $_ })) {
    $hash = (Get-FileHash -LiteralPath "$source/$file" -Algorithm SHA256).Hash
    if ($hash -ne (Get-FileHash -LiteralPath "$target/$file" -Algorithm SHA256).Hash) {
        throw "Deployment mismatch in $file"
    }
    $hashes[$file] = $hash
    Write-Host "SHA256 OK $file $hash"
}
[ordered]@{ timestamp = [datetime]::UtcNow.ToString('o'); seconds = $results; sha256 = $hashes } |
    ConvertTo-Json -Depth 4 | Set-Content -LiteralPath "$report/verification.json" -Encoding utf8
