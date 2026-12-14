namespace ExileWorth.Windows;

/// <summary>
/// Currency art from GGG's static trade data, loaded at runtime from their CDN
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

    /// <summary>Raised on the UI thread whenever another icon becomes available.</summary>
    public static event Action? Changed;

    static CurrencyIcons()
    {
        Http.DefaultRequestHeaders.UserAgent.ParseAdd(
            $"ExileWorth/{Application.ProductVersion.Split('+')[0]} (+https://github.com/wild-butterfly/ExileWorth)");
    }

    public static Image? Get(string id)
    {
        return urls is not null && urls.TryGetValue(id, out var url) ? GetUrl(url) : null;
    }

    /// <summary>An icon by its GGG CDN URL (market items carry their own URLs).</summary>
    public static Image? GetUrl(string? url)
    {
        if (string.IsNullOrEmpty(url)) return null;
        if (Images.TryGetValue(url, out var image)) return image;
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps &&
            uri.Host is "web.poecdn.com" or "web2.poecdn.com" or "web3.poecdn.com")
            _ = DownloadAsync(url);
        return null;
    }

    /// <summary>Loads the id → URL catalog once. Safe to call repeatedly; failures retry next call.</summary>
    public static Task LoadAsync(Worker worker, string game, IEnumerable<string>? warm = null)
    {
        if (activeGame != game)
        {
            activeGame = game;
            urls = null;
            loading = null;
            Changed?.Invoke();
        }
        if (urls is not null)
        {
            foreach (var id in warm ?? []) Get(id);
            return Task.CompletedTask;
        }
        return loading ??= LoadCatalogAsync(worker, game, warm);
    }

    private static async Task LoadCatalogAsync(Worker worker, string game, IEnumerable<string>? warm)
    {
        try
        {
            var catalog = await worker.SendAsync<Dictionary<string, string>>(new { action = "icons", game });
            if (game != activeGame) return;
            urls = catalog
                .Where(entry => Uri.TryCreate(entry.Value, UriKind.Absolute, out var uri) &&
                    uri.Scheme == Uri.UriSchemeHttps && uri.Host == "web.poecdn.com")
                .ToDictionary(entry => entry.Key, entry => entry.Value);
            foreach (var id in warm ?? []) Get(id);
            Changed?.Invoke();
        }
        catch (Exception)
        {
            // Icons are decoration; text labels still identify every currency.
        }
        finally { if (activeGame == game) loading = null; }
    }

    private static async Task DownloadAsync(string url)
    {
        if (RetryAfter.GetValueOrDefault(url) > DateTime.UtcNow || !Pending.Add(url)) return;
        try
        {
            byte[] bytes = await Http.GetByteArrayAsync(url);
            using var stream = new MemoryStream(bytes);
            using var source = Image.FromStream(stream);
            Images[url] = new Bitmap(source);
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
