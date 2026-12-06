param([Parameter(Mandatory=$true)][string]$Asset)
$ErrorActionPreference = 'Stop'
if (!(Test-Path $Asset -PathType Leaf)) { throw "Missing installer: $Asset" }
$installed = Join-Path $env:LOCALAPPDATA 'Programs/Polar/app'
$setup = Start-Process -FilePath $Asset -ArgumentList '/S' -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "Setup exited with $($setup.ExitCode)" }
if (!(Test-Path "$installed/Font-Licenses.txt")) { throw 'Font notices missing' }
$env:POLAR_SMOKE_TEST = '1'
$stderr = [System.IO.Path]::GetTempFileName()
$app = Start-Process "$installed/Polar.exe" -PassThru -RedirectStandardError $stderr
$replacement = $null
try {
    for ($i = 0; $i -lt 60; $i++) {
        $app.Refresh()
        if ($app.HasExited) { throw "Polar exited with $($app.ExitCode)" }
        $ready = Select-String -Path $stderr -Pattern '^Polar frontend ready$' -Quiet
        if ($ready -and $app.MainWindowHandle -ne 0 -and $app.MainWindowTitle -eq 'Polar') { break }
        Start-Sleep -Seconds 1
    }
    if (!$ready -or !$app.MainWindowHandle) { throw 'Installed app did not open' }
    $upgrade = Start-Process $Asset -ArgumentList '/S','/POLARUPDATE',"/WAITPID=$($app.Id)" -PassThru
    Start-Sleep -Seconds 1
    if ($upgrade.HasExited) { throw 'Update did not wait for Polar to exit' }
    $app.CloseMainWindow() | Out-Null
    if (!$app.WaitForExit(10000)) { throw 'Polar did not close' }
    if (!$upgrade.WaitForExit(60000) -or $upgrade.ExitCode -ne 0) { throw 'In-app update failed' }
    for ($i = 0; $i -lt 60; $i++) {
        $replacement = Get-Process -Name Polar -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq "$installed/Polar.exe".Replace('/','\') } | Select-Object -First 1
        if ($replacement -and $replacement.Id -ne $app.Id -and $replacement.MainWindowTitle -eq 'Polar') { return }
        Start-Sleep -Seconds 1
    }
    throw 'The updated app did not reopen'
} finally {
    if (!$app.HasExited) { Stop-Process -Id $app.Id }
    if ($replacement -and !$replacement.HasExited) { Stop-Process -Id $replacement.Id }
}
