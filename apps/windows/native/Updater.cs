using System.Diagnostics;

namespace ExileWorth.Windows;

internal sealed class UpdateException(string message) : Exception(message);

/// <summary>
/// The installer step, run from the unpacked new version:
/// <c>CHApoeOverlay.exe --apply-update &lt;pid&gt; &lt;folder&gt; [--no-launch]</c>.
/// Exit codes: 0 installed, 2 bad arguments, 3 the old copy did not exit, 4 copying failed (rolled back).
/// </summary>
internal static class UpdateApplier
{
    public static int Run(string[] args)
    {
        if (args.Length < 3 || !int.TryParse(args[1], out int pid) || pid < 0 || !Path.IsPathFullyQualified(args[2])) return 2;
        string target = Path.GetFullPath(args[2]);
        bool launch = !args.Contains("--no-launch");
        string source = Path.GetFullPath(AppContext.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
        // Only replace an existing portable copy. Installed copies belong to Setup.
        if (!File.Exists(Path.Combine(target, "CHApoeOverlay.exe")) ||
            !File.Exists(Path.Combine(target, "worker.cjs")) || UpdateService.IsInstalled(target) ||
            (File.GetAttributes(target) & FileAttributes.ReparsePoint) != 0 ||
            target.StartsWith(source + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(source, target.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase))
            return 2;

        if (pid > 0)
        {
            try
            {
                using var old = Process.GetProcessById(pid);
                if (!old.WaitForExit(30_000)) { Fail(target, launch, "Запущенная копия CHApoe Overlay не закрылась. Обновление отменено.", restart: false); return 3; }
            }
            catch (ArgumentException) { } // Already gone.
        }

        string backup = Path.Combine(target, ".chapoe-backup-" + Guid.NewGuid().ToString("N"));
        var replaced = new List<(string Target, string? Backup)>();
        try
        {
            foreach (string file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
            {
                string relative = Path.GetRelativePath(source, file);
                string destination = Path.Combine(target, relative);
                string? saved = null;
                string parent = target;
                foreach (string segment in Path.GetDirectoryName(relative)!.Split(Path.DirectorySeparatorChar, StringSplitOptions.RemoveEmptyEntries))
                {
                    parent = Path.Combine(parent, segment);
                    if ((Directory.CreateDirectory(parent).Attributes & FileAttributes.ReparsePoint) != 0)
                        throw new IOException("Ссылка в папке приложения.");
                }
                if (File.Exists(destination))
                {
                    saved = Path.Combine(backup, relative);
                    Directory.CreateDirectory(Path.GetDirectoryName(saved)!);
                    // The old worker (node.exe) can take a moment to exit after the app.
                    Retry(() => File.Move(destination, saved));
                }
                replaced.Add((destination, saved));
                Retry(() => File.Copy(file, destination));
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            for (int index = replaced.Count - 1; index >= 0; index--)
            {
                var (path, saved) = replaced[index];
                try
                {
                    if (File.Exists(path)) File.Delete(path);
                    if (saved is not null) File.Move(saved, path);
                }
                catch (Exception restore) when (restore is IOException or UnauthorizedAccessException) { }
            }
            Fail(target, launch, $"Ошибка установки обновления ({error.Message}). Резервная папка: {backup}");
            return 4;
        }

        UpdateService.TryDelete(backup);
        if (launch) Start(target, UpdateService.UpdatedArgument);
        return 0;
    }

    private static void Retry(Action action)
    {
        for (int attempt = 0; ; attempt++)
        {
            try { action(); return; }
            catch (Exception error) when (attempt < 20 && error is IOException or UnauthorizedAccessException)
            {
                Thread.Sleep(500);
            }
        }
    }

    private static void Fail(string target, bool launch, string message, bool restart = true)
    {
        if (!launch) { Console.Error.WriteLine(message); return; }
        MessageBox.Show(message + "\n\nДля обновления скачайте новую русскую сборку.", "Обновление CHApoe Overlay",
            MessageBoxButtons.OK, MessageBoxIcon.Warning);
        if (restart) Start(target, null);
    }

    private static void Start(string target, string? argument)
    {
        try
        {
            var info = new ProcessStartInfo(Path.Combine(target, "CHApoeOverlay.exe")) { UseShellExecute = false, WorkingDirectory = target };
            if (argument is not null) info.ArgumentList.Add(argument);
            Process.Start(info)?.Dispose();
        }
        catch (System.ComponentModel.Win32Exception) { }
    }
}
