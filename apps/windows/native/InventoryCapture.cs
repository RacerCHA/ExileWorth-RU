using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

internal sealed partial class InventoryPage
{
    // Timer ticks only sample input. A user command grants one frame,
    // discarded as soon as the grid or controller focus has been read.
    private readonly System.Windows.Forms.Timer poll = new() { Interval = 24 };
    private nint target;
    private bool poe2, openKeyDown, refreshDown, dismissDown, mouseDown;
    private Rectangle client;
    private Rectangle? grid;
    private Rectangle ScreenGrid => new(grid!.Value.X + client.X, grid.Value.Y + client.Y, grid.Value.Width, grid.Value.Height);
    private InventoryVision? vision;
    private long generation;
    private string status = "Откройте инвентарь в игре.";
    private readonly HashSet<Point> touched = [];
    private DesktopPreferences? lastBindings;
    private Keys key;
    private PadButton pad;
    private uint assignedPadButtons;
    private Keys RefreshKey { get { UpdateBindings(); return key; } }
    private PadButton ActivePad { get { UpdateBindings(); return pad; } }

    private void UpdateBindings()
    {
        var current = preferences();
        if (ReferenceEquals(lastBindings, current)) return;
        lastBindings = current;
        var bindings = current.Hotkeys.Items;
        Keys[] candidates = [Keys.F8, Keys.F9, Keys.F10, Keys.F11, Keys.F12, Keys.F7, Keys.F6, Keys.F5, Keys.F4, Keys.F3, Keys.F2, Keys.F1];
        key = candidates.FirstOrDefault(k => k != settings.OpenKey && !bindings.Any(b => b.Key == k && b.Modifiers == 0), Keys.F8);
        pad = PadAvailable(settings.OpenPad, bindings) ? settings.OpenPad : PadButton.None;
        assignedPadButtons = 0;
        foreach (var binding in bindings) assignedPadButtons |= (uint)binding.Pad;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern bool GetClientRect(nint hwnd, out Rect bounds);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(nint hwnd, ref Point p);
    [DllImport("user32.dll", EntryPoint = "GetForegroundWindow")] private static extern nint Foreground();
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(Keys key);
    private static bool Down(Keys key) => (GetAsyncKeyState(key) & 0x8000) != 0;
    private static Rectangle BoundsOf(nint hwnd)
    {
        Point p = default;
        if (hwnd == 0 || !GetClientRect(hwnd, out var r) || !ClientToScreen(hwnd, ref p) ||
            r.Right < 320 || r.Bottom < 180 || (long)r.Right * r.Bottom > 40_000_000) return Rectangle.Empty;
        return new(p.X, p.Y, r.Right, r.Bottom);
    }

    internal void SetGame(bool active)
    {
        if (poe2 == active) return;
        poe2 = active;
        if (!active) { GameBlurred(); Reset(); }
        else if (settings.Enabled) FollowGame(GameHotkey.ForegroundGame());
    }

    internal void FollowGame(nint hwnd)
    {
        if (!poe2 || !settings.Enabled || hwnd == 0 || IsDisposed) return;
        if (target == hwnd && poll.Enabled) return;
        if (target != 0 && target != hwnd) Reset();
        target = hwnd;
        openKeyDown = Down(settings.OpenKey);
        refreshDown = Down(RefreshKey);
        mouseDown = Down(Keys.LButton);
        dismissDown = Down(Keys.Escape) || Down(Keys.Space);
        controllers.Reset();
        poll.Start();
    }

    internal void GameBlurred()
    {
        poll.Stop();
        if (IsDisposed || !settings.Enabled) return;
        HideGrid();
    }

    private void HideGrid(string notice = "Откройте инвентарь в игре.")
    {
        generation++;
        ResetPad();
        grid = null;
        touched.Clear();
        vision?.Dispose();
        vision = null;
        // Keep the last confirmed bag in the tab while the game loses focus.
        // No marks are drawn without a grid. Relocate rebuilds all matches.
        status = notice;
        Redraw();
    }

    private void PollKeys()
    {
        if (target == 0 || Foreground() != target) { GameBlurred(); return; }
        static bool Edge(bool now, ref bool held)
        {
            bool pressed = now && !held;
            held = now;
            return pressed;
        }
        bool toggle = Edge(Down(settings.OpenKey), ref openKeyDown);
        bool refreshNow = Edge(Down(RefreshKey), ref refreshDown);
        bool dismiss = Edge(Down(Keys.Escape) || Down(Keys.Space), ref dismissDown);
        bool click = Edge(Down(Keys.LButton), ref mouseDown);
        PadButton open = ActivePad;
        uint padPressed = open == PadButton.None ? 0 : controllers.Gamepads();
        uint free = padPressed & ~assignedPadButtons;
        if (dismiss || padMode && (free & (uint)PadButton.B) != 0)
        {
            HideGrid();
            return;
        }
        if ((padPressed & (uint)open) != 0)
        {
            RequestScan(270, fromPad: true);
            return;
        }
        if ((toggle || refreshNow) && !Down(Keys.ControlKey) && !Down(Keys.Menu) && !Down(Keys.ShiftKey))
        {
            Keys pressed = toggle ? settings.OpenKey : RefreshKey;
            if (preferences().Hotkeys.Items.Any(b => b.Key == pressed && b.Modifiers == 0)) return;
            RequestScan(toggle ? 270 : 80, fromPad: refreshNow && padMode);
            return;
        }
        if (grid == null) return;
        if (client != BoundsOf(target)) { HideGrid($"Размер окна изменился. Нажмите {RefreshKey}."); return; }
        if (padMode && open != PadButton.None)
        {
            if ((free & (uint)(PadButton.LB | PadButton.RB | PadButton.Start)) != 0)
            {
                HideGrid();
                return;
            }
            PollNavigation();
            if ((free & (uint)(PadButton.A | PadButton.X | PadButton.Y | PadButton.LT)) != 0)
                InvalidatePrices(padFocus);
        }
        if (click)
        {
            var p = Cursor.Position;
            var bag = ScreenGrid;
            if (!bag.Contains(p) || Visible && ClientRectangle.Contains(PointToClient(p))) return;
            var hit = entries.FirstOrDefault(e => e.Located && InventoryVision.Pixels(bag, e.Slots).Contains(p));
            InvalidatePrices(hit?.Slots ?? new Rectangle((p.X - bag.X) * 12 / bag.Width, (p.Y - bag.Y) * 5 / bag.Height, 1, 1));
        }
    }

    private void InvalidatePrices(Rectangle? hit)
    {
        // A preview still being parsed belongs to the old selection.
        generation++;
        if (padMode)
        {
            padFocus = null;
            attemptedFocus = false;
        }
        if (!MarkMoved(hit, touched, entries)) return;
        status = $"После перемещения нажмите {RefreshKey} или заново откройте сумку.";
        Redraw();
    }

    internal static bool MarkMoved(Rectangle? hit, HashSet<Point> touched, List<InventoryCheck> entries)
    {
        void Mark(Rectangle slots)
        {
            for (int x = slots.Left; x < slots.Right; x++)
            for (int y = slots.Top; y < slots.Bottom; y++) touched.Add(new(x, y));
        }
        // During rapid navigation the drop target can be unknown. Suppress
        // uncertain prices until the next scan can relocate their portraits.
        Mark(hit ?? new Rectangle(0, 0, 12, 5));
        bool changed = false;
        foreach (var entry in entries)
        {
            if (!entry.Located || hit.HasValue && !entry.Slots.IntersectsWith(hit.Value)) continue;
            Mark(entry.Slots);
            // A split or partially consumed stack keeps the same portrait.
            if (entry.Preview?.ExchangeOnly == true) entry.Stamp = null;
            entry.Located = false;
            changed = true;
        }
        return changed;
    }

    private Task opening = Task.CompletedTask;
    private void RequestScan(int settleMs, bool fromPad = false) => opening = ScanAsync(settleMs, fromPad);

    private async Task ScanAsync(int settleMs, bool fromPad)
    {
        if (!poe2 || !settings.Enabled) return;
        HideGrid("Ищу сетку 12 × 5…");
        padMode = fromPad;
        long token = generation;
        var hwnd = target;
        if (hwnd == 0 || hwnd != GameHotkey.ForegroundGame()) { HideGrid(); return; }
        Rectangle area = BoundsOf(hwnd);
        if (area.IsEmpty) { HideGrid(); return; }
        // Keep our own controls out of the scan, including on first use.
        var right = new Rectangle(area.Right - Math.Min(area.Width / 2, area.Height * 3 / 4),
            area.Top + area.Height / 3, Math.Min(area.Width / 2, area.Height * 3 / 4), area.Height * 2 / 3);
        NeedSpace?.Invoke(right);
        await Task.Delay(settleMs);
        bool Current() => !IsDisposed && token == generation && target == hwnd && Foreground() == hwnd;
        if (!Current() || BoundsOf(hwnd) != area) return;
        InventoryVision? next = null;
        try
        {
            Rectangle? detected;
            using (var bitmap = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(bitmap))
                {
                    if (!Current()) return;
                    g.CopyFromScreen(area.Location, Point.Empty, area.Size, CopyPixelOperation.SourceCopy);
                }
                if (!Current()) return;
                next = new InventoryVision(bitmap);
                detected = await Task.Run(() => next.Detect());
            }
            if (!Current() || BoundsOf(hwnd) != area) return;
            if (detected is not { } bag)
            {
                HideGrid($"Сетка не видна. Откройте сумку и нажмите {RefreshKey}.");
                return;
            }
            grid = bag;
            padMode = ActivePad != PadButton.None && (fromPad || next.PadFocus != null);
            padFocus = padMode ? next.PadFocus : null;
            client = area;
            vision = next;
            next = null;
            Relocate(vision, bag, entries);
            status = $"Сетка найдена   ·   {(padMode ? "XInput" : "Авто")}   ·   {RefreshKey} обновит позиции";
            AvoidGrid();
            Redraw();
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or ExternalException or ArgumentException or OutOfMemoryException or InvalidOperationException)
        {
            if (Current()) HideGrid("Кадр недоступен. Попробуйте оконный режим без рамки.");
        }
        finally { next?.Dispose(); }
    }

    internal static void Relocate(InventoryVision snapshot, Rectangle bag, List<InventoryCheck> checks)
    {
        // Equal portraits cannot identify distinct rolls. Reject collisions
        // and ambiguous matches rather than reassigning a valuable price.
        var matches = new List<(InventoryCheck Check, Rectangle Slots)>();
        checks.RemoveAll(c => c.Stamp == null || Environment.TickCount64 - c.At > 30 * 60_000);
        foreach (var check in checks)
        {
            check.Located = false;
            if (snapshot.Locate(bag, check.Stamp!) is { } location) matches.Add((check, location));
        }
        foreach (var (check, slots) in matches)
        {
            if (matches.Any(m => m.Check != check && m.Slots.IntersectsWith(slots))) continue;
            check.Slots = slots;
            check.Located = true;
        }
        checks.RemoveAll(c => !c.Located);
    }
}
