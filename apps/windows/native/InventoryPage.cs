using System.Text.Json;

namespace ExileWorth.Windows;

// Item positions, signatures and quotes live in this session only.
internal sealed record InventorySettings(bool Enabled = false, int Minimum = 5,
    PadButton OpenPad = PadButton.Back, Keys OpenKey = Keys.I)
{
    private static readonly string FileName = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vaaluation", "inventory.json");

    internal static bool UsableKey(Keys key) => key is >= Keys.A and <= Keys.Z or >= Keys.F1 and <= Keys.F12
        or >= Keys.D0 and <= Keys.D9 or Keys.Tab or Keys.MButton or Keys.XButton1 or Keys.XButton2;

    internal static InventorySettings Load()
    {
        try
        {
            if (new FileInfo(FileName) is { Exists: true, Length: < 4096 } &&
                JsonSerializer.Deserialize<InventorySettings>(File.ReadAllText(FileName)) is { Minimum: >= 1 and <= 10000 } saved)
                return saved with {
                    OpenPad = Enum.IsDefined(saved.OpenPad) ? saved.OpenPad : PadButton.Back,
                    OpenKey = UsableKey(saved.OpenKey) ? saved.OpenKey : Keys.I
                };
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        return new();
    }

    internal void Save()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FileName)!);
            File.WriteAllText(FileName, JsonSerializer.Serialize(this));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
}

internal sealed partial class InventoryPage : Panel
{
    private InventorySettings settings;
    private readonly Func<DesktopPreferences> preferences;
    private readonly Toggle enabled = new() { AccessibleName = "Показывать цены на вещах" };
    private readonly Label info = Ui.Label("", WindowTheme.Sans(9f), WindowTheme.AccentSoftText, true);
    private readonly Label help = Ui.Label("", WindowTheme.Sans(9f), WindowTheme.Muted, true);
    private readonly Label limit = Ui.Label("", WindowTheme.Sans(10f, FontStyle.Bold), WindowTheme.Foreground);
    private readonly Label summary = Ui.Eyebrow("Оценённые вещи");
    private readonly FlatButton openPad = new(ButtonKind.Chip, "") { AccessibleName = "Кнопка открытия инвентаря на геймпаде" };
    private readonly FlatButton openKey = new(ButtonKind.Chip, "") { AccessibleName = "Кнопка открытия инвентаря в игре" };
    private readonly ContextMenuStrip keyMenu = WindowTheme.Menu();
    private readonly ContextMenuStrip padMenu = WindowTheme.Menu();
    private readonly Label padHelp = Ui.Label("", WindowTheme.Sans(9f), WindowTheme.Muted, true);
    private readonly FlatButton refresh = new(ButtonKind.Chip, "Обновить");
    private readonly FlatButton clear = new(ButtonKind.Chip, "Очистить цены");
    private readonly InventoryList list = new();
    private readonly InventoryLayer layer = new();
    private readonly List<InventoryCheck> entries = [];
    internal event Action<Rectangle>? NeedSpace;

