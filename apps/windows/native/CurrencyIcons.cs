namespace ExileWorth.Windows;

/// <summary>
/// Currency art from the trade catalogue or the PoE 2 exchange fallback, loaded on demand
/// (as on macOS) so the app never redistributes the game's artwork.
/// </summary>
internal static class CurrencyIcons
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };
    private static readonly Dictionary<string, Image> Images = [];
    private static readonly HashSet<string> Pending = [];
    private static Dictionary<string, string>? urls;
    private static Task? loading;
    private static string? activeGame;
    private static readonly Dictionary<string, DateTime> RetryAfter = [];
    private static readonly Dictionary<string, long> CatalogRetryAfter = [];

    /// <summary>Raised on the UI thread whenever another icon becomes available.</summary>
    public static event Action? Changed;

    static CurrencyIcons()
    {
        Http.DefaultRequestHeaders.UserAgent.ParseAdd(
            $"CHApoe-Overlay/{Application.ProductVersion.Split('+')[0]} (+https://github.com/RacerCHA/ExileWorth-RU)");
    }

    public static Image? Get(string id)
    {
        return (urls is not null && urls.TryGetValue(id, out var url) ? GetUrl(url) : null) ?? CurrencyText.Icon(id);
    }

    /// <summary>An icon by its approved CDN URL (market items carry their own URLs).</summary>
    public static Image? GetUrl(string? url)
    {
        if (string.IsNullOrEmpty(url)) return null;
        if (Images.TryGetValue(url, out var image)) return image;
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps &&
            (uri.Host is "web.poecdn.com" or "web2.poecdn.com" or "web3.poecdn.com" || IsExchangeArt(uri)))
            _ = DownloadAsync(url, IsExchangeArt(uri));
        return null;
    }

    /// <summary>Switch the displayed game without making a trade request.</summary>
    public static void SelectGame(string game)
    {
        if (activeGame == game) return;
        activeGame = game;
        urls = null;
        loading = null;
        Changed?.Invoke();
    }

    /// <summary>Wait for actual listings before spending any budget on artwork.</summary>
    public static Task LoadAsync(Worker worker, string game, IEnumerable<string>? warm = null)
    {
        SelectGame(game);
        if (CatalogRetryAfter.GetValueOrDefault(game) > Environment.TickCount64 || warm?.ToArray() is not { Length: > 0 } ids)
            return Task.CompletedTask;
        if (urls is not null)
        {
            foreach (var id in ids) Get(id);
            return Task.CompletedTask;
        }
        return loading ??= LoadCatalogAsync(worker, game, ids);
    }

    private static async Task LoadCatalogAsync(Worker worker, string game, string[] warm)
    {
        try
        {
            var catalog = await worker.SendAsync<Dictionary<string, string>>(new { action = "icons", game });
            if (game != activeGame) return;
            urls = catalog
                .Where(entry => Uri.TryCreate(entry.Value, UriKind.Absolute, out var uri) &&
                    uri.Scheme == Uri.UriSchemeHttps && uri.Host == "web.poecdn.com")
                .ToDictionary(entry => entry.Key, entry => entry.Value);
            foreach (var id in warm) Get(id);
            Changed?.Invoke();
        }
        catch (Exception error)
        {
            // Text labels are usable without artwork. Don't retry on every item.
            var delay = (error as TradeException)?.RetryAfterMs ?? 0;
            CatalogRetryAfter[game] = Environment.TickCount64 + (long)Math.Max(60_000, delay);
        }
        finally { if (activeGame == game) loading = null; }
    }

    private static bool IsExchangeArt(Uri uri) =>
        uri.Host == "assets.poe.ninja" && uri.IsDefaultPort && uri.UserInfo.Length == 0 &&
        uri.AbsolutePath.StartsWith("/poe2/items/", StringComparison.Ordinal) &&
        uri.AbsolutePath.EndsWith(".webp", StringComparison.OrdinalIgnoreCase);

    // GDI+ cannot read WebP. Use the Windows Imaging Component for these icons.
    private static Bitmap DecodeWebP(Stream stream)
    {
        var frame = System.Windows.Media.Imaging.BitmapFrame.Create(stream,
            System.Windows.Media.Imaging.BitmapCreateOptions.None,
            System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
        var pixels = new System.Windows.Media.Imaging.FormatConvertedBitmap(frame,
            System.Windows.Media.PixelFormats.Pbgra32, null, 0);
        var bitmap = new Bitmap(pixels.PixelWidth, pixels.PixelHeight, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        try
        {
            var data = bitmap.LockBits(new Rectangle(Point.Empty, bitmap.Size),
                System.Drawing.Imaging.ImageLockMode.WriteOnly, bitmap.PixelFormat);
            try { pixels.CopyPixels(System.Windows.Int32Rect.Empty, data.Scan0, data.Stride * data.Height, data.Stride); }
            finally { bitmap.UnlockBits(data); }
            return bitmap;
        }
        catch { bitmap.Dispose(); throw; }
    }

    private static async Task DownloadAsync(string url, bool webP)
    {
        if (RetryAfter.GetValueOrDefault(url) > DateTime.UtcNow || !Pending.Add(url)) return;
        try
        {
            byte[] bytes = await Http.GetByteArrayAsync(url);
            using var stream = new MemoryStream(bytes);
            if (webP) Images[url] = DecodeWebP(stream);
            else
            {
                using var source = Image.FromStream(stream);
                Images[url] = new Bitmap(source);
            }
            RetryAfter.Remove(url);
            Changed?.Invoke();
        }
        catch (Exception)
        {
            RetryAfter[url] = DateTime.UtcNow.AddSeconds(30);
        }
        finally
        {
            Pending.Remove(url);
        }
    }
}
