using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;

namespace ExileWorth.Windows;

internal record ReleaseDownload(string Name, string Url, long Size, string? Sha256);
internal record AvailableRelease(string Version, string Tag, string Name, string PageUrl, string? PublishedAt,
    string Notes, ReleaseDownload Download);
/// <summary>The worker's answer (packages/updates): Problem is "offline", "rate-limited", "unavailable" or null.</summary>
internal record UpdateStatus(string CurrentVersion, AvailableRelease? Latest, bool UpdateAvailable, double? CheckedAt,
    string? Problem, bool FromCache);

/// <summary>
/// Finds new Windows releases and installs them.
///
/// Checking: the worker asks GitHub's releases API for the newest Windows
/// release on startup, on reopen and every 15 minutes. The worker enforces
/// a one-minute minimum and persists GitHub's ETag and back-off across launches.
///
/// Installing: the portable ZIP cannot replace itself while it runs, so the
/// new version installs itself. This app downloads the release ZIP, checks its
/// size and the SHA-256 GitHub published for it, unpacks it into
/// %LOCALAPPDATA%\Vaaluation\updates, and starts the unpacked CHApoeOverlay.exe
/// with <c>--apply-update &lt;pid&gt; &lt;folder&gt;</c>, then quits. That copy waits for
/// this process to exit, moves each file it replaces into the folder's
/// <c>.previous</c> subfolder, copies itself in, and starts the updated app. If
/// any file fails it puts every replaced file back and starts the old version.
/// Every future version must keep accepting those arguments.
/// </summary>
internal sealed class UpdateService : IDisposable
{
    public const string ApplyArgument = "--apply-update";
    public const string UpdatedArgument = "--updated";
    private const string DownloadPrefix = "https://github.com/wild-butterfly/ExileWorth/releases/download/";
    public const string ReleasesPage = "https://github.com/wild-butterfly/ExileWorth/releases/latest";

    private static readonly string DataFolder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vaaluation");
    private static readonly string CachePath = Path.Combine(DataFolder, "update-check.json");
    private static readonly string UpdatesFolder = Path.Combine(DataFolder, "updates");
    private static readonly string NotifiedPath = Path.Combine(DataFolder, "update-notified.txt");

    /// <summary>The last version the tray notification announced, so each version is announced once.</summary>
    public static string? NotifiedVersion
    {
        get
        {
            try { return File.Exists(NotifiedPath) ? File.ReadAllText(NotifiedPath).Trim() : null; }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return null; }
        }
        set
        {
            try
            {
                Directory.CreateDirectory(DataFolder);
                File.WriteAllText(NotifiedPath, value ?? "");
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
    }

    private readonly Worker worker;
    private readonly Func<bool> automatic;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 15 * 60 * 1000 };
    private readonly System.Windows.Forms.Timer firstCheck = new() { Interval = 3000 };
    private bool checking;

    public UpdateStatus? Status { get; private set; }
    public bool Checking => checking;
    public event Action? ManualCheckCompleted;
    public bool Installing { get; private set; }
    /// <summary>Raised on the UI thread after every check and install step.</summary>
    public event Action? Changed;
    /// <summary>Install progress text ("Downloading 45 %"), or null when idle.</summary>
    public string? Progress { get; private set; }

    // The only configured feed publishes the original English app. Inspect its
    // metadata on request, but never offer its archives to this localized build.
    private static bool HasLocalizedFeed => false;
    public AvailableRelease? Available => HasLocalizedFeed && Status is { UpdateAvailable: true, Latest: { } latest } ? latest : null;

    public UpdateService(Worker worker, Func<bool> automatic)
    {
        this.worker = worker;
        this.automatic = automatic;
        // The first check waits until the window and the price-check worker are up.
        firstCheck.Tick += async (_, _) => { firstCheck.Stop(); await CheckAsync(manual: false); };
        timer.Tick += async (_, _) => await CheckAsync(manual: false);
    }

    public void Start()
    {
        firstCheck.Start();
        timer.Start();
    }

