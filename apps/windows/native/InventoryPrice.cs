namespace ExileWorth.Windows;

// A quote belongs to an actual check. Finding the picture again must never
// request prices, upgrade the source to "live" or make an old check current.
internal sealed class InventoryCheck(long generation, Point cursor)
{
    internal long Generation { get; } = generation;
    internal Point Cursor { get; } = cursor;
    internal Rectangle Slots { get; set; }
    internal InventoryVision.Stamp? Stamp { get; set; }
    internal bool Located { get; set; }
    internal ItemPreview? Preview { get; set; }
    internal InventoryPrice? Quote { get; set; }
    internal long At { get; set; } = Environment.TickCount64;
}

internal enum InventoryDecision { Sell, Review, Salvage }

internal sealed record InventoryPrice(double Amount, string Currency, double? Exalted,
    string Source, bool MaySalvage, double? Upper, bool Provisional)
{
    internal InventoryDecision Decide(double threshold)
    {
        if (Exalted >= threshold) return InventoryDecision.Sell;
        // An unknown conversion, outlier listing, special item or an interval
        // straddling the cutoff should never advise destruction.
        if (MaySalvage && Exalted > 0 && Upper > 0 && Upper < threshold) return InventoryDecision.Salvage;
        return InventoryDecision.Review;
    }

    private static double? Positive(double? value) => value is > 0 && double.IsFinite(value.Value) ? value : null;
    private static double? InEx(string currency, double amount, QuickEstimate? estimate) =>
        Positive(currency switch
        {
            "exalted" or "ex" => amount,
            "divine" or "div" => amount * estimate?.DivineRate,
            "chaos" => amount * estimate?.ChaosRate,
            _ => null
        });

    internal static InventoryPrice? From(ItemPreview item, PriceResult? result = null)
    {
        var q = item.Estimate;
        bool listedStack = item.ExchangeOnly || q?.Basis == "exchange";
        if (result?.Exchange is { } fx && fx.Quantity > 0 && (!listedStack || q?.Quantity == null || fx.Quantity == q.Quantity) &&
            Positive(fx.StackChaos ?? fx.PerItemChaos * fx.Quantity) is double stack &&
            InEx(fx.Unit, stack, q) is double convertedStack)
            return new(stack, fx.Unit, convertedStack, "Биржа · за стопку", false, null, false);
        // Some tradable supports return ordinary listings from a manual search.
        // A per-unit median cannot replace the total for a stack.
        if (!listedStack && result is { Exchange: null, Typical: { } live } && Positive(live.Amount) is double amount)
        {
            double? ex = live.Base == "exalted" && Positive(live.Chaos) is double converted
                ? converted : InEx(live.Currency, amount, q);
            // Do not turn broad base-only searches into a salvage signal.
            bool precise = result.Filters.Any(f => f.Enabled) && !result.TierFallback && !result.TierEmpty &&
                result.Listings.Select(l => l.AccountName).Where(s => !string.IsNullOrWhiteSpace(s)).Distinct(StringComparer.OrdinalIgnoreCase).Count() >= 3;
            return new(amount, live.Currency, ex, "GGG", precise && item.CanSalvage && q?.Score is < 40,
                ex is double median ? Math.Max(median, q?.High ?? median) : null, false);
        }
        // A stored exchange quote is for the entire stack. Do not apply
        // quantity twice, or price a stack midway between unrelated bounds.
        if (q?.Basis == "exchange" && Positive(q.Low) is double total)
        {
            bool large = Positive(q.DivineRate) is double stackRate && total >= stackRate;
            return new(large ? total / q.DivineRate!.Value : total,
                large ? "divine" : "exalted", total, "Снимок · " + q.Label.ToLowerInvariant(), false, total, true);
        }
        if (q is null || q.Basis is "materials" or "unknown" || Positive(q.Low) is not double low) return null;
        double high = Math.Max(low, Positive(q.High) ?? low);
        double value = Math.Clamp(Positive(q.Suggested) ?? Math.Sqrt(low) * Math.Sqrt(high), low, high);
        bool inDivines = Positive(q.DivineRate) is double rate && value >= rate;
        return new(inDivines ? value / q.DivineRate!.Value : value,
            inDivines ? "divine" : "exalted", value, q.Label, item.CanSalvage && q.Score is < 35 &&
            q.Basis is "model" or "listings", high, true);
    }

    internal string Number => Amount switch
    {
        < .001 => "<0,001",
        < 1 => Amount.ToString("0.###", WindowTheme.Russian),
        < 100 => Amount.ToString("0.##", WindowTheme.Russian),
        _ => Amount.ToString("0", WindowTheme.Russian)
    };

    internal static (string Text, Color Color) Badge(InventoryDecision decision) => decision switch
    {
        InventoryDecision.Sell => ("Продавать", Color.FromArgb(78, 227, 159)),
        InventoryDecision.Salvage => ("Разобрать", Color.FromArgb(255, 124, 112)),
        _ => ("Проверить", Color.FromArgb(255, 202, 97))
    };
}
