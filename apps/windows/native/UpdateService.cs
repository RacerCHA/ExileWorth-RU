using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using Microsoft.Win32;

namespace ExileWorth.Windows;

internal record ReleaseDownload(string Name, string Url, long Size, string? Sha256);
internal record AvailableRelease(string Version, string Tag, string Name, string PageUrl, string? PublishedAt,
    string Notes, ReleaseDownload Download, ReleaseDownload Setup);
internal record UpdateStatus(string CurrentVersion, AvailableRelease? Latest, bool UpdateAvailable, double? CheckedAt,
    string? Problem, bool FromCache);

/// <summary>
/// A successful check may prefetch an update. Only explicit tray Exit or
/// a manual install can switch versions. Hiding or changing game never does.
/// </summary>
internal sealed class UpdateService : IDisposable
{
    public const string ApplyArgument = "--apply-update";
    public const string UpdatedArgument = "--updated";
    internal const string Feed = "https://github.com/RacerCHA/ExileWorth-RU/releases";
    public const string ReleasesPage = Feed + "/latest";
    private const string InstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ExileWorthRU";
    private const string ArchiveRoot = "CHApoe-Overlay-Windows-x64";
    private static readonly string DataFolder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vaaluation");
    private static readonly string CachePath = Path.Combine(DataFolder, "chapoe-release.json");
    private static readonly string UpdatesFolder = Path.Combine(DataFolder, "chapoe-updates");
    private static readonly string NotifiedPath = Path.Combine(DataFolder, "chapoe-notified.txt");
    private sealed record Package(AvailableRelease Release, string File, bool Installed);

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