    public async Task CheckAsync(bool manual)
    {
        if (checking || Installing || (!manual && !automatic())) return;
        checking = true;
        Changed?.Invoke();
        try
        {
            Status = await worker.SendAsync<UpdateStatus>(new
            {
                // The desktop timer owns the schedule. Revalidate even if the shared
                // updater still has a cached "up to date" result from hours ago.
                action = "update", currentVersion = Program.Version, manual, refresh = true, cachePath = CachePath,
            }, TimeSpan.FromSeconds(30));
        }
        catch (Exception error) when (error is TradeException or IOException or TimeoutException or System.Text.Json.JsonException
            or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            // Offline or a stopped worker: keep the last answer, say nothing until asked.
            if (manual) Status = (Status ?? new UpdateStatus(Program.Version, null, false, null, null, false)) with { Problem = "unavailable" };
        }
        finally
        {
            checking = false;
            if (manual) ManualCheckCompleted?.Invoke();
            Changed?.Invoke();
        }
    }

    /// <summary>One line for Settings: what is installed, what is available, and when GitHub last answered.</summary>
    public string Describe()
    {
        if (Installing) return Progress ?? "Установка обновления…";
        if (checking) return "Проверка обновлений…";
        if (Status is null) return automatic() ? "Проверка GitHub при запуске, открытии из трея и каждые 15 минут." : "Автопроверка отключена.";
        string checkedText = Status.CheckedAt is double at
            ? $" Последняя проверка {DateTimeOffset.FromUnixTimeMilliseconds((long)at).LocalDateTime:g}."
            : "";
        string problem = Status.Problem switch
        {
            "offline" => " Нет соединения с GitHub.",
            "rate-limited" => " GitHub просит подождать перед повторной проверкой.",
            "unavailable" => " Список выпусков на GitHub временно недоступен.",
            _ => "",
        };
        if (Available is { } release) return $"Доступен CHApoe Overlay {release.Version}.{checkedText}{problem}";
        if (Status.Problem is not null) return $"Не удалось проверить версию для Windows.{problem}{checkedText}";
        if (Status.Latest is null) return $"Выпусков для Windows пока нет.{checkedText}{problem}";
        if (Status.FromCache) return $"Последняя известная версия оригинала для Windows — {Status.Latest.Version}.{checkedText}";
        return $"Версия оригинала для Windows — {Status.Latest.Version}.{checkedText}";
    }

    /// <summary>
    /// Downloads, verifies and unpacks the release, then starts its installer
    /// step. Returns true when this app should now quit so it can be replaced.
    /// </summary>
    public async Task<bool> InstallAsync(AvailableRelease release)
    {
        if (!HasLocalizedFeed || Installing) return false;
        Installing = true;
        SetProgress("Подготовка обновления…");
        try
        {
            string target = AppContext.BaseDirectory;
            if (!CanWrite(target))
                throw new UpdateException($"Windows запретила изменение папки CHApoe Overlay ({target}). Скачайте архив вручную.");
            string staged = await DownloadAsync(release);
            var info = new ProcessStartInfo(Path.Combine(staged, "CHApoeOverlay.exe")) { UseShellExecute = false, WorkingDirectory = staged };
            info.ArgumentList.Add(ApplyArgument);
            info.ArgumentList.Add(Environment.ProcessId.ToString());
            info.ArgumentList.Add(target.TrimEnd(Path.DirectorySeparatorChar));
            Process.Start(info)?.Dispose();
            SetProgress("Перезапуск CHApoe Overlay…");
            return true;
        }
        catch (Exception error) when (error is UpdateException or IOException or HttpRequestException or TaskCanceledException
            or UnauthorizedAccessException or InvalidDataException or System.ComponentModel.Win32Exception)
        {
            Installing = false;
            SetProgress(null);
            throw new UpdateException(error is UpdateException ? error.Message : $"Не удалось установить обновление. {error.Message}");
        }
    }

    private void SetProgress(string? text)
    {
        Progress = text;
        Changed?.Invoke();
    }

