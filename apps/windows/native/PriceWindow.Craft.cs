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
        if (craftLeague is null)
        {
            overlay.PresentCraft("Выберите лигу и повторите оценку.");
            return;
        }
        int revision = ++craftRevision;
        calculating = true;
        overlay.PresentCraft(null, true);
        string report;
        try
        {
            // Use the same worker for catalogue caches and GGG rate limiting, without touching the search state.
            report = await worker.SendAsync<string>(new
            {
                action = "craft", game, preferred = craftLeague, text = copiedItem,
                options = preferences.Options, status = ListingStatus,
            });
        }
        catch (Exception error)
        {
            report = "Расчёт прерван. " + error.Message;
        }
        if (IsDisposed || Disposing || revision != craftRevision) return;
        calculating = false;
        overlay.PresentCraft(report);
    }
}
