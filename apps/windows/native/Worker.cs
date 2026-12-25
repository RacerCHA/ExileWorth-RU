using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace ExileWorth.Windows;

internal sealed class Worker : IDisposable
{
    private Process? process;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    // One pipe carries one request at a time; overlapping writes would pair
    // a response with the wrong caller.
    private readonly SemaphoreSlim gate = new(1, 1);

    public void Interrupt(bool superseded)
    {
        if (gate.CurrentCount != 0) return;
        try
        {
            if (process is { HasExited: false })
                process.StandardInput.WriteLine(superseded ? "!cancel" : "!priority");
        }
        catch (Exception error) when (error is IOException or InvalidOperationException) { }
    }

    public async Task<T> SendAsync<T>(object request, TimeSpan? timeout = null, Action<string>? progress = null)
    {
        await gate.WaitAsync();
        try { return await SendOnceAsync<T>(request, timeout, progress); }
        finally { gate.Release(); }
    }

    private async Task<T> SendOnceAsync<T>(object request, TimeSpan? timeout, Action<string>? progress)
    {
        process ??= Start();
        try
        {
            await process.StandardInput.WriteLineAsync(JsonSerializer.Serialize(request, Json));
            while (true)
            {
                string line = await process.StandardOutput.ReadLineAsync().WaitAsync(timeout ?? TimeSpan.FromSeconds(100))
                    ?? throw new IOException("Служба поиска остановлена.");
                using var response = JsonDocument.Parse(line);
                if (response.RootElement.TryGetProperty("progress", out var message))
                {
                    progress?.Invoke(message.GetString() ?? "");
                    continue;
                }
                if (response.RootElement.TryGetProperty("error", out var error))
                    throw new TradeException(error.GetString() ?? "Ошибка запроса к сайту торговли.",
                        response.RootElement.TryGetProperty("code", out var code) ? code.GetString() : null,
                        response.RootElement.TryGetProperty("retryAfterMs", out var retry) && retry.TryGetDouble(out double milliseconds) ? milliseconds : null,
                        response.RootElement.TryGetProperty("cachedPrice", out var price) ? price.Deserialize<CachedPrice>(Json) : null,
                        response.RootElement.TryGetProperty("rateSource", out var source) ? source.GetString() : null);
                return response.RootElement.GetProperty("result").Deserialize<T>(Json)
                    ?? throw new IOException("Служба поиска не вернула результат.");
            }
        }
        catch (Exception error) when (error is not TradeException)
        {
            Dispose();
            throw;
        }
    }

    private static Process Start()
    {
        var info = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "node.exe"))
        {
            CreateNoWindow = true, UseShellExecute = false, RedirectStandardInput = true,
            RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8,
            StandardInputEncoding = new UTF8Encoding(false)
        };
        info.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "worker.cjs"));
        // Do not inherit optional Node loaders or hooks from the shell.
        info.Environment.Remove("NODE_OPTIONS");
        info.Environment.Remove("NODE_PATH");
        return Process.Start(info) ?? throw new IOException("Не удалось запустить службу поиска.");
    }

    public void Dispose()
    {
        if (process is null) return;
        try { if (!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { }
        finally { process.Dispose(); process = null; }
    }

}

internal record CachedPrice(double Amount, string Currency, long At);

internal sealed class TradeException(string message, string? code = null, double? retryAfterMs = null, CachedPrice? cachedPrice = null, string? rateSource = null) : Exception(message)
{
    public string? RateSource { get; } = rateSource;
    public CachedPrice? Cached { get; } = cachedPrice;
    public string? Code { get; } = code;
    public double? RetryAfterMs { get; } = retryAfterMs;
}

internal record LeagueResult(League[] Leagues, string? Selected);
internal record ItemPreview(string ItemName, Modifier[] Filters, bool Equipment = false, bool MissingTiers = false,
    bool TierFallback = false, bool TierEmpty = false, bool TierInferred = false, QuickEstimate? Estimate = null,
    string? IconName = null, int[]? Cells = null, bool CanSalvage = false, bool ExchangeOnly = false)
{
    public bool WaitForSearch(PriceOptions? options, string game = "poe2") =>
        game == "poe2" && (ExchangeOnly || Estimate?.Basis == "exchange" || (Equipment && (TierEmpty || TierFallback)) || options?.AutoCompare == false);
}
internal record PriceResult(League[] Leagues, string Selected, int Total, Listing[] Listings,
    Modifier[] Filters, string? TradeUrl, string? ItemName, TypicalPrice? Typical, ExchangeQuote? Exchange = null, WatchItem? Watch = null,
    int SkippedRolls = 0, bool MissingTiers = false, bool TierFallback = false, bool TierEmpty = false, bool TierInferred = false,
    string? IconName = null, string? MatchedIconUrl = null);
internal record ExchangeItem(string Id, string Name);
/// <summary>PerItemChaos and StackChaos are priced in Unit: chaos on PoE 1, exalted on PoE 2.</summary>
internal record ExchangeQuote(double? PerItemChaos, double? StackChaos, int Quantity, long UpdatedAt, ExchangeItem Item, string Unit = "chaos");
/// <summary>Chaos is the amount in Base (chaos on PoE 1, exalted on PoE 2) when the headline was restated.</summary>
internal record TypicalPrice(double Amount, string Currency, double? Chaos, string? Base = null);
internal record Listing(double Amount, string Currency, string AccountName, int? Ilvl, string Presence,
    string? Indexed = null, string? Whisper = null, double? Stock = null, double? Minimum = null);
internal record FilterChoice(string Id, string Label);
internal record Modifier(string Key, string Label, bool Enabled, double? Value = null, double? Min = null,
    string[]? CombinedKeys = null, string? Tooltip = null, bool Exact = false, FilterChoice[]? Choices = null, string? Choice = null)
{
    public override string ToString() => Label;
}

internal record CurrencyResult(string Selected, CurrencyRow[] Rows);
internal record CurrencyRow(string Id, string Label, CurrencyQuote? Rate, string? Error);
internal record CurrencyQuote(double Median, int SampleSize);

internal record TradeWhisper(string Character, string Summary, string Direction, string Reply,
    string Invite, string Trade, string Kick, string? ReceivedAt = null, string? Raw = null,
    string[]? Replies = null)
{
    public override string ToString() => $"{(Direction == "incoming" ? "От" : "Кому")} {Character} · {Summary}";
}
