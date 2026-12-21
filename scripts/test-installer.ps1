# Integration test for an empty Windows profile. No game or desktop UI is needed.
param([string]$LegacyInstaller, [string]$PreviousInstaller, [string]$PreviousVersion = '0.3.0')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$project = [xml](Get-Content "$root/apps/windows/native/Vaaluation.Windows.csproj" -Raw)
$version = $project.Project.PropertyGroup.Version
$setup = "$root/dist/CHApoe-Overlay-$version-Setup.exe"
$archive = "$root/dist/CHApoe-Overlay-Windows-x64.zip"
# CI may export a short 8.3 TEMP path while the shell expands shortcut targets.
$location = Join-Path ([IO.Path]::GetFullPath($env:TEMP)) "Тест CHApoe Overlay $([guid]::NewGuid())"
$arp = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ExileWorthRU'
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'CHApoe Overlay.lnk'
$start = Join-Path ([Environment]::GetFolderPath('Programs')) 'CHApoe Overlay.lnk'
$previousDesktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'ExileWorth RU.lnk'
$previousStart = Join-Path ([Environment]::GetFolderPath('Programs')) 'ExileWorth RU.lnk'
$installed = "$location\CHApoeOverlay.exe"
$settings = "$env:LOCALAPPDATA\Vaaluation\desktop-settings.json"
$uninstaller = "$location\Uninstall.exe"

function Invoke-Setup([string]$Path, [string]$Arguments, [switch]$ExpectFailure) {
    $result = Start-Process -FilePath $Path -ArgumentList $Arguments -Wait -PassThru
    if (($result.ExitCode -ne 0) -ne $ExpectFailure.IsPresent) {
        throw "$Path exited with unexpected status $($result.ExitCode)"
    }
}

function Read-StartupValue([string]$Name) {
    return [Microsoft.Win32.Registry]::GetValue('HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run', $Name, $null)
}

