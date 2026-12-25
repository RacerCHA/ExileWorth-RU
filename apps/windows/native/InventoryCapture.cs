using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

internal sealed partial class InventoryPage
{
    // Poll only the explicitly documented key edges. A timer tick never reads
    // pixels. Opening I, requesting a refresh or finishing calibration grants
    // one frame, discarded immediately after computing the grid descriptors.
    private readonly System.Windows.Forms.Timer poll = new() { Interval = 24 };
    private nint target;
    private bool poe2, iDown, refreshDown, dismissDown, mouseDown, choosing;
    private Point? selectingFrom;
    private Rectangle client;
    private Rectangle? grid, previous;
    private Rectangle ScreenGrid => new(grid!.Value.X + client.X, grid.Value.Y + client.Y, grid.Value.Width, grid.Value.Height);
    private InventoryVision? vision;
    private long generation;
    private string status = "Откройте инвентарь в игре.";
    private readonly HashSet<Point> touched = [];
    private DesktopPreferences? lastBindings;
    private Keys key;
    private Keys RefreshKey
    {
        get
        {
            var current = preferences();
            if (ReferenceEquals(lastBindings, current)) return key;
            lastBindings = current;
            var bindings = current.Hotkeys.Items;
            Keys[] candidates = [Keys.F8, Keys.F9, Keys.F10, Keys.F11, Keys.F12, Keys.F7, Keys.F6, Keys.F5, Keys.F4, Keys.F3, Keys.F2, Keys.F1];
            return key = candidates.FirstOrDefault(k => !bindings.Any(b => b.Key == k && b.Modifiers == 0), Keys.F8);
        }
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
        iDown = Down(Keys.I);
        refreshDown = Down(RefreshKey);
        mouseDown = Down(Keys.LButton);
        dismissDown = Down(Keys.Escape) || Down(Keys.Space);
        poll.Start();
    }

    internal void GameBlurred()
    {
        poll.Stop();
        if (IsDisposed || !settings.Enabled) return;
        choosing = false;
        selectingFrom = null;
        HideGrid();
    }

    private void HideGrid(string notice = "Откройте инвентарь в игре.")
    {
        generation++;
        grid = null;
        touched.Clear();
        vision?.Dispose();
        vision = null;
        foreach (var e in entries) e.Located = false;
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
        bool toggle = Edge(Down(Keys.I), ref iDown);
        bool refreshNow = Edge(Down(RefreshKey), ref refreshDown);
        bool dismiss = Edge(Down(Keys.Escape) || Down(Keys.Space), ref dismissDown);
        bool click = Edge(Down(Keys.LButton), ref mouseDown);
        if (dismiss)
        {
            choosing = false;
            selectingFrom = null;
            HideGrid();
            return;
        }
        if ((toggle || refreshNow) && !Down(Keys.ControlKey) && !Down(Keys.Menu) && !Down(Keys.ShiftKey))
        {
            Keys pressed = toggle ? Keys.I : RefreshKey;
            if (preferences().Hotkeys.Items.Any(b => b.Key == pressed && b.Modifiers == 0)) return;
            if (refreshNow && choosing) PickCorner();
            else if (!choosing) RequestScan(toggle ? 270 : 80);
            return;
        }
        if (grid == null) return;
        if (client != BoundsOf(target)) { HideGrid($"Размер окна изменился. Нажмите {RefreshKey}."); return; }
        if (click)
        {
            var p = Cursor.Position;
            var bag = ScreenGrid;
            if (!bag.Contains(p) || Visible && ClientRectangle.Contains(PointToClient(p))) return;
            touched.Add(new((p.X - bag.X) * 12 / bag.Width, (p.Y - bag.Y) * 5 / bag.Height));
            var hit = entries.FirstOrDefault(e => e.Located && InventoryVision.Pixels(ScreenGrid, e.Slots).Contains(p));
            if (hit != null)
            {
                for (int x = hit.Slots.Left; x < hit.Slots.Right; x++)
                for (int y = hit.Slots.Top; y < hit.Slots.Bottom; y++) touched.Add(new(x, y));
                hit.Located = false;
                status = $"После перемещения нажмите {RefreshKey} или заново откройте сумку.";
                Redraw();
            }
        }
    }

    private void Calibrate()
    {
        selectingFrom = null;
        if (choosing || settings.Calibration != null)
        {
            choosing = false;
            settings = settings with { Calibration = null };
            settings.Save();
            RequestScan(90);
            return;
        }
        choosing = true;
        HideGrid($"Наведите на верхний левый угол сетки 12 × 5 и нажмите {RefreshKey}. Затем так же отметьте нижний правый угол.");
    }

    private void PickCorner()
    {
        Rectangle area = BoundsOf(target);
        Point point = Cursor.Position;
        if (!area.Contains(point)) return;
        if (selectingFrom is not { } first)
        {
            selectingFrom = point;
            status = $"Наведите на нижний правый угол сетки и нажмите {RefreshKey}.";
            Redraw();
            return;
        }
        selectingFrom = null;
        int w = point.X - first.X, h = point.Y - first.Y;
        if (!area.Contains(first) || w < 144 || h < 60 || Math.Abs((double)w / h - 2.4) > .12)
        {
            status = "Нужна вся сетка 12 × 5. Повторите с верхнего левого угла.";
            Redraw();
            return;
        }
        choosing = false;
        settings = settings with { Calibration = new(first.X - area.X, first.Y - area.Y, w, h), Width = area.Width, Height = area.Height };
        settings.Save();
        RequestScan(90);
    }

    private async void RequestScan(int settleMs)
    {
        if (!poe2 || !settings.Enabled || choosing) return;
        HideGrid("Ищу сетку 12 × 5…");
        long token = generation;
        var hwnd = target;
        if (hwnd == 0 || hwnd != GameHotkey.ForegroundGame()) { HideGrid(); return; }
        Rectangle area = BoundsOf(hwnd);
        if (area.IsEmpty) { HideGrid(); return; }
        var manual = area.Size == new Size(settings.Width, settings.Height) ? settings.Calibration : null;
        Rectangle? hint = manual ?? (client.Size == area.Size ? previous : null);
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
                detected = await Task.Run(() => next.Detect(hint, manual.HasValue));
            }
            if (!Current() || BoundsOf(hwnd) != area) return;
            if (detected is not { } bag)
            {
                HideGrid($"Сетка не видна. Откройте сумку и нажмите {RefreshKey} или задайте её границы.");
                return;
            }
            grid = previous = bag;
            client = area;
            vision = next;
            next = null;
            Relocate(vision, bag, entries);
            status = $"Сетка найдена   ·   {(manual.HasValue ? "Вручную" : "Авто")}   ·   {RefreshKey} обновит позиции";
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
