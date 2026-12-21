using ExileWorth.Windows;
using System.Drawing.Imaging;
using System.Net;

internal static class IconChecks
{
    private sealed class Fixture(byte[] data) : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Interlocked.Increment(ref Calls);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(data) });
        }
    }

    private static void Drain()
    {
        var deadline = Environment.TickCount64 + 5000;
        while (CurrencyIcons.PendingCount > 0)
        {
            if (Environment.TickCount64 > deadline) throw new Exception("Icon read did not finish.");
            Application.DoEvents();
            Thread.Sleep(1);
        }
    }

    public static void Verify()
    {
        const string url = "https://web.poecdn.com/gen/image/test/fixture.png";
        foreach (var invalid in new[] {
            "http://web.poecdn.com/image/test.png", "https://web.poecdn.com.example/image/test.png",
            "https://web.poecdn.com:8443/image/test.png", "https://user@web.poecdn.com/image/test.png",
            "https://assets.poe.ninja/poe2/items/currency/old.webp", "https://web.poecdn.com/image/../x.png",
            "https://web.poecdn.com/gen/image/x.gif", "file:///image/secret.png"
        })
            if (ItemArtCache.Allowed(invalid)) throw new Exception("Unexpected CDN URL accepted.");

        // Test loading with an isolated, non-game URL. Screenshots only use actual CDN cache entries.
        var directory = Directory.CreateTempSubdirectory("chapoe-icons-");
        try
        {
            using var png = new MemoryStream();
            using (var original = new Bitmap(11, 29)) original.Save(png, ImageFormat.Png);
            var fixture = new Fixture(png.ToArray());
            using var http = new HttpClient(fixture);
            var cache = new ItemArtCache(directory.FullName, http);
            CurrencyIcons.Cache = cache;
            string file = cache.FileName(url);
            File.WriteAllText(file, "bad cached data");
            int expected = Environment.CurrentManagedThreadId, changedOn = 0;
            void Changed() => changedOn = Environment.CurrentManagedThreadId;
            CurrencyIcons.Changed += Changed;
            try
            {
                for (int i = 0; i < 10; i++) CurrencyIcons.GetUrl(url);
                Drain();
                if (fixture.Calls != 1 || changedOn != expected || CurrencyIcons.GetUrl(url) is not { Width: 11, Height: 29 })
                    throw new Exception("Icon requests did not coalesce, decode or notify on the UI thread.");
            }
            finally { CurrencyIcons.Changed -= Changed; }
            var offline = new ItemArtCache(directory.FullName, null);
            using var hit = offline.LoadAsync(url).GetAwaiter().GetResult();
            if (hit is not { Width: 11, Height: 29 } || !File.ReadAllBytes(file).SequenceEqual(png.ToArray()))
                throw new Exception("Offline cache lost the original PNG.");
            if (offline.LoadAsync(url.Replace("test", "revised")).GetAwaiter().GetResult() != null)
                throw new Exception("New icon URL reused stale artwork.");
            File.WriteAllBytes(file, new byte[ItemArtCache.Limit + 1]);
            if (offline.LoadAsync(url).GetAwaiter().GetResult() != null)
                throw new Exception("Oversized cache entry accepted.");
        }
        finally
        {
            CurrencyIcons.Cache = new ItemArtCache(ItemArtCache.DefaultDirectory, null);
            directory.Delete(recursive: true);
        }
        CurrencyIcons.SelectGame("poe2");
        foreach (var id in new[] { "vaal", "transmute", "perfect-chaos-orb", "Greater Resolve Rune", "Amethyst Ring", "Crude Bow", "Thief's Torment" })
            CurrencyIcons.Get(id);
        Drain();
        using var worker = new Worker();
        if (!CurrencyIcons.LoadAsync(worker, "poe2", ["exalted", "chaos", "divine"]).IsCompletedSuccessfully)
            throw new Exception("Known icons consumed a trade catalogue request.");
        if (CurrencyIcons.Get("unknown-item-without-art") != null)
            throw new Exception("Missing original must fall back to text.");
        var orb = CurrencyIcons.Get("exalted");
        if (!ReferenceEquals(orb, CurrencyIcons.Get("Сфера возвышения"))) throw new Exception("Alias mismatch.");
        CurrencyIcons.SelectGame("poe1");
        if (CurrencyIcons.Get("exalted") != null) throw new Exception("PoE 2 artwork leaked to PoE 1.");
        CurrencyIcons.SelectGame("poe2");
    }
}