function Test-InstallerText {
    # Read the LZMA headers in both real EXEs (not strings from the .nsi).
    $json = & python "$PSScriptRoot/test-installer-text.py" $setup $uninstaller
    if ($LASTEXITCODE -ne 0) { throw 'Broken NSIS localization' }
    $pages = $json | ConvertFrom-Json
    # Measure on a bitmap. The welcome/finish panels in Modern UI 2 allow
    # 195 dialog units of width. Use a conservative 245 px at 96 dpi.
    Add-Type -AssemblyName System.Drawing
    foreach ($dpi in 96, 144, 192) {
        $bitmap = [System.Drawing.Bitmap]::new(1, 1)
        $bitmap.SetResolution($dpi, $dpi)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $title = [System.Drawing.Font]::new('Tahoma', 12, [System.Drawing.FontStyle]::Bold)
        $body = [System.Drawing.Font]::new('Tahoma', 8)
        try {
            $scale = $dpi / 96
            foreach ($key in 'welcomeTitle', 'welcomeBody', 'finishTitle', 'finishBody') {
                $font = if ($key.EndsWith('Title')) { $title } else { $body }
                $height = switch ($key) {
                    'welcomeBody' { 195 }
                    'finishBody' { 90 }
                    default { 57 }
                }
                $size = $graphics.MeasureString($pages.$key, $font, [int](245 * $scale))
                if ($size.Height -gt ($height * $scale)) { throw "Clipped $key at $dpi dpi" }
            }
        } finally {
            $body.Dispose()
            $title.Dispose()
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }
    Write-Output 'Russian installer and uninstaller strings and page dimensions passed'
}

foreach ($path in @($arp, $desktop, $start, $previousStart, $previousDesktop, $settings, $location)) {
    if (Test-Path -LiteralPath $path) {
        throw "Please use a clean Windows profile. Already exists: $path"
    }
}
foreach ($name in @('CHApoe Overlay','ExileWorth')) {
    if ($null -ne (Read-StartupValue $name)) {
        throw "Please use a clean Windows profile. Already exists: $name"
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
    if ($info.DisplayVersion -ne $version -or $info.InstallLocation -ne $location -or $info.DisplayName -ne 'CHApoe Overlay') {
        throw 'Unexpected installation metadata'
    }
    foreach ($path in @($start, $desktop, $uninstaller)) {
        if (!(Test-Path -LiteralPath $path)) { throw "Missing $path" }
    }
    if ((Get-Item $installed).VersionInfo.ProductVersion.Split('+')[0] -ne $version) {
        throw 'Installed application version differs from the installer'
    }
    Test-InstallerText
    if ($LegacyInstaller) {
        Invoke-Setup $uninstaller '/S'
        if ((Test-Path $installed) -or (Test-Path $arp)) { throw 'New installation not removed' }
        Invoke-Setup $LegacyInstaller "/S /D=$location"
        foreach ($path in @($previousDesktop, $previousStart, "$location\ExileWorth.exe")) {
            if (!(Test-Path -LiteralPath $path)) { throw "Missing legacy $path" }
        }
        if (!(Test-Path $run)) { New-Item $run -Force | Out-Null }
        Set-ItemProperty $run -Name 'ExileWorth' -Value ('"' + $location + '\ExileWorth.exe" --tray')
        Invoke-Setup $setup '/S'
        foreach ($path in @($previousDesktop, $previousStart, "$location\ExileWorth.exe")) {
            if (Test-Path -LiteralPath $path) { throw "Legacy file left behind: $path" }
        }
        if ((Get-ItemPropertyValue $arp 'DisplayName') -ne 'CHApoe Overlay') { throw 'Legacy app not upgraded' }
        # WScript.Shell's TargetPath can lose non-ANSI characters on an
        # English runner. Ask Windows for the actual UTF-16 shell link target.
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
public static class UnicodeShortcut {
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,
            int capacity, IntPtr findData, uint flags);
    }
    public static string Read(string path) {
        var clsid = new Guid("00021401-0000-0000-C000-000000000046");
        var link = Activator.CreateInstance(Type.GetTypeFromCLSID(clsid));
        try {
            ((IPersistFile)link).Load(path, 0);
            var buffer = new StringBuilder(32768);
            ((IShellLinkW)link).GetPath(buffer, buffer.Capacity, IntPtr.Zero, 0);
            return buffer.ToString();
        } finally { Marshal.FinalReleaseComObject(link); }
    }
}
'@
        foreach ($path in @($desktop, $start)) {
            $target = [IO.Path]::GetFullPath([UnicodeShortcut]::Read($path))
            if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw "Shortcut target missing: $target" }
            if ($target -ne $installed) { throw "Wrong shortcut target: $path -> $target" }
        }
        if ((Read-StartupValue 'CHApoe Overlay') -ne ('"' + $installed + '" --tray') -or
            $null -ne (Read-StartupValue 'ExileWorth')) {
            throw 'Legacy autostart migration failed'
        }
        if ((Get-Content $settings -Raw) -ne $sample) { throw 'Profile changed during migration' }
    }
    if ($PreviousInstaller) {
        Invoke-Setup $uninstaller '/S'
        if ((Test-Path $installed) -or (Test-Path $arp)) { throw 'Previous test install not removed' }
        # An update after uninstall may not silently turn into a fresh install.
        Invoke-Setup $setup '/S /UPGRADE=1' -ExpectFailure
        Invoke-Setup $PreviousInstaller "/S /D=$location"
        if ((Get-ItemPropertyValue $arp 'DisplayVersion') -ne $PreviousVersion) { throw "Missing $PreviousVersion install" }
        if (!(Test-Path $run)) { New-Item $run -Force | Out-Null }
        Set-ItemProperty $run -Name 'CHApoe Overlay' -Value ('"' + $installed + '" --tray')
        # Simulate the short delay while the app exits after spawning Setup.
        $exiting = Start-Process -FilePath "$PSHOME/pwsh.exe" -ArgumentList '-NoProfile -NonInteractive -Command "Start-Sleep -Seconds 3"' -NoNewWindow -PassThru
        Invoke-Setup $setup "/S /UPGRADE=$($exiting.Id)"
        if (!$exiting.HasExited) { throw 'Automatic update did not wait for app exit' }
        $info = Get-ItemProperty $arp
        if ($info.DisplayVersion -ne $version -or $info.InstallLocation -ne $location -or
            (Get-Item $installed).VersionInfo.ProductVersion.Split('+')[0] -ne $version) {
            throw "In-place upgrade from $PreviousVersion failed"
        }
        if ((Read-StartupValue 'CHApoe Overlay') -ne ('"' + $installed + '" --tray') -or
            (Get-Content $settings -Raw) -ne $sample) { throw 'Upgrade changed user preferences' }
        foreach ($path in @($desktop, $start)) {
            if (!(Test-Path -LiteralPath $path)) { throw "Missing upgraded shortcut: $path" }
        }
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
            $name = $entry.FullName -replace '^CHApoe-Overlay-Windows-x64/', ''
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
    if ($null -ne (Read-StartupValue 'CHApoe Overlay')) {
        throw 'Autostart not removed'
    }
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
    Write-Output "CHApoe Overlay $version installer passed"
} finally {
    if (Test-Path -LiteralPath $settings) { Remove-Item -LiteralPath $settings }
    if ($newFolder -and !(Get-ChildItem -LiteralPath $profileFolder -Force)) {
        [IO.Directory]::Delete($profileFolder)
    }
}
