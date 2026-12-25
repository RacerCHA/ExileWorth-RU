using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

internal sealed partial class InventoryPage
{
    private readonly ButtonReader controllers = new();
    private bool padMode, moving, hideForFocus, attemptedFocus;
    private Rectangle? padFocus;
    private long focusVersion;
    private Task focusRead = Task.CompletedTask;

    // View is assigned to Toggle in the default profile. Only this default
    // can yield to inventory. Never take over a price or pin binding.
    internal static bool PadAvailable(PadButton candidate, InputBinding[] bindings) =>
        candidate is not (PadButton.Up or PadButton.Down or PadButton.Left or PadButton.Right or PadButton.B) &&
        (candidate == PadButton.None || !bindings.Any(b => b.Pad == candidate &&
            (candidate != PadButton.Back || b.Action != BindingAction.Toggle)));

    internal bool HandlesOpening(InputBinding binding) => settings.Enabled && poe2 &&
        binding is { Pad: PadButton.Back, Action: BindingAction.Toggle } && ActivePad == PadButton.Back;

    private void ChooseOpenPad()
    {
        padMenu.Items.Clear();
        var bindings = preferences().Hotkeys.Items;
        foreach (var button in Enum.GetValues<PadButton>())
        {
            if (button is PadButton.Up or PadButton.Down or PadButton.Left or PadButton.Right or PadButton.B) continue;
            bool available = PadAvailable(button, bindings);
            string label = button == PadButton.None ? "Без геймпада" : InputBinding.ButtonName(button);
            var choice = padMenu.Items.Add(label + (available ? "" : "  ·  занято"), null, (_, _) =>
            {
                settings = settings with { OpenPad = button };
                settings.Save();
                lastBindings = null;
                controllers.Reset();
                ResetPad();
                Redraw();
            });
            choice.Enabled = available;
        }
        padMenu.Show(openPad, new Point(0, openPad.Height));
    }

    private void UpdatePadHelp()
    {
        var bindings = preferences().Hotkeys.Items;
        string button = settings.OpenPad == PadButton.None ? "Выкл." : InputBinding.ButtonName(settings.OpenPad);
        openPad.Text = $"XInput · {button} ▾";
        string notice = ActivePad == PadButton.None
            ? settings.OpenPad == PadButton.None ? "Геймпад выключен." : $"Кнопка {button} занята. Выберите другую."
            : bindings.Any(HandlesOpening) ? $"{button} открывает сумку вместо показа оверлея."
            : $"Выберите кнопку открытия сумки из игры. Сейчас — {button}.";
        if (ActivePad != PadButton.None)
        {
            var price = bindings.FirstOrDefault(b => b.Pad != PadButton.None &&
                b.Action is BindingAction.Price or BindingAction.Pinned);
            notice += " Выбирайте вещи крестовиной или левым стиком. " + (price == null
                ? "Назначьте кнопку оценки в настройках."
                : $"Оценка — {InputBinding.ButtonName(price.Pad)}.");
            notice += bindings.Any(b => b.Pad == PadButton.B)
                ? " B занята. Чтобы закрывать сумку кнопкой B, освободите её."
                : " Закрыть — B.";
        }
        padHelp.Text = notice + " Один кадр при открытии, обновлении или выборе геймпадом. Кадры не сохраняются.";
    }

    private void ResetPad()
    {
        focusVersion++;
        padMode = moving = hideForFocus = attemptedFocus = false;
        focusRead = Task.CompletedTask;
        padFocus = null;
    }

    internal bool IsNavigatingPad => padMode && (moving || !focusRead.IsCompleted);

    private void PollNavigation()
    {
        if (!controllers.HasController)
        {
            if (moving || padFocus != null || !focusRead.IsCompleted) focusVersion++;
            moving = false;
            padFocus = null;
            return;
        }
        if (moving == controllers.Navigating) return;
        moving = controllers.Navigating;
        attemptedFocus = false;
        padFocus = null;
        long token = ++focusVersion;
        // Releasing a held direction yields a single final position. A new
        // movement invalidates any queued read before it can copy pixels.
        if (!moving) focusRead = ReadFocusAsync(token);
    }