    internal InventoryPage(Func<DesktopPreferences> preferences)
    {
        this.preferences = preferences;
        settings = InventorySettings.Load();
        Dock = DockStyle.Fill;
        Margin = Padding.Empty;
        BackColor = WindowTheme.Overlay;
        AutoScroll = true;
        var stack = Ui.Stack(this.Px(15));
        stack.Dock = DockStyle.Top;
        var heading = Ui.Label("Цены на вещах", WindowTheme.Display(14), WindowTheme.Foreground);
        heading.Margin = new Padding(0,0,this.Px(16),this.Px(9));
        enabled.Margin = new Padding(0,this.Px(3),0,0);
        enabled.Checked = settings.Enabled;
        stack.Add(Ui.Row(heading, enabled));
        stack.Add(help);
        info.Margin = new Padding(0, this.Px(6), 0, this.Px(10));
        stack.Add(info);
        var actions = Ui.Row(openKey, openPad, refresh, clear);
        actions.WrapContents = true;
        stack.Add(actions);
        padHelp.Margin = new Padding(0, this.Px(7), 0, this.Px(5));
        stack.Add(padHelp);
        stack.Add(Ui.Eyebrow("Порог продажи"));
        var less = new FlatButton(ButtonKind.Chip, "−") { AccessibleName = "Уменьшить порог" };
        var more = new FlatButton(ButtonKind.Chip, "+") { AccessibleName = "Увеличить порог" };
        limit.Margin = new Padding(this.Px(7),this.Px(2),this.Px(12),0);
        stack.Add(Ui.Row(less, limit, more));
        var legend = Ui.Row();
        foreach (var choice in new[] { InventoryDecision.Sell, InventoryDecision.Review, InventoryDecision.Salvage })
        {
            var badge = InventoryPrice.Badge(choice);
            var text = Ui.Label("●  " + badge.Text, WindowTheme.Sans(9f, FontStyle.Bold), badge.Color);
            text.Margin = new Padding(this.Px(6),this.Px(6),this.Px(12),this.Px(6));
            legend.Controls.Add(text);
        }
        legend.WrapContents = true;
        legend.BackColor = Color.FromArgb(19, 34, 52);
        legend.Margin = new Padding(0,this.Px(10),0,this.Px(6));
        stack.Add(legend);
        var note = Ui.Label("≈ — ориентир. Жёлтая рамка просит уточнить цену. Перед разбором проверьте свойства вещи.",
            WindowTheme.Sans(8.7f), WindowTheme.Muted, true);
        stack.Add(note);
        stack.Add(summary);
        stack.Add(list);
        Controls.Add(stack);
        void Wrap()
        {
            actions.MaximumSize = new Size(Math.Max(this.Px(210), ClientSize.Width - this.Px(58)), 0);
            foreach (var label in new[] { info, help, padHelp, note, summary })
                label.MaximumSize = actions.MaximumSize;
        }
        SizeChanged += (_, _) => Wrap();
        Wrap();
        less.Click += (_, _) => ChangeThreshold(-1);
        more.Click += (_, _) => ChangeThreshold(1);
        clear.Click += (_, _) => { entries.Clear(); Redraw(); };
        refresh.Click += (_, _) => RequestScan(90, fromPad: padMode);
        openKey.Click += (_, _) => ChooseOpenKey();
        openPad.Click += (_, _) => ChooseOpenPad();
        enabled.CheckedChanged += (_, _) =>
        {
            settings = settings with { Enabled = enabled.Checked };
            settings.Save();
            if (!settings.Enabled) { Reset(); poll.Stop(); }
            else
            {
                FollowGame(GameHotkey.ForegroundGame());
                RequestScan(180);
            }
            Redraw();
        };
        VisibleChanged += (_, _) => { if (Visible) Redraw(); };
        poll.Tick += (_, _) => PollKeys();
        CurrencyIcons.Changed += ArtChanged;
        Redraw();
    }

    private static string KeyName(Keys key) => key switch
    {
        >= Keys.D0 and <= Keys.D9 => ((int)key - (int)Keys.D0).ToString(),
        Keys.MButton => "Колесо", Keys.XButton1 => "Мышь 4", Keys.XButton2 => "Мышь 5",
        _ => key.ToString()
    };

    private bool KeyTaken(Keys key) => preferences().Hotkeys.Items.Any(b => b.Key == key && b.Modifiers == 0);

    private void ChooseOpenKey()
    {
        keyMenu.Items.Clear();
        var available = Enum.GetValues<Keys>().Where(InventorySettings.UsableKey).Distinct();
        foreach (var group in available.GroupBy(k => k switch
        {
            >= Keys.A and <= Keys.M => "A — M",
            >= Keys.N and <= Keys.Z => "N — Z",
            >= Keys.D0 and <= Keys.D9 => "0 — 9",
            >= Keys.F1 and <= Keys.F12 => "F1 — F12",
            _ => "Мышь и Tab"
        }))
        {
            var category = new ToolStripMenuItem(group.Key);
            keyMenu.Items.Add(category);
            foreach (var k in group)
            {
                bool taken = KeyTaken(k);
                var item = new ToolStripMenuItem(KeyName(k) + (taken ? "  ·  занято" : ""))
                    { Checked = k == settings.OpenKey, Enabled = !taken };
                item.Click += (_, _) =>
                {
                    settings = settings with { OpenKey = k };
                    settings.Save();
                    lastBindings = null;
                    openKeyDown = Down(k);
                    Redraw();
                };
                category.DropDownItems.Add(item);
            }
        }
        keyMenu.Show(openKey, new Point(0, openKey.Height));
    }

    private void ArtChanged()
    {
        list.Invalidate();
        if (layer.Visible) layer.Invalidate();
    }

    private void ChangeThreshold(int direction)
    {
        int n = settings.Minimum;
        int step = (n + Math.Min(0, direction)) switch { >= 1000 => 100, >= 100 => 10, >= 20 => 5, _ => 1 };
        settings = settings with { Minimum = Math.Clamp(n + step * direction, 1, 10000) };
        settings.Save();
        Redraw();
    }

