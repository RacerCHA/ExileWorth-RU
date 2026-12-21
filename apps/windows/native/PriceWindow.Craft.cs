namespace ExileWorth.Windows;

internal sealed partial class PriceWindow
{
    private int craftRevision;
    private bool calculating;
    private string? craftLeague;

    private void ResetCraft()
    {
        craftRevision++;
        if (calculating) worker.Interrupt(superseded: true);
        calculating = false;
        overlay?.PresentCraft(null);
    }

    private async Task CalculateCraftAsync()
    {
        if (game != "poe2" || busy || calculating || !hasItem || copiedItem is null) return;
        if (craftLeague is null && CooldownSeconds == 0)
        {
            overlay.PresentCraft(new CraftResult("unknown", "Выберите лигу и повторите оценку."));
            return;
        }
        int revision = ++craftRevision;
        calculating = true;
        overlay.PresentCraft(null, true);
        CraftResult report;
        try
        {
            // Use the same worker for catalogue caches and GGG rate limiting, without touching the search state.
            report = await worker.SendAsync<CraftResult>(new
            {
                action = "craft", game, preferred = craftLeague, text = copiedItem,
                options = preferences.Options, status = ListingStatus, offline = CooldownSeconds > 0,
            });
        }
        catch (Exception error)
        {
            report = new CraftResult("unknown", "Расчёт прерван. " + error.Message);
        }
        if (IsDisposed || Disposing || revision != craftRevision) return;
        calculating = false;
        if (report.RetryAfterMs is > 0)
        {
            BeginCooldown(report.RetryAfterMs.Value, report.RateSource);
            SetControlsEnabled();
            Render();
        }
        overlay.PresentCraft(report);
    }
}
