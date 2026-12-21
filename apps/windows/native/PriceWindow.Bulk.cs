namespace ExileWorth.Windows;

internal sealed partial class PriceWindow
{
    private readonly FlatButton bulkButton = new(ButtonKind.Chip, "Опт TFT") { AccessibleName = "Оптовые цены TFT" };
    private void OpenBulk()
    {
        if (game != "poe2" || busy || quitting || IsDisposed) return;
        var scope = craftLeague ?? preferred;
        if (string.IsNullOrEmpty(scope)) return;
        using var dialog = new BulkWindow(worker, scope);
        if (overlay.Visible) overlay.ShowBulkDialog(dialog);
        else dialog.ShowDialog(this);
        if (!dialog.Changed || busy || quitting || IsDisposed || game != "poe2" || scope != (craftLeague ?? preferred)) return;
        if (hasItem && copiedItem is not null && quickEstimate?.Basis == "exchange" && exchange is null)
            _ = RunAsync(() => CheckAsync(copiedItem, null, localOnly: true));
    }
}
