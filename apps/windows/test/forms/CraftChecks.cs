using ExileWorth.Windows;
using System.Reflection;

internal static class CraftChecks
{
    public static void Verify(GamePriceOverlay overlay, CraftReport report, CraftResult result, Action<Control, string> render)
    {
        var local = result with
        {
            Local = true, Verdict = "unknown", ReasonCode = "missing_prices", Market = [],
            Estimate = null, Expensive = null, ScoreBefore = 32, ScoreTarget = 61,
            Details = ["1 divine ≈ 100,25 ex."],
            Steps = [new("Orb of Augmentation", .1, .0219, "aug", .0219),
                new("Regal Orb", 1, .0333, "regal", .0117), new("Exalted Orb", 1, .0439, "exalted", .011)]
        };
        if (!local.OfferComparison || local.Advice != CraftAdvice.NeedData || result.OfferComparison ||
            (local with { RetryAfterMs = 1000 }).OfferComparison ||
            (local with { Local = false }).OfferComparison)
            throw new Exception("Wrong conditions for a live craft comparison.");
        var description = local.Describe();
        if (!description.Contains("Сфера возвышения") || description.Contains("Orb") ||
            !description.Contains("Божественная сфера ≈ 100,25 возв.") ||
            CraftResult.Money(1) != "1 возв." || CraftResult.Money(null) != "—")
            throw new Exception("Craft report has missing or unlocalized amounts.");

        int requests = 0;
        void Compare() => requests++;
        overlay.CraftTradeRequested += Compare;
        try
        {
            overlay.PresentCraft(local);
            render(overlay, "craft-compare");
            if (report.AccessibleDescription != description || requests != 0)
                throw new Exception("Local craft report changed without a click.");

            // Click the comparison row immediately below the verdict, without desktop input.
            const BindingFlags flags = BindingFlags.Instance | BindingFlags.NonPublic;
            int y = (int)typeof(ScrollList).GetMethod("TopOf", flags)!.Invoke(report, [1])! + 10;
            void Click() => typeof(ScrollList).GetMethod("OnMouseUp", flags)!.Invoke(report,
                [new MouseEventArgs(MouseButtons.Left, 1, 25, y, 0)]);
            Click();
            if (requests != 1) throw new Exception("Craft comparison did not issue exactly one request.");
            report.ShowPlan(local, false, null, new PriceOptions(), false);
            Click();
            if (requests != 1) throw new Exception("Disabled craft comparison still issued a request.");
        }
        finally
        {
            overlay.CraftTradeRequested -= Compare;
            overlay.PresentCraft(result);
        }
    }
}
