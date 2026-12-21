using System.IO.Compression;
using System.Security.Cryptography;
using System.Diagnostics;
using ExileWorth.Windows;

internal static class UpdateChecks
{
    private static void Require(bool value, string reason)
    {
        if (!value) throw new Exception(reason);
    }

    private static void Reject(Action action)
    {
        try { action(); }
        catch (UpdateException) { return; }
        throw new Exception("Unsafe update was accepted.");
    }

    public static void Verify()
    {
        const string version = "99.0.0";
        const string tag = "v" + version;
        const string feed = UpdateService.Feed;
        byte[] fixture = [1, 2, 3];
        string hash = Convert.ToHexString(SHA256.HashData(fixture)).ToLowerInvariant();
        ReleaseDownload Asset(string suffix)
        {
            var name = $"CHApoe-Overlay-{version}-{suffix}";
            return new(name, $"{feed}/download/{tag}/{name}", fixture.Length, hash);
        }
        var setup = Asset("Setup.exe");
        var zip = Asset("Windows-x64.zip");
        var release = new AvailableRelease(version, tag, "", $"{feed}/tag/{tag}", null, "", zip, setup);
        Require(UpdateService.ValidRelease(release, "0.3.1"), "A newer stable build should be eligible.");
        Require(!UpdateService.ValidRelease(release, version) && !UpdateService.ValidRelease(release, "100.0.0"),
            "The same version and downgrades must be ignored.");
        foreach (var invalid in new[]
        {
            release with { Tag = tag + "-rc1" },
            release with { PageUrl = "https://github.com/wild-butterfly/ExileWorth/releases/tag/" + tag },
            release with { Setup = setup with { Sha256 = null } },
            release with { Setup = setup with { Size = 0 } },
            release with { Download = zip with { Url = zip.Url + "?alternate" } },
        }) Require(!UpdateService.ValidRelease(invalid, "0.3.1"), "Invalid release metadata was accepted.");

        Require(UpdateService.TrustedRedirect(new Uri("https://release-assets.githubusercontent.com/download")),
            "The GitHub releases host must be accepted.");
        foreach (string uri in new[] { "https://release-assets.githubusercontent.com.example.com/download",
            "http://objects.githubusercontent.com/download", "https://user@release-assets.githubusercontent.com/download",
            "https://objects.githubusercontent.com:4040/download" })
            Require(!UpdateService.TrustedRedirect(new Uri(uri)), "Unexpected redirect allowed.");

        void CheckFile(byte[] bytes)
        {
            using var input = new MemoryStream(bytes);
            using var output = new MemoryStream();
            int progress = 0;
            UpdateService.CopyVerifiedAsync(input, output, setup, value => progress = value, CancellationToken.None)
                .GetAwaiter().GetResult();
            Require(progress == 100 && output.ToArray().SequenceEqual(bytes), "Incomplete download.");
        }
        CheckFile(fixture);
        Reject(() => CheckFile([1, 2]));
        Reject(() => CheckFile([1, 2, 3, 4]));
        Reject(() => CheckFile([1, 2, 4]));

        string temp = Path.Combine(Path.GetTempPath(), "chapoe-update-test-" + Guid.NewGuid().ToString("N"));
        string file = Path.Combine(temp, setup.Name);
        var silent = UpdateService.SetupCommand(file, restart: false);
        Require(!silent.UseShellExecute && silent.ArgumentList.SequenceEqual(new[] { "/S", "/UPGRADE=" + Environment.ProcessId }),
            "The silent update must wait for this PID and remain closed.");
        Require(UpdateService.SetupCommand(file, restart: true).ArgumentList.Last() == "/RELAUNCH=1",
            "Manual update must restart the app.");
        Require(UpdateService.PortableCommand(temp, temp + " target", false).ArgumentList.Last() == "--no-launch",
            "Automatic portable update must remain closed.");
        Require(UpdateService.PortableCommand(temp, temp + " target", true).ArgumentList.Last() == temp + " target",
            "The portable target must be a single path argument.");

        try
        {
            foreach (string path in new[] { "Other/worker.cjs", "CHApoe-Overlay-Windows-x64/../file",
                "CHApoe-Overlay-Windows-x64/file:stream", "CHApoe-Overlay-Windows-x64/folder\\file" })
            {
                using var buffer = new MemoryStream();
                using (var archive = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true)) archive.CreateEntry(path);
                buffer.Position = 0;
                Reject(() => UpdateService.UnpackPortable(buffer, temp, version));
                Require(!Directory.Exists(temp), "Archive wrote files before path validation.");
            }
            const string bundle = "dist/CHApoe-Overlay-Windows-x64.zip";
            if (File.Exists(bundle))
            {
                var appVersion = typeof(UpdateService).Assembly.GetName().Version!.ToString(3);
                using var archive = File.OpenRead(bundle);
                var app = UpdateService.UnpackPortable(archive, temp, appVersion);
                Require(File.Exists(Path.Combine(app, "CHApoeOverlay.exe")), "Packaged overlay executable is missing.");
                // Emulate an already-closed portable app. Never start the UI.
                string target = Directory.CreateDirectory(Path.Combine(temp, "Моя папка")).FullName;
                string old = Path.Combine(target, "CHApoeOverlay.exe");
                File.WriteAllText(old, "old portable");
                File.WriteAllText(Path.Combine(target, "worker.cjs"), "old worker");
                string profile = Path.Combine(Directory.CreateDirectory(Path.Combine(target, ".previous")).FullName, "mine.txt");
                File.WriteAllText(profile, "keep");
                var command = UpdateService.PortableCommand(app, target, restart: false);
                command.ArgumentList[1] = "0";
                using var process = Process.Start(command) ?? throw new Exception("Could not start portable updater.");
                Require(process.WaitForExit(60_000) && process.ExitCode == 0, "Portable update failed.");
                Require(FileVersionInfo.GetVersionInfo(old).ProductVersion?.Split('+')[0] == appVersion &&
                    File.Exists(Path.Combine(target, "node.exe")) && File.ReadAllText(profile) == "keep",
                    "Portable update did not install the new version or damaged other files.");
            }
        }
        finally { UpdateService.TryDelete(temp); }
        Console.WriteLine("PASS: localized releases, file integrity, portable paths and installer commands.");
    }
}
