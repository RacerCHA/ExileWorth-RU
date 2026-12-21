namespace ExileWorth.Windows;

internal sealed partial class PriceWindow
{
    private bool localLimit, presetChangePending, previewEquipment, awaitingSearch;
    private static string TierWarning(bool fallback, bool partial) => fallback
        ? "Нет тиров · выбраны все свойства"
        : partial ? "Свойства без тира пропущены" : "";

    private static bool DifferentPriceRules(PriceOptions? before, PriceOptions? after)
    {
        static object Rules(PriceOptions settings) => (settings.Normal, settings.Magic,
            settings.Rare, settings.Unique, settings.Tier, settings.Tolerance);
        return !Equals(Rules(before ?? new()), Rules(after ?? new()));
    }

    private void ApplyChangedPreset()
    {
        if (!presetChangePending || IsDisposed || quitting || busy) return;
        presetChangePending = false;
        if (game != "poe2" || !previewEquipment || copiedItem is null || !hasItem) return;
        // Update the currently visible item, even if Windows is not focused on
        // the game. Do not copy again or make a search on every option click.
        _ = RunAsync(() => CheckAsync(copiedItem, null, localOnly: true));
    }

    private async Task ShowPreviewAsync(string text)
    {
        var preview = await worker.SendAsync<ItemPreview>(new { action = "preview", game, text, options = preferences.Options });
        if (IsDisposed || quitting || nextCapture != null) return;
        itemName = preview.ItemName;
        hasItem = true;
        previewEquipment = preview.Equipment;
        currentFilters = preview.Filters;
        filters.SetItems(currentFilters);
        meta = TierWarning(preview.TierFallback, preview.MissingTiers);
        filters.Placeholder = "Нет свойств для сравнения.";
        Render();
    }

    private void BeginCooldown(double delayMs, string? source)
    {
        var until = Environment.TickCount64 + (long)Math.Ceiling(delayMs);
        if (until >= cooldownUntil)
        {
            cooldownUntil = until;
            localLimit = source == "local";
        }
        cooldownTimer.Start();
    }

    private void QueueFilterEdits(bool valid, string[] selected, Dictionary<string,double> minimums)
    {
        if (busy || !hasItem || CooldownSeconds == 0) return;
        // Never replay the original filters after the user edits them.
        pendingPrice = valid ? () => CheckAsync(null, selected, minimums, retry: true) : null;
        cachedPrice = null;
    }

    private string LimitExplanation => localLimit
        ? "Пауза, чтобы не превысить лимит торговли."
        : "Сайт торговли временно ограничил запросы.";
}

internal static class TradeCountdown
{
    public static string Format(int seconds) => $"{seconds / 60}:{seconds % 60:00}";
}
