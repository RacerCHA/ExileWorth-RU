# Integration test for an empty Windows profile. No game or desktop UI is needed.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$project = [xml](Get-Content "$root/apps/windows/native/Vaaluation.Windows.csproj" -Raw)
$version = $project.Project.PropertyGroup.Version
$setup = "$root/dist/ExileWorth-RU-$version-Setup.exe"
$archive = "$root/dist/ExileWorth-Windows-x64.zip"
$location = Join-Path $env:TEMP "Тест ExileWorth $([guid]::NewGuid())"
$arp = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ExileWorthRU'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'ExileWorth RU.lnk'
$start = Join-Path ([Environment]::GetFolderPath('Programs')) 'ExileWorth RU.lnk'
$settings = "$env:LOCALAPPDATA\Vaaluation\desktop-settings.json"
$uninstaller = "$location\Uninstall.exe"

function Invoke-Setup([string]$Path, [string]$Arguments, [switch]$ExpectFailure) {
    $result = Start-Process -FilePath $Path -ArgumentList $Arguments -Wait -PassThru
    if (($result.ExitCode -ne 0) -ne $ExpectFailure.IsPresent) {
        throw "$Path exited with unexpected status $($result.ExitCode)"
    }
}

foreach ($path in @($arp, $desktop, $start, $settings, $location)) {
    if (Test-Path -LiteralPath $path) {
        throw "Please use a clean Windows profile. Already exists: $path"
    }
}

$profileFolder = Split-Path $settings
$newFolder = !(Test-Path -LiteralPath $profileFolder)
if ($newFolder) { New-Item -ItemType Directory -Path $profileFolder | Out-Null }
$sample = '{"Game":"poe2","Theme":"dark"}'
try {
    Set-Content -LiteralPath $settings -Value $sample -NoNewline
    New-Item -ItemType Directory -Path $location | Out-Null
    $extra = "$location\personal.txt"
    Set-Content -LiteralPath $extra -Value 'preserve'
    # /D must be the final option with an unquoted absolute path, even with spaces.
    Invoke-Setup $setup "/S /D=$location" -ExpectFailure
    if (Test-Path $arp) { throw 'Installed into an unowned nonempty folder' }
    Remove-Item -LiteralPath $extra
    Invoke-Setup $setup "/S /D=$location"
    $info = Get-ItemProperty $arp
    if ($info.DisplayVersion -ne $version -or $info.InstallLocation -ne $location) {
        throw 'Unexpected installation metadata'
    }
    foreach ($path in @($start, $desktop, $uninstaller)) {
        if (!(Test-Path -LiteralPath $path)) { throw "Missing $path" }
    }
    $installed = "$location\ExileWorth.exe"
    if ((Get-Item $installed).VersionInfo.ProductVersion.Split('+')[0] -ne $version) {
        throw 'Installed application version differs from the installer'
    }

    # Reinstall in place. Restore a missing file, preserve a custom file and
    # keep the user's decision to remove the optional desktop shortcut.
    Set-Content -LiteralPath $extra -Value 'preserve'
    Remove-Item -LiteralPath $desktop, "$location\worker.cjs"
    Invoke-Setup $setup '/S'
    if (Test-Path $desktop) { throw 'Desktop shortcut restored unexpectedly' }
    if ((Get-Content $settings -Raw) -ne $sample) { throw 'Settings changed' }
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach ($entry in $zip.Entries) {
            if (!$entry.Name) { continue }
            $name = $entry.FullName -replace '^ExileWorth-Windows-x64/', ''
            $file = Join-Path $location $name
            $stream = $entry.Open()
            try { $expected = (Get-FileHash -InputStream $stream).Hash }
            finally { $stream.Dispose() }
            if ((Get-FileHash -LiteralPath $file).Hash -ne $expected) {
                throw "Installer changed $name"
            }
        }
    } finally { $zip.Dispose() }

    Invoke-Setup $uninstaller '/S'
    foreach ($path in @($arp, $desktop, $start, $uninstaller, $installed)) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left $path behind" }
    }
    if ((Get-Content $settings -Raw) -ne $sample -or (Get-Content $extra) -ne 'preserve') {
        throw 'Uninstall changed user data'
    }
    if (@(Get-ChildItem -LiteralPath $location -Force).Count -ne 1) {
        throw 'Uninstall left unexpected files'
    }
    Remove-Item -LiteralPath $extra
    [IO.Directory]::Delete($location)
    Write-Output "ExileWorth RU $version installer passed"
} finally {
    if (Test-Path -LiteralPath $settings) { Remove-Item -LiteralPath $settings }
    if ($newFolder -and !(Get-ChildItem -LiteralPath $profileFolder -Force)) {
        [IO.Directory]::Delete($profileFolder)
    }
}
