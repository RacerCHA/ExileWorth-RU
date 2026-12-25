using ExileWorth.Windows;

internal static class CraftProjectionChecks
{
    internal static void Verify(GamePriceOverlay overlay, CraftReport report, CraftResult original, Action<Control, string> render)
    {
        var hit = new CraftPriceBand(12, 24, 48);
        var projection = new CraftProjection("model", true, new(2, 4, 8), hit, .95,
            [new(1, "exalted", "rare", .05, 1, hit)], 24, -.8, 1.3);
        var sample = original with
        {
            Local = true, Verdict = "unknown", ReasonCode = "missing_prices", Market = [],
            Chance = .05, Expensive = null, Expected = 1, Maximum = 1, Estimate = null,
            Steps = [new("Exalted Orb", 1, .05, "exalted", .05)], Projection = projection
        };
        try
        {
            overlay.PresentCraft(sample);
            if (!sample.OfferComparison || sample.Advice != CraftAdvice.NeedData ||
                (original with { Projection = projection }).Advice != CraftAdvice.NeedData ||
                report.AccessibleDescription != sample.Describe() ||
                !sample.Describe().Contains("Промах 95%", StringComparison.OrdinalIgnoreCase) ||
                !sample.Describe().Contains("Цена для окупаемости в среднем 24 возв.") ||
                sample.Describe().Contains("exalted"))
                throw new Exception("Uncertain projection must remain an indicative, localized craft preview.");
            render(overlay, "craft-projection");
        }
        finally { overlay.PresentCraft(original); }
    }
}
