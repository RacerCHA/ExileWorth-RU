namespace ExileWorth.Windows;

/// <summary>Original item art, fetched from the game's CDN independently of trade searches.</summary>
internal static class CurrencyIcons
{
    private static readonly Dictionary<string, Image> Images = [];
    private static readonly Queue<string> InsertionOrder = [];
    private static readonly HashSet<string> Pending = [];
    private static readonly SemaphoreSlim Slots = new(4);
    private static readonly Dictionary<string, long> RetryAfter = [];
    private static readonly Dictionary<string, long> CatalogRetryAfter = [];
    private static readonly Dictionary<string, Dictionary<string, string>> Catalogs = [];
    private static readonly Dictionary<string, Task> Loading = [];
    private static string? activeGame;

    internal static ItemArtCache Cache { get; set; } = CreateCache();
    internal static int PendingCount => Pending.Count;

    /// <summary>Raised on the UI thread whenever another icon becomes available.</summary>
    public static event Action? Changed;

    private static ItemArtCache CreateCache()
    {
        var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
        {
            Timeout = TimeSpan.FromSeconds(12),
            MaxResponseContentBufferSize = ItemArtCache.Limit
        };
        http.DefaultRequestHeaders.UserAgent.ParseAdd(
            $"CHApoe-Overlay/{Application.ProductVersion.Split('+')[0]} (+https://github.com/RacerCHA/ExileWorth-RU)");
        return new ItemArtCache(ItemArtCache.DefaultDirectory, http);
    }

    private static string? Lookup(string id)
    {
        if (activeGame == null) return null;
        // Never substitute a PoE 2 image in a PoE 1 search, even for the same trade id.
        var catalog = Catalogs.GetValueOrDefault(activeGame);
        if (activeGame == "poe2")
        {
            string? indexed = CurrencyText.IconUrl(id);
            if (indexed != null && !RetryAfter.ContainsKey(indexed)) return indexed;
            return catalog?.GetValueOrDefault(CurrencyText.IconKey(id) ?? id) ?? indexed;
        }
        return catalog?.GetValueOrDefault(id);
    }

    public static Image? Get(string id) => GetUrl(Lookup(id));

    /// <summary>An icon by its approved CDN URL (market items carry their own URLs).</summary>
    public static Image? GetUrl(string? url)
    {
        if (string.IsNullOrEmpty(url)) return null;
        if (Images.TryGetValue(url, out var image)) return image;
        if (Pending.Count < 48 && !Pending.Contains(url) && ItemArtCache.Allowed(url) &&
            RetryAfter.GetValueOrDefault(url) <= Environment.TickCount64)
        {
            Pending.Add(url);
            _ = LoadImageAsync(url);
        }
        return null;
    }

    /// <summary>Prime common currencies without a request to the trade API.</summary>
    public static void SelectGame(string game)
    {
        if (activeGame == game) return;
        activeGame = game;
        if (game == "poe2")
            foreach (var id in new[] { "exalted", "divine", "chaos", "regal", "alch", "aug" }) Get(id);
        Changed?.Invoke();
    }

    // A CDN outage is not a reason to spend the player's trade quota. Only ask
    // for a live catalogue when a listing actually needs an unknown currency.
    public static Task LoadAsync(Worker worker, string game, IEnumerable<string>? warm = null)
    {
        SelectGame(game);
        if (warm?.Distinct().ToArray() is not { Length: > 0 } ids) return Task.CompletedTask;
        foreach (var id in ids) Get(id);
        if (Catalogs.ContainsKey(game) || CatalogRetryAfter.GetValueOrDefault(game) > Environment.TickCount64 ||
            ids.All(id => Lookup(id) != null)) return Task.CompletedTask;
        if (Loading.TryGetValue(game, out var task)) return task;
        return Loading[game] = LoadCatalogAsync(worker, game, ids);
    }

    private static async Task LoadCatalogAsync(Worker worker, string game, string[] warm)
    {
        // Register the in-flight task before the worker can complete synchronously.
        await Task.Yield();
        try
        {
            var catalog = await worker.SendAsync<Dictionary<string, string>>(new { action = "icons", game });
            Catalogs[game] = catalog.Where(entry => ItemArtCache.Allowed(entry.Value))
                .ToDictionary(entry => entry.Key, entry => entry.Value);
            if (game != activeGame) return;
            foreach (var id in warm) Get(id);
            Changed?.Invoke();
        }
        catch (Exception error)
        {
            var delay = (error as TradeException)?.RetryAfterMs ?? 0;
            CatalogRetryAfter[game] = Environment.TickCount64 + (long)Math.Max(60_000, delay);
        }
        finally { Loading.Remove(game); }
    }

    private static async Task LoadImageAsync(string url)
    {
        // Everything except the disk/network/decode work stays on the UI thread.
        await Task.Yield();
        await Slots.WaitAsync();
        try
        {
            var image = await Task.Run(() => Cache.LoadAsync(url));
            if (image == null)
            {
                RetryAfter[url] = Environment.TickCount64 + 60_000;
                return;
            }
            // Controls may retain a reference to an evicted image until the next repaint.
            if (Images.Count >= 384) Images.Remove(InsertionOrder.Dequeue());
            InsertionOrder.Enqueue(url);
            Images[url] = image;
            RetryAfter.Remove(url);
        }
        catch (Exception)
        {
            RetryAfter[url] = Environment.TickCount64 + 60_000;
            return;
        }
        finally
        {
            Slots.Release();
            Pending.Remove(url);
        }
        Changed?.Invoke();
    }
}