    private void Redraw()
    {
        if (IsDisposed || Disposing) return;
        string amount = settings.Minimum.ToString();
        limit.Text = amount + " " + CurrencyText.Counted("exalted", amount);
        string keyName = KeyName(settings.OpenKey);
        openKey.Text = $"{keyName} ▾";
        help.Text = (KeyTaken(settings.OpenKey)
            ? $"Кнопка {keyName} занята. Выберите другую кнопку сумки. "
            : $"Откройте сумку кнопкой {keyName}. Сетка определяется заново при каждом открытии. ") +
            $"Наведите на вещь и нажмите {preferences().Hotkeys.Primary}. Для обновления позиций нажмите {RefreshKey}.";
        refresh.Enabled = settings.Enabled;
        if (grid == null) entries.RemoveAll(e => Environment.TickCount64 - e.At > 30 * 60_000);
        clear.Enabled = entries.Count > 0;
        UpdatePadHelp();
        info.Text = !settings.Enabled ? "Включите показ цен, чтобы начать." : status;
        list.UpdateRows(entries, settings.Minimum);
        var total = InventoryTotal.Calculate(list.Entries);
        summary.Text = grid == null && total.Checked > 0
            ? $"Последняя сумка  ·  Учтено {total.Priced} из {total.Checked}" : total.Summary;
        if (!settings.Enabled || grid == null || hideForFocus || target == 0 || Foreground() != target)
        {
            layer.Hide();
            return;
        }
        layer.Items = list.Entries;
        layer.Threshold = settings.Minimum;
        layer.Place(ScreenGrid, client, padMode);
        if (!layer.Visible) layer.Show();
        layer.Invalidate();
    }

    internal void AvoidGrid()
    {
        if (grid != null && settings.Enabled) NeedSpace?.Invoke(ScreenGrid);
    }

    internal InventoryCheck? BeginCheck(nint game, Point point)
    {
        if (!settings.Enabled || game != target || grid is null || !ScreenGrid.Contains(point)) return null;
        return new(generation, new Point(point.X - client.X, point.Y - client.Y));
    }

    internal bool IsAnotherItem(InventoryCheck? last, nint game, Point point)
    {
        if (game == target && !opening.IsCompleted) return true;
        if (BeginCheck(game, point) is not { } current) return false;
        if (last == null || !entries.Contains(last) || !last.Located) return true;
        return !InventoryVision.Pixels(grid!.Value, last.Slots).Contains(current.Cursor);
    }

    internal void Record(InventoryCheck? check, ItemPreview item)
    {
        if (check == null || grid is not { } bag || check.Generation != generation || vision == null) return;
        Size? size = item.Cells is [> 0 and <= 5, > 0 and <= 5] cells ? new Size(cells[0], cells[1]) : null;
        // A pad check carries the lower edge seen at the instant of the
        // command, even when another item is selected before the quote arrives.
        bool fromPad = !check.Located && !check.Slots.IsEmpty;
        var area = check.Located ? check.Slots : fromPad
            ? InventoryVision.PadItem(check.Slots, size ?? (item.ExchangeOnly ? new Size(1, 1) : null))
            : vision.Hover(bag, check.Cursor, size);
        if (area is not { } slots)
        {
            status = fromPad ? "Размер вещи не совпадает с выделением. Выберите её ещё раз."
                : $"Неясны границы вещи. Наведите на неё курсор и нажмите {RefreshKey}.";
            Redraw();
            return;
        }
        check.Slots = slots;
        // A click can swap the artwork under the cursor. Show a fresh price
        // now, but never relocate the new item using the previous one's art.
        check.Stamp = touched.Any(p => slots.Contains(p)) ? null : vision.Sign(bag, slots);
        check.Located = true;
        check.Preview = item;
        check.Quote = InventoryPrice.From(item);
        entries.RemoveAll(e => e == check || e.Located && e.Slots.IntersectsWith(slots));
        entries.Add(check);
        if (entries.Count > 60) entries.RemoveAt(0);
        status = "Сетка найдена   ·   Цена записана";
        Redraw();
    }

    internal void UpdateQuote(InventoryCheck? check, PriceResult result)
    {
        if (check?.Preview is not { } preview || !entries.Contains(check)) return;
        check.Quote = InventoryPrice.From(preview, result);
        Redraw();
    }

    internal void ChangeLeague() => Reset();
    private void Reset()
    {
        entries.Clear();
        HideGrid();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            CurrencyIcons.Changed -= ArtChanged;
            ++generation;
            poll.Dispose();
            padMenu.Dispose();
            keyMenu.Dispose();
            vision?.Dispose();
            layer.Dispose();
        }
        base.Dispose(disposing);
    }
}