    // Keep an update check off the price-check pipe, even on a slow network.
    private readonly Worker worker = new();
    private readonly Func<bool> automatic;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 15 * 60 * 1000 };
    private readonly System.Windows.Forms.Timer firstCheck = new() { Interval = 3000 };
    private readonly CancellationTokenSource lifetime = new();
    private CancellationTokenSource? background;
    private Package? staged;
    private DateTime retryDownload;
    private bool disposed;

    public UpdateStatus? Status { get; private set; }
    public bool Checking { get; private set; }
    public event Action? ManualCheckCompleted;
    public bool Installing { get; private set; }
    public event Action? Changed;
    public string? Progress { get; private set; }
    public bool Ready => staged is not null;
    public bool Scheduled => Ready && automatic();
    public AvailableRelease? Available => staged?.Release ??
        (Status is { UpdateAvailable: true, Problem: null, FromCache: false, Latest: { } latest } &&
         ValidRelease(latest, Program.Version) ? latest : null);

    public UpdateService(Func<bool> automatic)
    {
        this.automatic = automatic;
        firstCheck.Tick += async (_, _) => { firstCheck.Stop(); await CheckAsync(manual: false); };
        timer.Tick += async (_, _) => await CheckAsync(manual: false);
    }

    public void Start()
    {
        firstCheck.Start();
        timer.Start();
        _ = Task.Run(RemoveOldPackages);
    }

    public void AutomaticChanged()
    {
        if (!automatic()) background?.Cancel();
        else _ = CheckAsync(manual: false);
        Notify();
    }

    private void Notify()
    {
        if (!disposed) Changed?.Invoke();
    }

    public async Task CheckAsync(bool manual)
    {
        if (disposed || Checking || Installing || (!manual && !automatic())) return;
        Checking = true;
        Progress = null;
        Notify();
        try
        {
            Status = await worker.SendAsync<UpdateStatus>(new
            {
                action = "update", currentVersion = Program.Version, manual, refresh = true, cachePath = CachePath,
            }, TimeSpan.FromSeconds(30));
            // An unlisted or superseded release should not be installed on exit.
            if (Status is { Problem: null, FromCache: false } && staged is { } package &&
                (!Status.UpdateAvailable || Status.Latest != package.Release)) staged = null;
        }
        catch (Exception error) when (error is TradeException or IOException or TimeoutException or System.Text.Json.JsonException
            or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            Status = new UpdateStatus(Program.Version, null, false, null, "unavailable", false);
        }
        finally
        {
            worker.Dispose();
            Checking = false;
            if (manual && !disposed) ManualCheckCompleted?.Invoke();
            Notify();
        }
        if (manual || disposed || !automatic() || Ready || Available is not { } latest || DateTime.UtcNow < retryDownload) return;
        try { await PrepareAsync(latest, automaticDownload: true); }
        catch (UpdateException error)
        {
            retryDownload = DateTime.UtcNow.AddMinutes(30);
            SetProgress(error.Message);
        }
    }

    public string Describe()
    {
        if (Installing) return Progress ?? "Установка обновления…";
        if (Checking) return "Проверка обновлений на GitHub…";
        if (Ready) return Scheduled ? $"Версия {Available!.Version} проверена. Установится при выходе через меню в трее."
            : $"Версия {Available!.Version} загружена. Автоматическая установка отключена.";
        if (Status is null) return automatic() ? "Автопроверка при запуске и каждые 15 минут." : "Автообновление отключено.";
        string checkedText = Status.CheckedAt is > 0 and < 253402300800000
            ? $" Проверено {DateTimeOffset.FromUnixTimeMilliseconds((long)Status.CheckedAt).LocalDateTime:g}."
            : "";
        if (Available is { } release) return Progress ?? $"Доступен CHApoe Overlay {release.Version}.{checkedText}";
        return Status.Problem switch
        {
            "offline" => "Нет соединения с GitHub." + checkedText,
            "rate-limited" => "GitHub просит подождать перед повторной проверкой." + checkedText,
            not null => "Список выпусков на GitHub временно недоступен." + checkedText,
            _ when Status.UpdateAvailable => "Выпуск не прошёл проверку источника или файлов.",
            _ when Status.Latest is null => "Нет подходящих выпусков CHApoe Overlay для Windows." + checkedText,
            _ => "Установлена актуальная версия." + checkedText
        };
    }

    internal static bool ValidRelease(AvailableRelease release, string current)
    {
        if (!Version.TryParse(release.Version, out var version) || version.Build < 0 || version.Revision != -1 ||
            release.Version != version.ToString() || !Version.TryParse(current, out var installed) || version <= installed ||
            release.Tag != "v" + release.Version || release.PageUrl != Feed + "/tag/" + release.Tag) return false;
        bool Valid(ReleaseDownload? file, string suffix) => file is { Size: > 0 and <= 536870912, Sha256.Length: 64 } &&
            file.Sha256.All(char.IsAsciiHexDigit) && file.Name == $"CHApoe-Overlay-{release.Version}-{suffix}" &&
            file.Url == $"{Feed}/download/{release.Tag}/{file.Name}";
        return Valid(release.Setup, "Setup.exe") && Valid(release.Download, "Windows-x64.zip");
    }

    internal static bool IsInstalled(string target)
    {
        using var root = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64);
        using var key = root.OpenSubKey(InstallKey);
        return key?.GetValue("InstallLocation") is string registered && !string.IsNullOrWhiteSpace(registered) &&
            string.Equals(Path.TrimEndingDirectorySeparator(Path.GetFullPath(registered)),
                Path.TrimEndingDirectorySeparator(Path.GetFullPath(target)), StringComparison.OrdinalIgnoreCase);
    }

    private void SetProgress(string? text)
    {
        Progress = text;
        Notify();
    }

    private static bool Recoverable(Exception error) => error is IOException or HttpRequestException or OperationCanceledException
        or UnauthorizedAccessException or InvalidDataException or System.ComponentModel.Win32Exception or UpdateException
        or System.Security.SecurityException or NotSupportedException or ArgumentException or CryptographicException;

    private async Task PrepareAsync(AvailableRelease release, bool automaticDownload)
    {
        if (!ValidRelease(release, Program.Version)) throw new UpdateException("Неверные данные выпуска на GitHub.");
        Installing = true;
        SetProgress($"Загрузка CHApoe Overlay {release.Version}…");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromMinutes(10));
        if (automaticDownload) background = timeout;
        string folder = Path.Combine(UpdatesFolder, Guid.NewGuid().ToString("N"));
        try
        {
            bool installed = IsInstalled(AppContext.BaseDirectory);
            var asset = installed ? release.Setup : release.Download;
            EnsureWritable(AppContext.BaseDirectory);
            Directory.CreateDirectory(folder);
            string file = Path.Combine(folder, asset.Name);
            using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
            http.DefaultRequestHeaders.UserAgent.ParseAdd($"CHApoe-Overlay/{Program.Version}");
            using var response = await OpenAssetAsync(http, asset, timeout.Token);
            await using var input = await response.Content.ReadAsStreamAsync(timeout.Token);
            await using var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, true);
            int last = -1;
            await CopyVerifiedAsync(input, output, asset, percent =>
            {
                if (last == percent) return;
                last = percent;
                SetProgress($"Загрузка CHApoe Overlay {release.Version} · {percent} %");
            }, timeout.Token);
            await output.FlushAsync(timeout.Token);
            timeout.Token.ThrowIfCancellationRequested();
            if (!disposed && (!automaticDownload || automatic())) staged = new Package(release, file, installed);
        }
        catch (Exception error) when (Recoverable(error))
        {
            TryDelete(folder);
            if (disposed || automaticDownload && !automatic()) return;
            throw new UpdateException(error is UpdateException ? error.Message : "Не удалось загрузить обновление. " + error.Message);
        }
        finally
        {
            Installing = false;
            background = null;
            SetProgress(null);
        }
    }

    internal static bool TrustedRedirect(Uri uri) => uri.IsAbsoluteUri && uri.Scheme == "https" && uri.IsDefaultPort &&
        uri.UserInfo.Length == 0 && uri.Host is "release-assets.githubusercontent.com" or "objects.githubusercontent.com";

    private static async Task<HttpResponseMessage> OpenAssetAsync(HttpClient client, ReleaseDownload file, CancellationToken token)
    {
        using var origin = await client.GetAsync(file.Url, HttpCompletionOption.ResponseHeadersRead, token);
        if (origin.StatusCode is not (HttpStatusCode.Redirect or HttpStatusCode.TemporaryRedirect or HttpStatusCode.SeeOther) ||
            origin.Headers.Location is not { } location || !TrustedRedirect(location))
            throw new UpdateException("GitHub не выдал проверенную ссылку на файл обновления.");
        var response = await client.GetAsync(location, HttpCompletionOption.ResponseHeadersRead, token);
        if (response.StatusCode == HttpStatusCode.OK) return response;
        response.Dispose();
        throw new UpdateException("Не удалось получить файл обновления с GitHub.");
    }

    internal static async Task CopyVerifiedAsync(Stream input, Stream output, ReleaseDownload file, Action<int> progress,
        CancellationToken token)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[81920];
        long received = 0;
        int read;
        while ((read = await input.ReadAsync(buffer, token)) > 0)
        {
            received += read;
            if (received > file.Size) throw new UpdateException("Размер файла превышает указанный на GitHub.");
            hash.AppendData(buffer, 0, read);
            await output.WriteAsync(buffer.AsMemory(0, read), token);
            progress((int)(received * 100 / file.Size));
        }
        if (received != file.Size) throw new UpdateException("Файл загружен не полностью.");
        CheckHash(file, hash.GetHashAndReset());
    }

    private static void CheckHash(ReleaseDownload file, byte[] digest)
    {
        if (!string.Equals(Convert.ToHexString(digest), file.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new UpdateException("Контрольная сумма SHA-256 не совпадает с GitHub. Установка отменена.");
    }

    public async Task<bool> InstallAsync(AvailableRelease release, bool restart)
    {
        if (disposed || Installing || Available != release || !ValidRelease(release, Program.Version)) return false;
        if (staged is null && restart) await PrepareAsync(release, automaticDownload: false);
        if (disposed || staged is not { } package || package.Release != release) return false;
        Installing = true;
        SetProgress("Проверка SHA-256 и подготовка установки…");
        try
        {
            // A file may have sat on disk for hours. Verify again on the same
            // locked handle that we pass to the ZIP reader or hold through launch.
            var asset = package.Installed ? release.Setup : release.Download;
            await using var file = new FileStream(package.File, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, true);
            if (file.Length != asset.Size || IsInstalled(AppContext.BaseDirectory) != package.Installed)
                throw new UpdateException("Изменился файл обновления или папка приложения.");
            CheckHash(asset, await SHA256.HashDataAsync(file, lifetime.Token));
            ProcessStartInfo info;
            if (package.Installed) info = SetupCommand(package.File, restart);
            else
            {
                SetProgress("Распаковка обновления…");
                file.Position = 0;
                var directory = Path.Combine(Path.GetDirectoryName(package.File)!, Guid.NewGuid().ToString("N"));
                var app = await Task.Run(() => UnpackPortable(file, directory, release.Version), lifetime.Token);
                info = PortableCommand(app, AppContext.BaseDirectory, restart);
            }
            lifetime.Token.ThrowIfCancellationRequested();
            using var process = Process.Start(info) ?? throw new UpdateException("Не удалось запустить обновление.");
            return true;
        }
        catch (Exception error) when (Recoverable(error))
        {
            staged = null;
            Installing = false;
            SetProgress(null);
            throw new UpdateException(error is UpdateException ? error.Message : "Ошибка обновления. " + error.Message);
        }
    }

    internal static ProcessStartInfo SetupCommand(string file, bool restart)
    {
        var info = new ProcessStartInfo(file) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(file)! };
        info.ArgumentList.Add("/S");
        info.ArgumentList.Add("/UPGRADE=" + Environment.ProcessId);
        if (restart) info.ArgumentList.Add("/RELAUNCH=1");
        return info;
    }

    internal static ProcessStartInfo PortableCommand(string source, string target, bool restart)
    {
        var info = new ProcessStartInfo(Path.Combine(source, "CHApoeOverlay.exe")) { UseShellExecute = false, WorkingDirectory = source };
        info.ArgumentList.Add(ApplyArgument);
        info.ArgumentList.Add(Environment.ProcessId.ToString());
        info.ArgumentList.Add(Path.TrimEndingDirectorySeparator(target));
        if (!restart) info.ArgumentList.Add("--no-launch");
        return info;
    }

    internal static string UnpackPortable(Stream input, string folder, string version)
    {
        using var archive = new ZipArchive(input, ZipArchiveMode.Read, leaveOpen: true);
        long bytes = 0;
        if (archive.Entries.Count > 4096 || Directory.Exists(folder))
            throw new UpdateException("Неверный архив или папка обновления.");
        foreach (var entry in archive.Entries)
        {
            var name = entry.FullName;
            if (!name.StartsWith(ArchiveRoot + "/", StringComparison.Ordinal) ||
                (entry.ExternalAttributes & (int)FileAttributes.ReparsePoint) != 0 ||
                ((entry.ExternalAttributes >> 16) & 0xF000) == 0xA000 ||
                name.TrimEnd('/').Split('/').Any(segment => segment.Length == 0 || segment[0] == '.' || segment[^1] == '.' ||
                    !segment.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.')) ||
                (bytes += entry.Length) > 1024L * 1024 * 1024)
                throw new UpdateException("Некорректная структура переносной версии.");
        }
        archive.ExtractToDirectory(folder);
        string app = Path.Combine(folder, ArchiveRoot);
        string exe = Path.Combine(app, "CHApoeOverlay.exe");
        if (!File.Exists(exe) || !File.Exists(Path.Combine(app, "worker.cjs")) || !File.Exists(Path.Combine(app, "node.exe")) ||
            FileVersionInfo.GetVersionInfo(exe).ProductVersion?.Split('+')[0] != version)
            throw new UpdateException("В архиве отсутствуют файлы CHApoe Overlay нужной версии.");
        return app;
    }

    private static void EnsureWritable(string folder)
    {
        string probe = Path.Combine(folder, ".chapoe-write-" + Guid.NewGuid().ToString("N"));
        using var file = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
    }

    internal static void TryDelete(string path)
    {
        try { if (Directory.Exists(path)) Directory.Delete(path, recursive: true); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    private static void RemoveOldPackages()
    {
        try
        {
            if (!Directory.Exists(UpdatesFolder)) return;
            foreach (string path in Directory.EnumerateDirectories(UpdatesFolder))
                if (Guid.TryParseExact(Path.GetFileName(path), "N", out _) &&
                    Directory.GetCreationTimeUtc(path) < DateTime.UtcNow.AddDays(-1)) TryDelete(path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public void Dispose()
    {
        disposed = true;
        lifetime.Cancel();
        worker.Dispose();
        timer.Dispose();
        firstCheck.Dispose();
        lifetime.Dispose();
    }
}
