namespace ExileWorth.Windows;

internal sealed partial class PriceWindow
{
    // Keyboard, mouse and controller share the same focus checks, copy and request queue.
    private void HandleBinding(InputBinding binding)
    {
        if (IsDisposed || Disposing || quitting) return;
        nint target = GameHotkey.ForegroundGame();
        if (target == 0 && !overlay.AcceptsHideKey) return;
        if (target != 0 && overlay.Inventory.HandlesOpening(binding)) return;
        bool pad = binding.Pad != PadButton.None;
        // Never take a second copy, move the panel or run another search to close it.
        bool nextItem = binding.Action == BindingAction.Price && target != 0 &&
            (pad ? overlay.Inventory.IsAnotherPadItem(inventoryCheck, target)
                : overlay.Inventory.IsAnotherItem(inventoryCheck, target, Cursor.Position));
        if (!nextItem && binding.HidesPrice(overlay.ItemTabVisible))
        {
            nextCapture = null;
            overlay.TogglePrice(target, preferences.NearCursor);
            return;
        }
        if (target == 0) return;
        if (GameHotkey.DetectGame(target) is { } detected && detected != game)
        {
            _ = SelectGame(detected);
            if (detected != game) return;
        }

        // A controller user can start with one button, without opening a blank panel.
        // Subsequent presses hide/show the existing result without another API request.
        if (binding.Action == BindingAction.Toggle &&
            (binding.Pad == PadButton.None || overlay.Visible || hasItem || rewardSummary != null || busy))
        {
            overlay.TogglePrice(target, preferences.NearCursor);
            return;
        }

        if (binding.Action == BindingAction.Pinned) overlay.PinPrice();
        if (waitingForPrice || copySent && nextItem)
        {
            nextCapture = (target, binding.Key, pad);
            if (waitingForPrice) worker.Interrupt(superseded: true);
        }
        else if (busy)
        {
            overlay.Open(target, preferences.NearCursor);
            Render();
        }
        else _ = CaptureAsync(target, binding.Key, pad);
    }
}
