using System.Text.Json;

namespace ExileWorth.Windows;

internal sealed partial class PriceWindow
{
    private int craftRevision;
    private bool calculating, hasCraft;
    private string? craftLeague;
    private JsonElement? previousCraft;

    // A recapture clears the rendered plan, but retains the last confirmed state
    // in memory so the worker can verify the identity and the new affix.
    private void ResetCraft(bool clearHistory = false)
    {
        craftRevision++;
        if (calculating) worker.Interrupt(superseded: true);
        calculating = false;
        hasCraft = false;
        if (clearHistory) previousCraft = null;
        overlay?.PresentCraft(null);
    }

    private void RestartCraft()
    {
        ResetCraft(clearHistory: true);
        AutoCraft();
    }

    private void AutoCraft()
    {
        if (!IsDisposed && !Disposing && !quitting && !hasCraft && overlay.IsCraftSelected)
            _ = CalculateCraftAsync();
    }

    private async Task CalculateCraftAsync(bool trade = false, bool confirm = false)
    {
        if (game != "poe2" || busy || calculating || !hasItem || copiedItem is null || quitting) return;
        if (trade && CooldownSeconds > 0) return;
        if (trade && string.IsNullOrWhiteSpace(craftLeague))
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
            // Only the explicit market button can submit a trade comparison.
            report = await worker.SendAsync<CraftResult>(new
            {
                action = "craftStep", game, preferred = craftLeague ?? preferred, text = copiedItem,
                options = preferences.Options, status = ListingStatus, mode = trade ? "trade" : "quick",
                previous = previousCraft, confirm
            });
            if (revision == craftRevision) previousCraft = report.Session;
        }
        catch (Exception error)
        {
            report = new CraftResult("unknown", "Расчёт прерван. " + error.Message);
        }
        if (IsDisposed || Disposing || revision != craftRevision) return;
        calculating = false;
        hasCraft = true;
        if (report.RetryAfterMs is > 0)
        {
            BeginCooldown(report.RetryAfterMs.Value, report.RateSource);
            SetControlsEnabled();
            Render();
        }
        overlay.PresentCraft(report);
    }
}