    private async Task<string> DownloadAsync(AvailableRelease release)
    {
        var download = release.Download;
        if (!download.Url.StartsWith(DownloadPrefix, StringComparison.Ordinal))
            throw new UpdateException("Обновление отсутствует в официальных выпусках ExileWorth на GitHub.");
        if (download.Sha256 is not { Length: 64 } expected)
            throw new UpdateException("На GitHub нет контрольной суммы файла. Проверка невозможна.");

        // Only one update is kept: earlier downloads are removed first.
        TryDelete(UpdatesFolder);
        string folder = Path.Combine(UpdatesFolder, release.Version);
        Directory.CreateDirectory(folder);
        string zip = Path.Combine(folder, download.Name);

        using (var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) })
        {
            http.DefaultRequestHeaders.UserAgent.ParseAdd($"CHApoe-Overlay/{Program.Version}");
            using var response = await http.GetAsync(download.Url, HttpCompletionOption.ResponseHeadersRead);
            response.EnsureSuccessStatusCode();
            await using var input = await response.Content.ReadAsStreamAsync();
            await using var output = File.Create(zip);
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[81920];
            long received = 0;
            int lastPercent = -1;
            int read;
            while ((read = await input.ReadAsync(buffer)) > 0)
            {
                received += read;
                if (received > download.Size) throw new UpdateException("Размер файла превышает указанный на GitHub.");
                hash.AppendData(buffer, 0, read);
                await output.WriteAsync(buffer.AsMemory(0, read));
                int percent = (int)(received * 100 / download.Size);
                if (percent != lastPercent) { lastPercent = percent; SetProgress($"Загрузка CHApoe Overlay {release.Version} · {percent} %"); }
            }
            if (received != download.Size) throw new UpdateException("Файл загружен не полностью. Попробуйте ещё раз.");
            string actual = Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant();
            if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
                throw new UpdateException("Контрольная сумма отличается от указанной на GitHub. Установка отменена.");
        }

        SetProgress("Распаковка обновления…");
        string unpacked = Path.Combine(folder, "unpacked");
        // ExtractToDirectory refuses entries that would land outside the folder.
        await Task.Run(() => ZipFile.ExtractToDirectory(zip, unpacked));
        File.Delete(zip);
        string? app = new[] { unpacked }.Concat(Directory.GetDirectories(unpacked))
            .FirstOrDefault(path => File.Exists(Path.Combine(path, "CHApoeOverlay.exe")) && File.Exists(Path.Combine(path, "worker.cjs")));
        if (app is null) throw new UpdateException("В архиве отсутствует CHApoeOverlay.exe.");
        string? version = FileVersionInfo.GetVersionInfo(Path.Combine(app, "CHApoeOverlay.exe")).ProductVersion?.Split('+')[0];
        if (version != release.Version)
            throw new UpdateException($"Версия в архиве ({version ?? "неизвестна"}) отличается от ожидаемой ({release.Version}).");
        return app;
    }

    private static bool CanWrite(string folder)
    {
        string probe = Path.Combine(folder, $".update-check-{Environment.ProcessId}");
        try
        {
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return false; }
    }

    internal static void TryDelete(string path)
    {
        try { if (Directory.Exists(path)) Directory.Delete(path, recursive: true); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    /// <summary>After an update: removes the replaced files and the unpacked download once their processes are gone.</summary>
    public static void CleanUpAfterUpdate()
    {
        _ = Task.Run(async () =>
        {
            for (int attempt = 0; attempt < 5; attempt++)
            {
                await Task.Delay(TimeSpan.FromSeconds(3));
                TryDelete(Path.Combine(AppContext.BaseDirectory, UpdateApplier.BackupFolderName));
                TryDelete(UpdatesFolder);
                if (!Directory.Exists(UpdatesFolder)) return;
            }
        });
    }

    public void Dispose()
    {
        timer.Dispose();
        firstCheck.Dispose();
    }
}

internal sealed class UpdateException(string message) : Exception(message);

/// <summary>
/// The installer step, run from the unpacked new version:
/// <c>CHApoeOverlay.exe --apply-update &lt;pid&gt; &lt;folder&gt; [--no-launch]</c>.
/// Exit codes: 0 installed, 2 bad arguments, 3 the old copy did not exit, 4 copying failed (rolled back).
/// </summary>
internal static class UpdateApplier
{
    public const string BackupFolderName = ".previous";

    public static int Run(string[] args)
    {
        if (args.Length < 3 || !int.TryParse(args[1], out int pid)) return 2;
        string target = Path.GetFullPath(args[2]);
        bool launch = !args.Contains("--no-launch");
        string source = Path.GetFullPath(AppContext.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
        // Only ever overwrite an ExileWorth folder, and never the unpacked copy itself.
        if (!File.Exists(Path.Combine(target, "CHApoeOverlay.exe")) ||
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

        string backup = Path.Combine(target, BackupFolderName);
        UpdateService.TryDelete(backup);
        var replaced = new List<(string Target, string? Backup)>();
        try
        {
            foreach (string file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
            {
                string relative = Path.GetRelativePath(source, file);
                string destination = Path.Combine(target, relative);
                string? saved = null;
                Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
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
            Fail(target, launch, $"Ошибка установки обновления ({error.Message}). Текущая версия сохранена.");
            return 4;
        }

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