    private async Task ReadFocusAsync(long token)
    {
        bool Current() => !IsDisposed && token == focusVersion && grid != null && padMode &&
            ActivePad != PadButton.None && target != 0 && target == Foreground() && BoundsOf(target) == client;
        await Task.Delay(48);
        if (!Current()) return;
        hideForFocus = true;
        layer.Hide();
        try
        {
            await Task.Delay(18);
            if (!Current()) return;
            var bag = ScreenGrid;
            // Include the neighbours used by the outer divider detector.
            int margin = Math.Max(6, bag.Width / 100 + 3);
            var crop = Rectangle.Intersect(client, Rectangle.Inflate(bag, margin, margin));
            using var bitmap = new Bitmap(crop.Width, crop.Height, PixelFormat.Format32bppArgb);
            using (var graphics = Graphics.FromImage(bitmap))
            {
                if (!Current()) return;
                graphics.CopyFromScreen(crop.Location, Point.Empty, crop.Size, CopyPixelOperation.SourceCopy);
            }
            if (!Current()) return;
            bag.Offset(-crop.X, -crop.Y);
            if (!InventoryVision.TryReadPadFocus(bitmap, bag, out padFocus))
            {
                HideGrid($"Сетка не видна. Откройте сумку или нажмите {RefreshKey}.");
                return;
            }
            // Keep the clean opening snapshot for signatures. A tooltip on
            // this crop must not erase or move any previously checked item.
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or ExternalException or
            ArgumentException or OutOfMemoryException or InvalidOperationException)
        {
            if (Current()) status = "Не видно выделения. Выберите вещь ещё раз.";
        }
        finally
        {
            hideForFocus = false;
            Redraw();
        }
    }

    internal async Task WaitForSelection(bool pad)
    {
        // The player can press Check before the opening animation settles.
        // Only wait on the scan already requested by the player.
        if (!opening.IsCompleted) await Task.WhenAny(opening, Task.Delay(550));
        if (!pad) return;
        long deadline = Environment.TickCount64 + 250;
        while (!IsDisposed && IsNavigatingPad && Environment.TickCount64 < deadline)
            await Task.Delay(10);
    }

    internal InventoryCheck? BeginPadCheck(nint game)
    {
        if (!settings.Enabled || !padMode || ActivePad == PadButton.None || game != target || game == 0 ||
            game != Foreground() || IsNavigatingPad || grid is not { } bag) return null;
        attemptedFocus = true;
        if (padFocus is not { } focus)
        {
            status = "Не видно выделения. Выберите вещь крестовиной, чтобы записать цену.";
            Redraw();
            return null;
        }
        var edge = InventoryVision.Pixels(bag, focus);
        return new(generation, new Point(edge.X + edge.Width / 2, edge.Y + edge.Height / 2)) { Slots = focus };
    }

    internal bool IsAnotherPadItem(InventoryCheck? last, nint game)
    {
        if (game != target || !padMode || ActivePad == PadButton.None) return false;
        if (!opening.IsCompleted) return true;
        if (grid == null) return false;
        return IsNavigatingPad || ChangedPadSelection(last, generation, padFocus, attemptedFocus);
    }

    // Unknown focus still permits one ordinary price check without a bag
    // label. Repeating it should close the overlay, even if parsing failed.
    internal static bool ChangedPadSelection(InventoryCheck? last, long generation, Rectangle? focus, bool attempted) =>
        focus is not { } edge ? !attempted :
        last == null || last.Generation != generation || last.Slots.X != edge.X ||
        last.Slots.Width != edge.Width || last.Slots.Bottom != edge.Bottom;
}
