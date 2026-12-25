namespace ExileWorth.Windows;

internal sealed partial class PriceWindow
{
    private QuickEstimate? quickEstimate;
    private bool localLimit, presetChangePending, previewEquipment, awaitingSearch, exchangeOnly;
    private static string TierWarning(bool fallback, bool partial, bool empty, bool inferred) =>
        fallback ? "Тиры неизвестны · скопируйте вещь из инвентаря"
        : empty ? "Нет подходящих свойств · проверьте порог и тип"
        : partial && inferred ? "≈ по значению · неизвестные тиры пропущены"
        : partial ? "Свойства без тира пропущены"
        : inferred ? "≈ тир определён по значению" : "";

    private static bool DifferentPriceRules(PriceOptions? before, PriceOptions? after)
    {
        static object Rules(PriceOptions settings) => (settings.Normal, settings.Magic,
            settings.Rare, settings.Unique, settings.Tier, settings.Tolerance, settings.TierSide, settings.AutoCompare);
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
        bool cooling = game == "poe2" && CooldownSeconds > 0;
        var preview = await worker.SendAsync<ItemPreview>(new
        {
            action = "preview", game, text, preferred = craftLeague ?? preferred,
            refreshMarket = game == "poe2" && !cooling, options = preferences.Options
        });
        if (IsDisposed || quitting) return;
        // A fast second check can supersede the price window while the first
        // local quote is in flight. Its bag position was fixed at copy time.
        overlay.Inventory.Record(inventoryCheck, preview);
        if (nextCapture != null) return;
        quickEstimate = preview.Estimate;
        overlay.KeepPrice();
        itemName = CurrencyText.Name(preview.ItemName);
        itemIconName = preview.IconName;
        hasItem = true;
        exchangeOnly = game == "poe2" && (preview.ExchangeOnly || quickEstimate?.Basis == "exchange");
        previewEquipment = preview.Equipment && !exchangeOnly;
        currentFilters = preview.Filters;
        filters.SetItems(currentFilters);
        meta = TierWarning(preview.TierFallback, preview.MissingTiers, preview.TierEmpty, preview.TierInferred);
        awaitingSearch = cooling || preview.WaitForSearch(preferences.Options, game) || (preview.Equipment && overlay.CraftTabActive);
        if (exchangeOnly)
        {
            statusText = quickEstimate?.Low is > 0
                ? "Снимок биржи · «Поиск» проверит предложения вручную."
                : "В снимке нет цены. «Поиск» проверит биржу вручную.";
        }
        else if (awaitingSearch)
        {
            statusText = preview.TierFallback || preview.TierEmpty
                ? "Выберите свойства вручную или измените порог и нажмите «Поиск»."
                : meta.Length > 0 ? meta + " · «Поиск» уточнит цену."
                : "«Поиск» уточнит цену по текущим предложениям.";
        }
        else if (quickEstimate is not null) statusText = "Проверяем предложения на GGG…";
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
        if (game == "poe2" || busy || !hasItem || awaitingSearch || CooldownSeconds == 0) return;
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
