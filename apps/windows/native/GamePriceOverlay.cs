using System.Diagnostics;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

/// <summary>What the compact overlay shows for the current price check.</summary>
internal sealed record PriceView(
    string Title, string Meta, IReadOnlyList<Listing> Listings, IReadOnlyList<Modifier> Filters,
    TypicalPrice? Typical, int Total, string? Currency, bool Busy, bool HasItem, Uri? TradeUrl, int CooldownSeconds = 0, bool Exchange = false,
    string ExchangeUnit = "chaos", string Status = "securable", string Game = "poe1", string? Rewards = null, string? LimitExplanation = null,
    bool Equipment = true, QuickEstimate? Estimate = null, bool AwaitingSearch = false, string? IconName = null, string? MatchedIconUrl = null, bool Snapshot = false);

/// <summary>
/// The compact in-game panel. It opens without focus; clicking a minimum input
/// temporarily activates it for typing. Other clicks keep the game focused.
/// </summary>
internal sealed class GamePriceOverlay : Form
{
    public static readonly (string Label, string? Id, string Short)[] CurrencyFilters =
    [
        ("Все валюты", null, "Все"), ("Сфера алхимии", "alch", "Алх."), ("Сфера хаоса", "chaos", "Хаос"),
        ("Сфера возвышения", "exalted", "Возв."), ("Божественная сфера", "divine", "Бож."),
    ];

    private readonly RateStrip rates = new(sidebar: false) { Dock = DockStyle.Fill };
    private bool ratesVisible;
    private int StripHeight => ratesVisible ? 94 : 66;
    internal void UpdateRates(RateSnapshot? snapshot) => rates.ShowRates(snapshot);
    private const int LeaguePickerWidth = 250;
    private bool bulkOpen;
    public bool ItemTabVisible => Visible && !bulkOpen && (priceTab.Selected || craftTab.Selected) && !rewards.Visible;
    public bool AcceptsHideKey => ItemTabVisible && HasKeyboardFocus && !modifiers.Editing;
    public bool HasKeyboardFocus => bulkOpen || (IsHandleCreated && GetForegroundWindow() == Handle);

    internal void ShowBulkDialog(BulkWindow dialog)
    {
        if (bulkOpen || IsDisposed) return;
        // A modal window has its own HWND. Treat it as part of this overlay
        // while it owns keyboard focus, including when a confirmation opens.
        bulkOpen = true;
        try { dialog.ShowDialog(this); }
        finally { bulkOpen = false; }
    }

    private readonly Func<DesktopPreferences> preferences;
    private readonly Action<League> selectLeague;
    private readonly Worker tradeWorker = new();
    private readonly FlatButton priceTab = new(ButtonKind.Tab, "Цена") { TabStop = false };
    private readonly FlatButton tradeTab = new(ButtonKind.Tab, "Сделки") { TabStop = false };
    private readonly FlatButton inventoryTab = new(ButtonKind.Tab, "Инвентарь") { TabStop = false };
    internal InventoryPage Inventory { get; }
    private readonly System.Windows.Forms.Timer priceTimer = new() { Interval = 60_000 };
    internal int PriceLifetime => priceTimer.Interval;
    internal bool KeepsPrice => priceTimer.Enabled && priceTab.Selected && !rewards.Visible;
    internal void KeepPrice()
    {
        if (!Visible || !priceTab.Selected || pinned || rewards.Visible) return;
        priceTimer.Stop();
        priceTimer.Start();
    }

    internal void ExpirePrice()
    {
        if (!KeepsPrice || pinned) { priceTimer.Stop(); return; }
        // Never interrupt a text edit or modal operation.
        if (bulkOpen || modifiers.Editing || drag != null) return;
        priceTimer.Stop();
        Hide();
    }

    private readonly FlatButton craftTab = new(ButtonKind.Tab, "Крафт") { TabStop = false };
    private readonly FlatButton[] gameButtons =
    [
        new(ButtonKind.Chip, "PoE 1") { TabStop = false, Tag = "poe1", AccessibleName = "Path of Exile 1" },
        new(ButtonKind.Chip, "PoE 2") { TabStop = false, Tag = "poe2", AccessibleName = "Path of Exile 2" },
    ];
    /// <summary>The league, as a dropdown: pick another without opening Settings.</summary>
    private readonly FlatButton league = new(ButtonKind.Chip, "Лига  ▾")
    {
        TabStop = false, AccessibleName = "Лига", Anchor = AnchorStyles.None, Margin = Padding.Empty,
    };

    private readonly PriceHeader header = new(compact: true) { Dock = DockStyle.Fill, BackColor = WindowTheme.Overlay };
    private readonly ModifierView modifiers = new(compact: true) { Dock = DockStyle.Fill, BackColor = WindowTheme.Overlay };
    private readonly Panel rewardIcons = new() { Dock = DockStyle.Left, Visible = false, BackColor = WindowTheme.Overlay };
    private readonly RichTextBox rewards = new() {
        Visible = false, ReadOnly = true, Multiline = true, ScrollBars = RichTextBoxScrollBars.Vertical, DetectUrls = false,
        Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = WindowTheme.Overlay,
        ForeColor = WindowTheme.Foreground, Font = WindowTheme.Sans(9.5f), TabStop = false
    };
    private readonly ListingView listings = new(compact: true)
    {
        Dock = DockStyle.Fill, BackColor = WindowTheme.Overlay, ShowLevel = false,
        Placeholder = "Наведите курсор на предмет и нажмите сочетание клавиш.",
    };
    private readonly FlatButton currency = new(ButtonKind.Chip, "Все  ▾") { TabStop = false, AccessibleName = "Валюта цены" };
    private readonly CurrencyPicker picker = new();
    private readonly FlatButton properties = new(ButtonKind.Chip, "⚙ Фильтры предмета") { TabStop = false, AccessibleName = "Фильтры предмета", Anchor = AnchorStyles.Left };
    private readonly FlatButton preset = new(ButtonKind.Chip, "Точно  ▾") { TabStop = false };
    private readonly PresetPicker presetPicker = new();
    private readonly OptionPicker statusPicker = new("Продавцы")
    {
        Options = DesktopPreferences.ListingStatuses.Select(option => (option.Label, option.Id)).ToArray(),
    };
    private readonly OptionPicker leaguePicker = new("Лига", LeaguePickerWidth);
    private string? selectedLeague;
    private League[] availableLeagues = [];
    private readonly FlatButton sellers = new(ButtonKind.Chip, "Выкуп  ▾") { TabStop = false, AccessibleName = "Продавцы" };
    private string selectedStatus = "securable";
    private int? selectedPreset;
    private readonly FlatButton search = new(ButtonKind.Accent, "Поиск") { TabStop = false, Enabled = false };
    private readonly FlatButton tradeSite = new(ButtonKind.Chip, "Торговля ↗") { TabStop = false, Enabled = false };
    private readonly Label status = new()
    {
        Dock = DockStyle.Fill, AutoEllipsis = true, Font = WindowTheme.Sans(8f),
        ForeColor = WindowTheme.Dim, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false,
    };
    public event Action<string, bool, bool> Handled
    {
        add => trades.Handled += value;
        remove => trades.Handled -= value;
    }
    private readonly TradeView trades = new(compact: true)
    {
        Dock = DockStyle.Fill, BackColor = WindowTheme.Overlay,
        Placeholder = "Здесь появятся входящие и исходящие запросы на обмен за последние 30 минут.",
    };
    private readonly Label tradeStatus = new()
    {
        Dock = DockStyle.Fill, AutoEllipsis = true, Font = WindowTheme.Sans(8f),
        ForeColor = WindowTheme.Dim, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false,
    };
    private sealed class CraftItemLabel : Label
    {
        public string? IconName { get; set; }
        public string? MatchedIconUrl { get; set; }

        protected override void OnPaint(PaintEventArgs e)
        {
            var text = PriceArt.WithIcon(this, e.Graphics, IconName, ClientRectangle, 32, MatchedIconUrl);
            WindowTheme.Text(e.Graphics, Text, Font, text, ForeColor, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
        }
    }

    private readonly CraftItemLabel craftItem = new()
    {
        Dock = DockStyle.Fill, AutoEllipsis = true, Font = WindowTheme.Display(12f),
        ForeColor = WindowTheme.Foreground, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false,
    };
    private readonly Label craftStatus = new()
    {
        Dock = DockStyle.Fill, AutoEllipsis = true, Font = WindowTheme.Sans(8f),
        ForeColor = WindowTheme.Dim, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false,
    };
    private readonly FlatButton calculateCraft = new(ButtonKind.Accent, "Рассчитать")
    {
        TabStop = false, Enabled = false, Anchor = AnchorStyles.Right, AccessibleName = "Рассчитать крафт",
    };
    private readonly CraftReport craftReport = new();
    private readonly FlatButton tradeCraft = new(ButtonKind.Chip, "По рынку")
    {
        TabStop = false, Anchor = AnchorStyles.Right, AccessibleName = "Уточнить по объявлениям",
    };
    private readonly FlatButton resetCraft = new(ButtonKind.Chip, "Сброс")
    {
        TabStop = false, Anchor = AnchorStyles.Right, AccessibleName = "Начать новый план с этой вещи",
    };
    private readonly Panel craftPage = new() { Dock = DockStyle.Fill };
    private bool craftLoading, craftAvailable;
    private CraftResult? craftSummary;
    public event Action? CraftRequested;
    public event Action? CraftOpened;
    public event Action? BulkRequested;
    private readonly FlatButton bulkButton = new(ButtonKind.Chip, "Опт TFT") { TabStop = false, Visible = false };
    public event Action? CraftTradeRequested;
    public event Action? CraftConfirmRequested;
    public event Action? CraftResetRequested;
    public bool CraftTabActive => craftTab.Selected && Visible;
    public bool IsCraftSelected => CraftTabActive && craftAvailable;
    private readonly Panel pricePage = new() { Dock = DockStyle.Fill };
    private readonly Panel tradePage = new() { Dock = DockStyle.Fill };
    private readonly BufferedTable priceLayout = new() { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 6, Margin = Padding.Empty };
    private IReadOnlyList<Modifier>? shownFilters;
    private string? selectedCurrency;
    private nint game;
    /// <summary>The game the panel shows ("poe1" or "poe2"); its Trades tab lists that game's trades only.</summary>
    private string? shownGame;
    private Uri? tradeUrl;
    private bool loadingTrades, reloadTrades, sending, busy, hasItem;
    private int cooldownSeconds;
    public event Action<bool, string[], Dictionary<string, double>>? WaitingFiltersChanged;
    private readonly ToolTip tip = new() { InitialDelay = 300, ShowAlways = true };
    private OverlayPlacement? placement = OverlayPlacement.Load();
    private Control? drag;
    private bool tradePopup;

    private sealed class BufferedTable : TableLayoutPanel
    {
        public BufferedTable() => DoubleBuffered = true;
    }
    /// <summary>
    /// Set when a buy request opened the panel: it then stays up through clicks
    /// and Escape in the game, and only the close button puts it away.
    /// </summary>
    private bool autoPin;
    private bool pinned => autoPin || pin.Selected;
    private static Bitmap PinIcon(bool active)
    {
        var image = new Bitmap(72, 72);
        using var g = Graphics.FromImage(image);
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        g.ScaleTransform(3, 3);
        g.TranslateTransform(12, 12);
        if (!active) g.RotateTransform(35);
        using var pen = new Pen(active ? WindowTheme.AccentSoftText : WindowTheme.Body, 1.8f)
        {
            LineJoin = System.Drawing.Drawing2D.LineJoin.Round,
            EndCap = System.Drawing.Drawing2D.LineCap.Round
        };
        Point[] outline = [new(-5,-9),new(5,-9),new(4,-7),new(4,-2),new(7,1),new(7,3),new(-7,3),new(-7,1),new(-4,-2),new(-4,-7)];
        if (active) g.FillPolygon(pen.Brush, outline);
        g.DrawPolygon(pen, outline);
        g.DrawLine(pen, 0, 3, 0, 10);
        return image;
    }
    private Bitmap freePin = PinIcon(false), fixedPin = PinIcon(true);
    private readonly FlatButton pin = new(ButtonKind.Icon, "") {
        TabStop = false, AccessibleName = "Закрепить оверлей", Anchor = AnchorStyles.Right, Margin = Padding.Empty
    };
    public bool CombiningPages => pin.Selected;
    public bool WatchingRewards => Visible && CombiningPages && priceTab.Selected && rewards.Visible;
    public event Action<nint>? RewardsScrolled;
    private readonly System.Windows.Forms.Timer scrollPause = new() { Interval = 420 };
    private nint scrollTarget;

    private void OnScrollPause(object? sender, EventArgs e)
    {
        if (WatchingRewards && game == scrollTarget && GetForegroundWindow() == game)
        {
            // Keep only the latest pending position while a page is being priced.
            if (busy) return;
            scrollPause.Stop();
            RewardsScrolled?.Invoke(game);
        }
        else scrollPause.Stop();
    }

    public int ComparisonRevision { get; private set; }
    private void SetPin(bool value)
    {
        priceTimer.Stop();
        autoPin = false;
        if (!value) { scrollPause.Stop(); ComparisonRevision++; }
        pin.Selected = value;
        pin.Icon = value ? fixedPin : freePin;
        pin.AccessibleName = value ? "Открепить оверлей" : "Закрепить оверлей";
    }

    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint hwnd, out uint pid);
    private static bool ScreenshotActive()
    {
        var foreground = GetForegroundWindow();
        if (foreground == 0) return true; // Transient focus change when opening the snip toolbar.
        GetWindowThreadProcessId(foreground, out uint id);
        try
        {
            using var app = Process.GetProcessById((int)id);
            return app.ProcessName is "SnippingTool" or "ScreenClippingHost" or "ScreenSketch";
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception) { return false; }
    }

    public void FocusLost()
    {
        Inventory.GameBlurred();
        if (bulkOpen || !Visible) return;
        if (!pinned && GetForegroundWindow() == 0)
        {
            RecheckFocusAsync();
            return;
        }
        if (!(pin.Selected && ScreenshotActive())) Hide();
    }

    // Enter in a modifier field transfers focus to another process. Windows
    // can briefly report no foreground window during that handoff.
    private async void RecheckFocusAsync()
    {
        await Task.Delay(150);
        if (!IsDisposed && Visible && !pinned && !HasKeyboardFocus && GameHotkey.ForegroundGame() == 0)
            Hide();
    }
    /// <summary>The root layout; its second row is the "update ready" bar, zero high while there is none.</summary>
    private TableLayoutPanel? overlayRoot;
    private readonly Label updateText = new()
    {
        Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false, AutoEllipsis = true,
        BackColor = Color.Transparent,
    };
    private string? updateVersion;
    private string? laterVersion;

    /// <summary>Raised by the in-game "Обновить" button.</summary>
    public event Action? UpdateRequested;

    private int UpdateBarHeight => updateVersion is not null && updateVersion != laterVersion ? this.Px(30) : 0;
    private readonly TradeLauncher launcher = new();
    private MouseHook? mouseCallback;
    private nint mouseHook;
    private MouseHook? keyboardCallback;
    private nint keyboardHook;

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        if (!Visible)
        {
            priceTimer.Stop();
            scrollPause.Stop();
            StopWatchingInput();
            return;
        }
        launcher.Hide();
        mouseCallback ??= ObserveClick;
        keyboardCallback ??= ObserveEscape;
        nint module = GetModuleHandle(null);
        if (mouseHook == 0) mouseHook = SetWindowsHookEx(14, mouseCallback, module, 0); // WH_MOUSE_LL
        if (keyboardHook == 0) keyboardHook = SetWindowsHookEx(13, keyboardCallback, module, 0); // WH_KEYBOARD_LL
    }

    /// <summary>
    /// Watches clicks anywhere on screen without consuming them, so a click on
    /// the game stays in the game. Price checks have their own grace period.
    /// </summary>
    private nint ObserveClick(int code, nint message, nint data)
    {
        // Observe user scrolling only. Do not consume or synthesize game input.
        if (code >= 0 && message == 0x020A && WatchingRewards && IsHandleCreated && game != 0)
        {
            var point = new NativePoint(Marshal.ReadInt32(data), Marshal.ReadInt32(data, sizeof(int)));
            if (GetForegroundWindow() == game && GetAncestor(WindowFromPhysicalPoint(point), 2) == game)
            {
                scrollTarget = game;
                scrollPause.Stop();
                scrollPause.Start();
            }
        }
        if (code >= 0 && (message == 0x0201 || message == 0x0204 || message == 0x0207) && IsHandleCreated)
        {
            // Low-level hook points are physical pixels. Asking which window is
            // under the point stays correct when monitors use different scaling,
            // where comparing them with Bounds (logical pixels) would not.
            var point = new NativePoint(Marshal.ReadInt32(data), Marshal.ReadInt32(data, sizeof(int)));
            nint target = WindowFromPhysicalPoint(point);
            bool inside = target != 0 && GetAncestor(target, 2) == Handle; // GA_ROOT
            // A bound middle click is sampled by GameHotkey a few milliseconds later.
            // Dismissing first would turn a toggle-off into an immediate reopen.
            bool bound = message == 0x0207 && preferences().Hotkeys.Items.Any(item =>
                item.Key == Keys.MButton && item.Modifiers == ButtonReader.Modifiers);
            if (!inside && !pinned && !bound && !bulkOpen && !KeepsPrice)
                BeginInvoke(() => { if (Visible && !pinned && !bulkOpen && !KeepsPrice) Hide(); });
        }
        return CallNextHookEx(0, code, message, data);
    }

    private nint ObserveEscape(int code, nint message, nint data)
    {
        if (code >= 0 && !bulkOpen && message == 0x0100 && Marshal.ReadInt32(data) == (int)Keys.Escape && IsHandleCreated && !pinned && !(HasKeyboardFocus && modifiers.Editing))
            BeginInvoke(() => { if (Visible && !pinned && !bulkOpen) Hide(); });
        return CallNextHookEx(0, code, message, data);
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        if (IsHandleCreated && Visible && !pinned) RecheckFocusAsync();
    }

    private void StopWatchingInput()
    {
        if (mouseHook != 0) UnhookWindowsHookEx(mouseHook);
        if (keyboardHook != 0) UnhookWindowsHookEx(keyboardHook);
        mouseHook = keyboardHook = 0;
    }

    [StructLayout(LayoutKind.Sequential)]
    private readonly record struct NativePoint(int X, int Y);
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")] private static extern nint WindowFromPhysicalPoint(NativePoint point);
    [DllImport("user32.dll")] private static extern nint GetAncestor(nint window, uint flags);
    private delegate nint MouseHook(int code, nint message, nint data);
    [DllImport("user32.dll")] private static extern nint SetWindowsHookEx(int id, MouseHook callback, nint module, uint thread);
    [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(nint hook);
    [DllImport("user32.dll")] private static extern nint CallNextHookEx(nint hook, int code, nint message, nint data);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern nint GetModuleHandle(string? name);

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ExStyle |= 0x08000000 | 0x00000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
            parameters.ClassStyle |= 0x00020000; // CS_DROPSHADOW
            return parameters;
        }
    }

    public GamePriceOverlay(Action<string?, string[], Dictionary<string, double>> selectCurrency, Action<string[], Dictionary<string, double>> runSearch, Func<DesktopPreferences> preferences,
        Action<string, string[], Dictionary<string, double>> selectStatus, Action<string> selectGame,
        Action<League> selectLeague)
    {
        this.selectLeague = selectLeague;
        this.preferences = preferences;
        priceTimer.Tick += (_, _) => ExpirePrice();
        Inventory = new InventoryPage(preferences);
        Inventory.NeedSpace += area =>
        {
            // Do not save an automatic nudge as the user's placement.
            if (Visible && Bounds.IntersectsWith(area) && drag == null && !tradePopup)
            {
                var screen = Screen.FromRectangle(area).WorkingArea;
                if (area.Left - Width - this.Px(12) >= screen.Left) Left = area.Left - Width - this.Px(12);
            }
        };
        launcher.OpenRequested += OpenTrades;
        DoubleBuffered = true;
        Text = "CHApoe Overlay — оценка";
        AccessibleName = Text;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = WindowTheme.Overlay;
        ForeColor = WindowTheme.Foreground;
        Font = WindowTheme.Sans(9f);
        int S(int value) => value * DeviceDpi / 96;

        // Tabs and controls have independent widths. Long league names cannot squeeze the tabs.
        var strip = new BufferedTable
        {
            Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, BackColor = WindowTheme.Raised,
            Padding = new Padding(S(10), S(5), S(6), S(5)), Margin = Padding.Empty,
        };
        strip.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        strip.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        var tabs = new BufferedTable { Dock = DockStyle.Fill, RowCount = 1, ColumnCount = 8, Margin = Padding.Empty };
        for (int i = 0; i < tabs.ColumnCount; i++)
            tabs.ColumnStyles.Add(i == 5 ? new ColumnStyle(SizeType.Percent, 100) : new ColumnStyle(SizeType.AutoSize));
        var mark = new BrandMark(S(18)) { Anchor = AnchorStyles.Left, Margin = new Padding(0, 0, S(8), 0) };
        var close = new FlatButton(ButtonKind.Icon, "✕") { TabStop = false, AccessibleName = "Скрыть оверлей", Anchor = AnchorStyles.Right, Margin = Padding.Empty };
        priceTab.Anchor = tradeTab.Anchor = craftTab.Anchor = inventoryTab.Anchor = AnchorStyles.Left;
        tabs.Controls.Add(mark, 0, 0);
        tabs.Controls.Add(priceTab, 1, 0);
        tabs.Controls.Add(tradeTab, 2, 0);
        tabs.Controls.Add(craftTab, 3, 0);
        pin.Icon = freePin;
        tabs.Controls.Add(inventoryTab, 4, 0);
        tabs.Controls.Add(pin, 6, 0);
        tabs.Controls.Add(close, 7, 0);
        strip.Controls.Add(tabs, 0, 0);
        var gameRow = new BufferedTable { Dock = DockStyle.Fill, RowCount = 1, ColumnCount = 3, Margin = Padding.Empty };
        for (int i = 0; i < gameButtons.Length; i++)
        {
            var button = gameButtons[i];
            string id = (string)button.Tag!;
            button.Margin = new Padding(0, 0, S(3), 0);
            button.Click += (_, _) =>
            {
                if (HasKeyboardFocus && game != 0) SetForegroundWindow(game);
                selectGame(id);
            };
            gameRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            gameRow.Controls.Add(button, i, 0);
        }
        gameRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        league.Anchor = AnchorStyles.Left;
        gameRow.Controls.Add(league, 2, 0);
        strip.Controls.Add(gameRow, 0, 1);
        strip.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        rates.Visible = false;
        strip.Controls.Add(rates,0,2);
        scrollPause.Tick += OnScrollPause;
        pin.Click += (_, _) =>
        {
            SetPin(!pinned);
            if (!pinned && hasItem) KeepPrice();
            if (rewards.Visible && !busy)
                status.Text = CombiningPages ? "Прокрутите список и подождите. Закройте для сброса." : "Повторите сканирование для нового сравнения";
        };
        strip.Paint += (_, e) =>
        {
            using var line = new Pen(WindowTheme.Hairline);
            e.Graphics.DrawLine(line, 0, strip.Height - 1, strip.Width, strip.Height - 1);
        };
        foreach (var handle in new Control[] { strip, tabs, gameRow, mark, craftItem }) EnableDrag(handle);
        league.Click += (_, _) =>
        {
            if (game != 0) SetForegroundWindow(game);
            if (availableLeagues.Length == 0) return;
            picker.Visible = presetPicker.Visible = statusPicker.Visible = false;
            var corner = PointToClient(league.Parent!.PointToScreen(new Point(league.Right, league.Bottom + S(2))));
            leaguePicker.Toggle(new Point(Math.Max(S(4), corner.X - S(LeaguePickerWidth)), corner.Y), selectedLeague ?? "");
        };
        leaguePicker.Chosen += id =>
        {
            var entry = availableLeagues.FirstOrDefault(option => option.Id == id);
            if (entry is not null) selectLeague(entry);
        };
        close.Click += (_, _) =>
        {
            SetPin(false);
            Hide();
        };
        priceTab.Click += (_, _) => OpenPanel(game, preferences().NearCursor, priceTab);
        tradeTab.Click += async (_, _) =>
        {
            SelectTab(tradeTab);
            await LoadTradesAsync();
        };
        inventoryTab.Click += (_, _) => OpenPanel(game, preferences().NearCursor, inventoryTab);
        craftTab.Click += (_, _) =>
        {
            LeavePopup();
            SelectTab(craftTab);
            CraftOpened?.Invoke();
        };

        // Search controls stay in place when an item adds comparison options.
        TableLayoutPanel ToolRow(params Control[] actions)
        {
            var row = new TableLayoutPanel
            {
                Dock = DockStyle.Fill, ColumnCount = actions.Length + 1, RowCount = 1,
                Padding = new Padding(S(10), 0, S(10), 0), Margin = Padding.Empty,
            };
            for (int i = 0; i < actions.Length; ++i)
            {
                bool last = i == actions.Length - 1;
                if (last) row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
                row.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
                actions[i].Anchor = last ? AnchorStyles.Right : AnchorStyles.Left;
                actions[i].Margin = new Padding(0, 0, last ? 0 : S(7), 0);
                row.Controls.Add(actions[i], last ? i + 1 : i, 0);
            }
            return row;
        }
        bulkButton.Click += (_, _) => BulkRequested?.Invoke();
        var toolbar = ToolRow(currency, sellers, search, bulkButton, tradeSite);
        var comparisons = ToolRow(properties, preset);
        tip.SetToolTip(properties, "Уровень, качество, гнёзда и состояние предмета. Снимите ненужные флажки и нажмите «Поиск».");
        properties.Click += (_, _) =>
        {
            picker.Visible = presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
            modifiers.ToggleProperties();
            UpdateModifierTools();
            if (HasKeyboardFocus && game != 0) SetForegroundWindow(game);
        };
        tip.SetToolTip(currency, "Показывать цены только в выбранной валюте");
        tip.SetToolTip(pin, "Цена видна минуту. Закрепите окно, чтобы оставить его открытым или сравнить награды.");
        tip.SetToolTip(search, "Повторить поиск с выбранными свойствами");
        foreach (var button in gameButtons)
            tip.SetToolTip(button, $"Оценка предметов в {DesktopPreferences.GameName((string)button.Tag!)}");
        tip.SetToolTip(sellers, "Выберите мгновенный выкуп, личную встречу или оба варианта.\nПри личной встрече продавец может занизить цену и не отвечать.");
        sellers.Click += (_, _) =>
        {
            picker.Visible = presetPicker.Visible = false;
            var below = PointToClient(sellers.Parent!.PointToScreen(new Point(sellers.Left, sellers.Bottom + S(4))));
            below.X = Math.Clamp(below.X, 0, Math.Max(0, ClientSize.Width - S(212)));
            statusPicker.Toggle(below, selectedStatus);
        };
        statusPicker.Chosen += id => selectStatus(id, modifiers.Selected, modifiers.Minimums);
        tip.SetToolTip(tradeSite, "Открыть результаты на pathofexile.com");
        currency.Click += (_, _) =>
        {
            presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
            var below = PointToClient(currency.Parent!.PointToScreen(new Point(currency.Left, currency.Bottom + S(4))));
            picker.Toggle(below, selectedCurrency);
        };
        picker.Chosen += id => selectCurrency(id, modifiers.Selected, modifiers.Minimums);
        search.Click += (_, _) =>
        {
            if (!modifiers.HasValidMinimums) return;
            if (game != 0) SetForegroundWindow(game);
            runSearch(modifiers.Selected, modifiers.Minimums);
        };
        modifiers.EditingRequested += () => SetForegroundWindow(Handle);
        modifiers.EditingFinished += () => { if (game != 0) SetForegroundWindow(game); };
        modifiers.Changed += () =>
        {
            UpdateSearch();
            UpdateModifierTools();
            tradeSite.Enabled = false;
            if (cooldownSeconds > 0)
            {
                WaitingFiltersChanged?.Invoke(modifiers.HasValidMinimums, modifiers.Selected, modifiers.Minimums);
                status.Text = modifiers.HasValidMinimums ? "Фильтры сохранены для автопоиска." : "Проверьте значения фильтров.";
            }
            else status.Text = "Фильтры изменены. Нажмите «Поиск», чтобы обновить цены.";
        };
        tradeSite.Click += (_, _) =>
        {
            if (tradeUrl is not null) Process.Start(new ProcessStartInfo(tradeUrl.AbsoluteUri) { UseShellExecute = true });
        };

        var modifierHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(S(10), S(4), S(6), 0), Margin = Padding.Empty };
        modifierHost.Controls.Add(modifiers);
        tip.SetToolTip(preset, "Снизить минимальные значения выбранных свойств относительно исходных");
        preset.Click += (_, _) =>
        {
            picker.Visible = statusPicker.Visible = false;
            var below = PointToClient(preset.Parent!.PointToScreen(new Point(preset.Left, preset.Bottom + S(4))));
            below.X = Math.Clamp(below.X, 0, Math.Max(0, ClientSize.Width - S(112)));
            presetPicker.Toggle(below, selectedPreset);
        };
        presetPicker.Chosen += percent => modifiers.ApplyPreset(percent);

        var listHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(S(8), S(4), S(4), 0), Margin = Padding.Empty };
        listHost.Controls.Add(listings);
        listHost.Controls.Add(rewards);
        // Keep the text selectable. Icons follow the original character offset
        // of each reward even when long names wrap to more than one line.
        rewardIcons.Width = S(21);
        listHost.Controls.Add(rewardIcons);
        rewards.VScroll += (_, _) => rewardIcons.Invalidate();
        rewards.Resize += (_, _) => rewardIcons.Invalidate();
        rewardIcons.Paint += (_, e) =>
        {
            int side = Math.Min(S(17), rewards.Font.Height);
            foreach (var (index, item) in PriceArt.RewardIcons(rewards.Text))
            {
                int y = rewards.GetPositionFromCharIndex(index).Y;
                if (y + side > 0 && y < rewardIcons.Height && CurrencyIcons.Get(item) is { } icon)
                    PriceArt.DrawFitted(e.Graphics, icon, new Rectangle(0, y, side, side));
            }
        };
        listings.RowClicked += (index, _) => CopyWhisper(listings.Listings[index]);

        priceLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        priceLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, header.MeasuredHeight));
        priceLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, S(32)));
        priceLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
        priceLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
        priceLayout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        priceLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, S(24)));
        priceLayout.Controls.Add(header, 0, 0);
        priceLayout.Controls.Add(toolbar, 0, 1);
        priceLayout.Controls.Add(comparisons, 0, 2);
        priceLayout.Controls.Add(modifierHost, 0, 3);
        priceLayout.Controls.Add(listHost, 0, 4);
        priceLayout.Controls.Add(Footer(status), 0, 5);
        EnableDrag(header);
        pricePage.Controls.Add(priceLayout);

        // Trades page: whispers with the macOS actions and prepared replies.
        var tradeHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(S(8), S(4), S(4), 0) };
        tradeHost.Controls.Add(trades);
        var refresh = new FlatButton(ButtonKind.Chip, "↻ Обновить") { TabStop = false };
        var hideout = new FlatButton(ButtonKind.Chip, "В убежище") { TabStop = false };
        refresh.Click += async (_, _) => await LoadTradesAsync();
        hideout.Click += async (_, _) => await SendAsync("/hideout", "В убежище");
        trades.CommandChosen += async (_, command, description) => await SendAsync(command, description);
        trades.ContentChanged += FitToTrades;
        // Done on the last open buy request puts the popup away until the next whisper.
        trades.AllDone += () =>
        {
            if (!autoPin) return;
            SetPin(false);
            Hide();
        };
        var tradeBar = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill, WrapContents = false, Padding = new Padding(S(10), S(3), S(8), 0), Margin = Padding.Empty,
        };
        tradeBar.Controls.AddRange([refresh, hideout]);
        var tradeLayout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, Margin = Padding.Empty };
        tradeLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        tradeLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, S(30)));
        tradeLayout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        tradeLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, S(24)));
        tradeLayout.Controls.Add(tradeBar, 0, 0);
        tradeLayout.Controls.Add(tradeHost, 0, 1);
        tradeLayout.Controls.Add(Footer(tradeStatus), 0, 2);
        tradePage.Controls.Add(tradeLayout);

        // "Update ready" bar under the tabs: players live in this panel, so fixes reach them the same day.
        var updateNow = new FlatButton(ButtonKind.Primary, "Обновить") { TabStop = false, Anchor = AnchorStyles.Right, Margin = new Padding(S(6), 0, 0, 0) };
        var later = new FlatButton(ButtonKind.Ghost, "Позже") { TabStop = false, Anchor = AnchorStyles.Right, Margin = new Padding(S(4), 0, 0, 0) };
        updateNow.Click += (_, _) => UpdateRequested?.Invoke();
        later.Click += (_, _) => { laterVersion = updateVersion; LayoutUpdateBar(); };
        updateText.Font = WindowTheme.Sans(8.5f, FontStyle.Bold);
        updateText.ForeColor = WindowTheme.AccentSoftText;
        var updateBar = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 3, RowCount = 1, BackColor = WindowTheme.AccentFill,
            Padding = new Padding(S(12), S(2), S(8), S(2)), Margin = Padding.Empty,
        };
        updateBar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        updateBar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        updateBar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        updateBar.Controls.Add(updateText, 0, 0);
        updateBar.Controls.Add(updateNow, 1, 0);
        updateBar.Controls.Add(later, 2, 0);

        var root = new BufferedTable { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, Margin = Padding.Empty };
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, S(StripHeight)));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        var body = new Panel { Dock = DockStyle.Fill, Margin = Padding.Empty };
        BuildCraftPage();
        body.Controls.AddRange([pricePage, tradePage, craftPage, Inventory]);
        root.Controls.Add(strip, 0, 0);
        root.Controls.Add(updateBar, 0, 1);
        root.Controls.Add(body, 0, 2);
        overlayRoot = root;
        Controls.Add(presetPicker);
        Controls.Add(statusPicker);
        Controls.Add(leaguePicker);
        Controls.Add(picker);
        Controls.Add(root);
        picker.BringToFront();
        presetPicker.BringToFront();
        statusPicker.BringToFront();
        leaguePicker.BringToFront();
        // Any click outside the dropdown closes it.
        foreach (var control in new Control[] { strip, tabs, gameRow, header, toolbar, comparisons, modifiers, listings,
                     trades, status, search, tradeSite, sellers, craftItem, craftReport, calculateCraft, tradeCraft, resetCraft })
            control.MouseDown += (_, _) => ClosePickers();
        ClientSize = new Size(S(OverlayPlacement.DefaultWidth), S(OverlayPlacement.DefaultHeight));
        SelectTab(priceTab);
        ClientSizeChanged += (_, _) => LayoutModifierRows();
        CurrencyIcons.Changed += ShowCurrency;
        WindowTheme.ThemeChanged += OnThemeChanged;
        ShowCurrency();
    }

    private void BuildCraftPage()
    {
        var layout = new BufferedTable { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, Margin = Padding.Empty };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, this.Px(52)));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, this.Px(24)));
        var bar = new BufferedTable
        {
            Dock = DockStyle.Fill, RowCount = 1, ColumnCount = 4,
            Padding = new Padding(this.Px(10), 0, this.Px(10), 0), Margin = Padding.Empty,
        };
        bar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        bar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        bar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        bar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        bar.Controls.Add(craftItem, 0, 0);
        bar.Controls.Add(resetCraft, 1, 0);
        bar.Controls.Add(tradeCraft, 2, 0);
        bar.Controls.Add(calculateCraft, 3, 0);
        craftReport.Margin = new Padding(this.Px(12), this.Px(4), this.Px(6), this.Px(6));
        layout.Controls.Add(bar, 0, 0);
        layout.Controls.Add(craftReport, 0, 1);
        layout.Controls.Add(Footer(craftStatus), 0, 2);
        craftPage.Controls.Add(layout);
        calculateCraft.Click += (_, _) =>
        {
            if (craftLoading || !craftAvailable || busy) return;
            if (HasKeyboardFocus && game != 0) SetForegroundWindow(game);
            if (craftSummary?.ConfirmOrb is not null) CraftConfirmRequested?.Invoke();
            else CraftRequested?.Invoke();
        };
        craftReport.CompareRequested += () => tradeCraft.PerformClick();
        tradeCraft.Click += (_, _) =>
        {
            if (craftLoading || !craftAvailable || busy || cooldownSeconds > 0) return;
            if (HasKeyboardFocus && game != 0) SetForegroundWindow(game);
            CraftTradeRequested?.Invoke();
        };
        resetCraft.Click += (_, _) =>
        {
            if (craftLoading || !craftAvailable || busy) return;
            if (HasKeyboardFocus && game != 0) SetForegroundWindow(game);
            CraftResetRequested?.Invoke();
        };
    }

    /// <summary>The owner clears this on a new capture, including items with identical display names.</summary>
    public void PresentCraft(CraftResult? summary, bool loading = false)
    {
        craftLoading = loading;
        craftSummary = loading ? null : summary;
        RefreshCraft();
    }

    private void RefreshCraft()
    {
        calculateCraft.Enabled = craftAvailable && !busy && !craftLoading;
        bool confirm = craftSummary?.ConfirmOrb is not null;
        calculateCraft.Text = craftLoading ? "Расчёт…" : confirm ? "Да, это она" : craftSummary is null ? "Рассчитать" : "Пересчитать";
        calculateCraft.AccessibleName = calculateCraft.Text;
        resetCraft.Text = confirm ? "Новая вещь" : "Сброс";
        resetCraft.Visible = confirm || craftSummary?.Completed > 0;
        resetCraft.Enabled = calculateCraft.Enabled;
        tradeCraft.Visible = !confirm;
        tradeCraft.Enabled = calculateCraft.Enabled && cooldownSeconds == 0;
        string? hint = shownGame != "poe2" ? "Чтобы построить план, выберите Path of Exile 2."
            : busy ? "Дождитесь окончания проверки цены."
            : !craftAvailable ? "Оцените предмет экипировки в игре и вернитесь к крафту."
            : null;
        craftReport.ShowPlan(craftAvailable ? craftSummary : null, craftLoading, hint, preferences().Options ?? new PriceOptions(), tradeCraft.Enabled);
        craftStatus.Text = craftLoading ? "Можно вернуться к цене. Расчёт продолжится в фоне."
            : confirm ? "Подтвердите только обычную сферу из плана."
            : craftSummary?.Steps is { Length: > 0 } ? (craftSummary.Local ? "Локально" : "Объявления") +
                $" · После сферы переоцените вещь ({preferences().Hotkeys.Items.First(b => b.Action == BindingAction.Pinned)})."
            : "Программа только оценивает улучшения и не меняет предмет в игре.";
    }

    private Control Footer(Label text)
    {
        var footer = new Panel { Dock = DockStyle.Fill, BackColor = WindowTheme.Sunken, Margin = Padding.Empty };
        footer.Paint += (_, e) =>
        {
            using var line = new Pen(WindowTheme.Hairline);
            e.Graphics.DrawLine(line, 0, 0, footer.Width, 0);
        };
        text.BackColor = WindowTheme.Sunken;
        footer.Controls.Add(text);
        // Both corners work even when the overlay is docked against a side of the screen.
        foreach (bool left in new[] { true, false })
        {
            var grip = new Panel
            {
                Dock = left ? DockStyle.Left : DockStyle.Right, Width = this.Px(22),
                Cursor = left ? Cursors.SizeNESW : Cursors.SizeNWSE,
                AccessibleName = "Изменить размер оверлея",
            };
            grip.Paint += (_, e) =>
            {
                using var pen = new Pen(WindowTheme.Muted, Math.Max(1, this.Px(1)));
                int edge = left ? this.Px(5) : grip.Width - this.Px(5);
                int y = grip.Height - this.Px(5);
                for (int length = 4; length <= 12; length += 4)
                    e.Graphics.DrawLine(pen, edge, y - this.Px(length), edge + this.Px(left ? length : -length), y);
            };
            EnableDrag(grip, left);
            footer.Controls.Add(grip);
            if (text == tradeStatus) tradeGrips.Add(grip);
        }
        return footer;
    }

    private readonly List<Panel> tradeGrips = [];

    /// <summary>The dropdown chip shows the chosen currency's icon and short name.</summary>
    private void ShowCurrency()
    {
        if (rewardIcons.Visible) rewardIcons.Invalidate();
        craftItem.Invalidate();
        var entry = CurrencyFilters.First(option => option.Id == selectedCurrency);
        currency.Icon = entry.Id is null ? null : CurrencyIcons.Get(entry.Id);
        currency.AccessibleName = $"Валюта цены · {entry.Label}";
        tip.SetToolTip(currency, entry.Label);
        currency.Text = $"{entry.Short}  ▾";
        currency.Selected = entry.Id is not null;
    }

    private void UpdateSearch() => search.Enabled = hasItem && !busy && cooldownSeconds == 0 && modifiers.HasValidMinimums;

    private void UpdateModifierTools()
    {
        properties.Visible = modifiers.HasProperties;
        properties.Selected = modifiers.PropertiesOpen;
        properties.Enabled = !busy && modifiers.HasValidMinimums;
        preset.Visible = modifiers.ItemCount > 0 && !modifiers.PropertiesOpen;
        preset.Enabled = !busy;
        selectedPreset = PresetPicker.Percentages.Cast<int?>().FirstOrDefault(percent => modifiers.MatchesPreset(percent!.Value));
        preset.Text = selectedPreset is 0 ? "Мин. по предмету  ▾" : selectedPreset is int percent ? $"Мин. −{percent}%  ▾" : "Мин. вручную  ▾";
        preset.Selected = selectedPreset is > 0;
        priceLayout.RowStyles[2].Height = modifiers.HasFilters ? this.Px(30) : 0;
        LayoutModifierRows();
    }

    private void LayoutModifierRows()
    {
        // Count actual pixels, including multi-line resistance breakdowns. Short items return
        // all unused space to the listings. A long property editor still leaves offers visible.
        int fixedHeight = this.Px(StripHeight) + UpdateBarHeight + (int)priceLayout.RowStyles[0].Height
            + this.Px(32) + (int)priceLayout.RowStyles[2].Height + this.Px(24);
        int room = Math.Max(0, ClientSize.Height - fixedHeight);
        int limit = room * (modifiers.PropertiesOpen ? 60 : 48) / 100;
        int height = modifiers.ItemCount == 0 ? 0 : Math.Min(modifiers.ContentHeight + this.Px(6), limit);
        if (priceLayout.RowStyles[3].Height != height) priceLayout.RowStyles[3].Height = height;
    }

    private void OnThemeChanged()
    {
        if (IsHandleCreated) WindowTheme.ApplyPopupFrame(Handle);
        WindowTheme.Repaint(this);
        WindowTheme.Repaint(launcher);
        freePin.Dispose();
        fixedPin.Dispose();
        freePin = PinIcon(false);
        fixedPin = PinIcon(true);
        pin.Icon = pinned ? fixedPin : freePin;
        if (rewards.TextLength > 0) ApplyRewardColors();
    }

    // RichTextBox stores its selected lines' colours separately from ForeColor.
    private void ApplyRewardColors()
    {
        int start = rewards.SelectionStart, selected = rewards.SelectionLength;
        rewards.SelectAll();
        rewards.SelectionColor = WindowTheme.Foreground;
        int length = 0;
        foreach (string line in rewards.Lines.TakeWhile(l => l.StartsWith("★ ")))
            length += line.Length + 1;
        if (length > 0)
        {
            rewards.Select(0, length - 1);
            rewards.SelectionColor = WindowTheme.Gold;
        }
        rewards.Select(start, selected);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        WindowTheme.ApplyPopupFrame(Handle);
    }

    private void EnableDrag(Control handle, bool? resizeFromLeft = null)
    {
        bool resizing = resizeFromLeft.HasValue;
        tip.SetToolTip(handle, resizing ? "Потяните за угол, чтобы изменить размер."
            : "Перетащите окно. Двойной щелчок вернёт исходный размер и положение.");
        if (!resizing) handle.Cursor = Cursors.SizeAll;
        Point anchor = default;
        Rectangle start = default;
        handle.MouseDown += (_, e) =>
        {
            if (e.Button != MouseButtons.Left) return;
            ClosePickers();
            if (e.Clicks == 2 && !tradePopup)
            {
                placement = null;
                PositionPanel(preferences().NearCursor);
                return;
            }
            anchor = Cursor.Position;
            drag = handle;
            start = Bounds;
            handle.Capture = true;
        };
        handle.MouseMove += (_, e) =>
        {
            if (drag != handle || !handle.Capture || e.Button != MouseButtons.Left) return;
            Point cursor = Cursor.Position;
            Point delta = cursor - (Size)anchor;
            Rectangle area = Screen.FromPoint(resizing ? start.Location : cursor).WorkingArea;
            if (resizeFromLeft is bool left)
                Bounds = OverlayPlacement.Resize(start, area, DeviceDpi, delta, left);
            else if (tradePopup)
                Location = new Point(Math.Clamp(start.X + delta.X, area.Left, Math.Max(area.Left, area.Right - Width)),
                    Math.Clamp(start.Y + delta.Y, area.Top, Math.Max(area.Top, area.Bottom - Height)));
            else
                Bounds = OverlayPlacement.Fit(new Rectangle(start.X + delta.X, start.Y + delta.Y, start.Width, start.Height), area, DeviceDpi);
        };
        void Finish()
        {
            if (drag != handle) return;
            drag = null;
            if (Bounds == start) return;
            if (tradePopup) launcher.SavePosition(Location);
            else RememberPlacement();
        }
        handle.MouseUp += (_, e) => { if (e.Button == MouseButtons.Left) Finish(); };
        handle.MouseCaptureChanged += (_, _) => { if (!handle.Capture) Finish(); };
    }

    private void RememberPlacement()
    {
        var display = Screen.FromRectangle(Bounds);
        placement = OverlayPlacement.Capture(display.DeviceName, display.WorkingArea, DeviceDpi, Bounds);
        placement.Save();
    }

    private void PositionPanel(bool nearCursor)
    {
        var screen = placement is null ? null : Screen.AllScreens.FirstOrDefault(d => d.DeviceName == placement.Display);
        Rectangle area = (screen ?? Screen.FromHandle(game)).WorkingArea;
        if (placement is not null)
        {
            Bounds = placement.Restore(area, DeviceDpi);
            return;
        }
        Bounds = OverlayPlacement.FirstOpen(area, DeviceDpi, Cursor.Position, nearCursor);
        RememberPlacement();
    }

    private bool temporarilyHidden;
    public void PinPrice()
    {
        temporarilyHidden = false;
        SetPin(true);
    }
    public void TogglePrice(nint target, bool nearCursor)
    {
        if (Visible) { temporarilyHidden = true; Hide(); }
        else OpenPanel(target, nearCursor, craftTab.Selected ? craftTab : priceTab);
    }
    public void HideForCapture()
    {
        temporarilyHidden = true;
        if (autoPin) SetPin(false);
        Hide();
    }

    public void RestoreAfterScroll()
    {
        temporarilyHidden = false;
        FollowGame();
    }

    public void Open(nint target, bool nearCursor) =>
        OpenPanel(target, nearCursor, craftTab.Selected && shownGame == "poe2" ? craftTab : priceTab);

    private void OpenPanel(nint target, bool nearCursor, FlatButton tab)
    {
        temporarilyHidden = false;
        game = target;
        LeavePopup(nearCursor);
        SelectTab(tab);
        if (!Visible) Show();
        Inventory.AvoidGrid();
        KeepPrice();
    }

    private void LeavePopup(bool? nearCursor = null)
    {
        if (autoPin) SetPin(false);
        if (!Visible || tradePopup) PositionPanel(nearCursor ?? preferences().NearCursor);
        tradePopup = false;
    }

    /// <summary>
    /// Opens the Trades tab for a new buy request and keeps it open: clicks in
    /// the game no longer close it, so it survives a boss fight. It sits in the
    /// top-right corner of the game's screen, or where the player last dragged it.
    /// </summary>
    public void OpenTrades(nint target)
    {
        if (target != 0) game = target;
        picker.Visible = false;
        presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
        temporarilyHidden = false;
        autoPin = !pin.Selected;
        pin.Icon = fixedPin;
        pin.AccessibleName = "Открепить оверлей";
        // Preserve the user's panel if it is already open. Only a separate, unsolicited
        // popup (or the Trades launcher) should cover as little of the game as possible.
        if (!Visible) tradePopup = true;
        SelectTab(tradeTab);
        if (!Visible && (GameHotkey.ForegroundGame() != 0 || HasKeyboardFocus)) Show();
        _ = LoadTradesAsync();
    }

    /// <summary>
    /// Keeps a pinned panel with the game: out of the way while another app is
    /// in front, and back as soon as the game is.
    /// </summary>
    public void FollowGame()
    {
        if (IsDisposed) return;
        nint target = GameHotkey.ForegroundGame();
        if (target != 0) game = target;
        Inventory.FollowGame(target);
        launcher.Follow(!Visible && !pinned ? target : 0);
        if (!pinned || temporarilyHidden) return;
        bool gameInFront = target != 0 || HasKeyboardFocus;
        if (gameInFront && !Visible)
        {
            if (tradePopup) FitToTrades();
            else PositionPanel(preferences().NearCursor);
            Show();
        }
        else if (!gameInFront && Visible) FocusLost();
    }

    /// <summary>Shows "CHApoe Overlay X is ready" with Update now, or hides it when there is no newer version.</summary>
    public void ShowUpdate(string? version, bool installing)
    {
        updateVersion = version;
        updateText.Text = version is null ? "" : installing ? $"Установка CHApoe Overlay {version}…" : $"Доступен CHApoe Overlay {version}";
        LayoutUpdateBar();
    }

    private void LayoutUpdateBar()
    {
        if (overlayRoot is null) return;
        overlayRoot.RowStyles[1].Height = UpdateBarHeight;
        LayoutModifierRows();
        FitToTrades();
    }

    /// <summary>Marks the game the app is pricing for; called whenever it changes, anywhere.</summary>
    public void ShowGame(string id)
    {
        foreach (var button in gameButtons) button.Selected = Equals(button.Tag, id);
        if (id != "poe2" && inventoryTab.Selected) SelectTab(priceTab);
        inventoryTab.Visible = id == "poe2";
        ratesVisible = id == "poe2";
        rates.Visible = ratesVisible;
        if (overlayRoot != null) overlayRoot.RowStyles[0].Height = this.Px(StripHeight);
        Inventory.SetGame(id == "poe2");
    }

    /// <summary>The leagues the dropdown offers, with the chosen one ticked.</summary>
    public void SetLeagues(League[] available, string? selected)
    {
        availableLeagues = available;
        if (selectedLeague != selected)
        {
            Inventory.ChangeLeague();
            selectedLeague = selected;
            trades.Trades = [];
            tradeTab.Badge = null;
            if (tradePage.Visible && selected is not null) _ = LoadTradesAsync();
        }
        leaguePicker.Options = available.Select(entry => (entry.DisplayName, entry.Id)).ToArray();
        if (available.Length == 0) leaguePicker.Visible = false;
        var current = available.FirstOrDefault(entry => entry.Id == selected);
        // A switch to the other game clears the list: never keep showing the old game's league.
        league.Text = current is not null ? $"{current.DisplayName}  ▾" : "Лига  ▾";
    }

    public void Present(PriceView view, string message)
    {
        busy = view.Busy;
        cooldownSeconds = view.CooldownSeconds;
        hasItem = view.HasItem;
        header.Show(view.Title, view.Meta, view.Typical, view.Total, view.Exchange, view.Estimate, view.IconName, view.MatchedIconUrl);
        craftAvailable = view.Game == "poe2" && view.Equipment && view.HasItem && !view.Exchange && view.Rewards is null;
        // A new capture briefly clears the view. Keep the active craft tab
        // through that phase, but return to Price for currencies and rewards.
        if (craftTab.Selected && !craftAvailable && !view.Busy && (view.HasItem || view.Rewards is not null || view.Game != "poe2"))
            SelectTab(priceTab);
        craftItem.Text = craftAvailable ? view.Title : "Крафт предмета";
        string? craftIcon = craftAvailable ? view.IconName : null;
        string? matchedUrl = craftAvailable ? view.MatchedIconUrl : null;
        if (craftItem.IconName != craftIcon || craftItem.MatchedIconUrl != matchedUrl)
        {
            craftItem.IconName = craftIcon;
            craftItem.MatchedIconUrl = matchedUrl;
            craftItem.Invalidate();
        }
        rewardIcons.Visible = rewards.Visible = view.Rewards is not null;
        listings.Visible = view.Rewards is null;
        string rewardText = view.Rewards is null ? "" : PriceArt.RewardText(view.Rewards);
        if (rewards.Text != rewardText)
        {
            rewards.Text = rewardText;
            rewardIcons.Invalidate();
            ApplyRewardColors();
            rewards.Select(0, 0);
            rewards.ScrollToCaret();
        }
        listings.Preview = view.Estimate;
        listings.Exchange = view.Exchange;
        listings.ExchangeUnit = view.ExchangeUnit;
        int headerHeight = header.MeasuredHeight;
        if (priceLayout.RowStyles[0].Height != headerHeight)
        {
            priceLayout.RowStyles[0].Height = headerHeight;
            LayoutModifierRows();
        }
        league.Enabled = !view.Busy;
        if (!ReferenceEquals(listings.Listings, view.Listings)) listings.Listings = view.Listings;
        string placeholder = view.LimitExplanation ?? (view.Busy ? "Поиск…" :
            view.AwaitingSearch && view.Estimate is { } preview ? preview.Hint : message);
        string? hint = view.Estimate?.Describe();
        if (hint != tip.GetToolTip(header)) tip.SetToolTip(header, hint);
        // Keep unsearched ticks until a new result replaces the modifiers.
        if (!ReferenceEquals(shownFilters, view.Filters))
        {
            shownFilters = view.Filters;
            priceLayout.SuspendLayout();
            modifiers.SuspendLayout();
            try
            {
                modifiers.SetItems(view.Filters);
                UpdateModifierTools();
            }
            finally
            {
                modifiers.ResumeLayout();
                priceLayout.ResumeLayout();
            }
        }
        status.Text = cooldownSeconds > 0 && view.HasItem && view.Filters.Count > 0
            ? "Во время паузы можно менять свойства и выбирать предметы." : message;
        status.ForeColor = cooldownSeconds > 0 ? WindowTheme.AccentSoftText : WindowTheme.Dim;
        tradeUrl = view.TradeUrl;
        tradeSite.Enabled = tradeUrl is not null && !view.Busy;
        search.Text = cooldownSeconds > 0 ? TradeCountdown.Format(cooldownSeconds) : view.Busy && view.HasItem ? "Поиск…" : view.Exchange ? "Обновить" : "Поиск";
        search.AccessibleName = cooldownSeconds > 0 ? "Лимит запросов" : "Поиск";
        tradeSite.Text = view.Exchange || view.Snapshot ? "Биржа ↗" : "Торговля ↗";
        tradeSite.AccessibleName = view.Exchange || view.Snapshot ? "Сайт биржи" : "Сайт торговли";
        UpdateSearch();
        modifiers.Enabled = !view.Busy;
        if (!busy && hasItem && view.Total == 0 && modifiers.HasProperties && !view.Exchange && view.TradeUrl is not null && cooldownSeconds == 0)
        {
            placeholder = "Предложений не найдено";
            status.Text = "Снизьте минимум или снимите флажок и нажмите «Поиск».";
        }
        if (listings.Placeholder != placeholder) listings.Placeholder = placeholder;
        properties.Enabled = !view.Busy && modifiers.HasValidMinimums;
        preset.Enabled = !view.Busy;
        if (view.Busy) presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
        bool bulk = view.Snapshot || view.Exchange || view.Estimate?.Basis == "exchange";
        currency.Visible = sellers.Visible = !bulk;
        bulkButton.Visible = bulk && view.Game == "poe2";
        bulkButton.Enabled = !view.Busy;
        currency.Enabled = sellers.Enabled = !view.Busy && cooldownSeconds == 0;
        if (selectedCurrency != view.Currency)
        {
            selectedCurrency = view.Currency;
            ShowCurrency();
        }
        selectedStatus = view.Status;
        foreach (var button in gameButtons)
        {
            if (button.Selected != Equals(button.Tag, view.Game)) button.Selected = Equals(button.Tag, view.Game);
            button.Enabled = !view.Busy;
        }
        if (shownGame != view.Game)
        {
            // A game switch empties the other game's trades and, if they are in view, reads the new game's.
            bool switched = shownGame is not null;
            shownGame = view.Game;
            if (switched)
            {
                trades.Trades = [];
                tradeTab.Badge = null;
                if (tradePage.Visible) _ = LoadTradesAsync();
            }
        }
        RefreshCraft();
        var sellerOption = DesktopPreferences.ListingStatuses.First(entry => entry.Id == selectedStatus);
        sellers.Text = $"{sellerOption.Short}  ▾";
        sellers.AccessibleName = $"Продавцы: {sellerOption.Label}";
    }

    private void CopyWhisper(Listing listing)
    {
        if (listing.Whisper is null) return;
        try
        {
            Clipboard.SetText(listing.Whisper);
            status.Text = $"Сообщение для {listing.AccountName} скопировано. В игре нажмите Enter, Ctrl+V.";
            status.ForeColor = WindowTheme.UpText;
        }
        catch (System.Runtime.InteropServices.ExternalException)
        {
            status.Text = "Буфер обмена занят. Повторите попытку.";
        }
    }

    protected override void WndProc(ref Message message)
    {
        // An inactive overlay may receive WM_MOUSEWHEEL at its top-level HWND.
        // List controls mark their own wheel events handled to avoid scrolling twice.
        if (message.Msg == 0x020A && listings.Visible && !bulkOpen)
        {
            var point = new Point(unchecked((int)message.LParam.ToInt64()));
            if (listings.RectangleToScreen(listings.ClientRectangle).Contains(point)
                || header.RectangleToScreen(header.ClientRectangle).Contains(point))
            {
                listings.ScrollWheel((short)(message.WParam.ToInt64() >> 16));
                message.Result = 0;
                return;
            }
        }
        if (message.Msg == 0x0021) // WM_MOUSEACTIVATE
        {
            message.Result = modifiers.InputAtCursor ? 1 : 3; // MA_ACTIVATE only for text inputs.
            return;
        }
        base.WndProc(ref message);
        // Refresh the working area after a display disconnect or taskbar change.
        if (Visible && (message.Msg == 0x007E || message.Msg == 0x001A && message.WParam == 0x002F))
            BeginInvoke(() =>
            {
                if (IsDisposed || !Visible || drag is not null) return;
                if (tradePopup) FitToTrades();
                else PositionPanel(preferences().NearCursor);
            });
    }

    private void FitToTrades()
    {
        if (!tradePopup || !tradeTab.Selected || drag is not null) return;
        int chrome = this.Px(StripHeight) + UpdateBarHeight + this.Px(30) + this.Px(24) + this.Px(8);
        int height = Math.Clamp(chrome + Math.Max(trades.ContentHeight, this.Px(40)), this.Px(160), this.Px(430) + UpdateBarHeight);
        var size = new Size(this.Px(430), height);
        Bounds = new Rectangle(launcher.PanelLocation(game, size), size);
    }

    private void ClosePickers()
    {
        picker.Visible = presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
    }

    private void SelectTab(FlatButton tab)
    {
        ClosePickers();
        if (HasKeyboardFocus && game != 0) SetForegroundWindow(game);
        if (tab != priceTab) { scrollPause.Stop(); priceTimer.Stop(); }
        if (priceTab.Selected != (tab == priceTab)) priceTab.Selected = tab == priceTab;
        if (tradeTab.Selected != (tab == tradeTab)) tradeTab.Selected = tab == tradeTab;
        if (craftTab.Selected != (tab == craftTab)) craftTab.Selected = tab == craftTab;
        foreach (var grip in tradeGrips) grip.Visible = !tradePopup;
        inventoryTab.Selected = tab == inventoryTab;
        Inventory.Visible = inventoryTab.Selected;
        pricePage.Visible = priceTab.Selected;
        tradePage.Visible = tradeTab.Selected;
        craftPage.Visible = craftTab.Selected;
        if (priceTab.Selected && hasItem && !priceTimer.Enabled) KeepPrice();
        FitToTrades();
    }

    private async Task SendAsync(string command, string description)
    {
        if (sending) return;
        sending = true;
        try
        {
            await GameHotkey.SendReplyAsync(game, command);
            if (!IsDisposed) SetTradeStatus($"Отправлено: {description}.", WindowTheme.UpText);
        }
        catch (InvalidOperationException error)
        {
            if (!IsDisposed) SetTradeStatus(error.Message, WindowTheme.Down);
        }
        finally { sending = false; }
    }

    private void SetTradeStatus(string text, Color color)
    {
        tradeStatus.Text = text;
        tradeStatus.ForeColor = color;
    }

    private async Task LoadTradesAsync()
    {
        if (loadingTrades)
        {
            // A second whisper can arrive while the worker parses the previous snapshot.
            reloadTrades = true;
            return;
        }
        reloadTrades = false;
        loadingTrades = true;
        SetTradeStatus("Читаю сообщения о сделках…", WindowTheme.Dim);
        var settings = preferences();
        string requested = preferences().GameId;
        string? leagueId = selectedLeague;
        bool Changed() => requested != preferences().GameId || leagueId != selectedLeague;
        try
        {
            // The chosen game's trades only; the log of the other game is refused.
            var result = await TradeLog.ReadAsync(tradeWorker, GameHotkey.ClientLog(game), settings.Thanks, settings.Replies,
                requested, leagueId);
            if (IsDisposed || Changed()) return;
            trades.Trades = result;
            int requestCount = trades.Trades.Count;
            tradeTab.Badge = requestCount > 0 ? (requestCount > 9 ? "9+" : requestCount.ToString()) : null;
            SetTradeStatus(requestCount == 0 ? "Открытых запросов нет." : "Закройте чат игры. Каждое нажатие отправляет одну команду.",
                WindowTheme.Dim);
        }
        catch (Exception error)
        {
            if (!IsDisposed && !Changed()) SetTradeStatus(error.Message, WindowTheme.Down);
        }
        finally
        {
            loadingTrades = false;
            if ((reloadTrades || Changed()) && !IsDisposed && tradePage.Visible) _ = LoadTradesAsync();
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            freePin.Dispose();
            fixedPin.Dispose();
            priceTimer.Dispose();
            scrollPause.Dispose();
            tip.Dispose();
            StopWatchingInput();
            CurrencyIcons.Changed -= ShowCurrency;
            WindowTheme.ThemeChanged -= OnThemeChanged;
            launcher.Dispose();
            tradeWorker.Dispose();
        }
        base.Dispose(disposing);
    }
}

/// <summary>A compact entry to Trades before the first whisper, without activating CHApoe Overlay.</summary>
internal sealed class TradeLauncher : Form
{
    public event Action<nint>? OpenRequested;
    private readonly FlatButton button;
    private static readonly string PositionFile = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Vaaluation", "trades-launcher.json");
    private Point? saved, pressed;
    private Point origin, start;
    private bool dragging;
    private Rectangle area;

    public TradeLauncher()
    {
        Text = "CHApoe Overlay — сделки";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = WindowTheme.Overlay;
        button = new FlatButton(ButtonKind.Launcher)
        {
            Dock = DockStyle.Fill, AutoSize = false, TabStop = false,
            AccessibleName = "Открыть сделки", IconOnRight = true,
        };
        try { saved = System.Text.Json.JsonSerializer.Deserialize<Point>(File.ReadAllText(PositionFile)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.Text.Json.JsonException) { }
        button.MouseEnter += (_, _) => { if (pressed is null) SetExpanded(true); };
        button.MouseLeave += (_, _) => { if (pressed is null) SetExpanded(false); };
        button.MouseDown += (_, e) =>
        {
            if (e.Button != MouseButtons.Left) return;
            pressed = Cursor.Position;
            start = origin;
            dragging = false;
        };
        button.MouseMove += (_, e) =>
        {
            if (pressed is not { } pointer || e.Button != MouseButtons.Left) return;
            Point cursor = Cursor.Position;
            int dx = cursor.X - pointer.X, dy = cursor.Y - pointer.Y;
            if (!dragging && Math.Max(Math.Abs(dx), Math.Abs(dy)) < this.Px(4)) return;
            dragging = true;
            Place(new Point(start.X + dx, start.Y + dy), Screen.FromPoint(cursor).WorkingArea);
        };
        button.MouseUp += (_, e) =>
        {
            if (pressed is null || e.Button != MouseButtons.Left) return;
            pressed = null;
            if (dragging) SavePosition(origin);
            dragging = false;
            SetExpanded(Bounds.Contains(Cursor.Position));
        };
        button.Click += (_, _) =>
        {
            if (dragging) return;
            nint target = GameHotkey.ForegroundGame();
            if (target != 0) OpenRequested?.Invoke(target);
        };
        Controls.Add(button);
    }

    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ExStyle |= 0x08000000 | 0x00000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
            return parameters;
        }
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == 0x0021) // WM_MOUSEACTIVATE
        {
            message.Result = 3; // MA_NOACTIVATE
            return;
        }
        base.WndProc(ref message);
    }

    private void Place(Point point, Rectangle workingArea)
    {
        area = workingArea;
        int size = this.Px(30);
        origin = new Point(Math.Clamp(point.X, area.Left, area.Right - size),
            Math.Clamp(point.Y, area.Top, area.Bottom - size));
        SetExpanded(false);
    }

    private void SetExpanded(bool expanded)
    {
        int size = this.Px(30), width = expanded ? this.Px(94) : size;
        button.IconOnRight = origin.X - (width - size) >= area.Left;
        int x = button.IconOnRight ? origin.X - (width - size) : origin.X;
        Bounds = new Rectangle(x, origin.Y, width, size);
        button.Text = expanded ? "Сделки" : "";
    }

    public void SavePosition(Point point)
    {
        saved = point;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(PositionFile)!);
            File.WriteAllText(PositionFile, System.Text.Json.JsonSerializer.Serialize(point));
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    private (Point Logo, Rectangle Area) ResolveAnchor(nint target)
    {
        if (saved is { } point && Screen.FromPoint(point).Bounds.Contains(point))
            return (point, Screen.FromPoint(point).WorkingArea);
        var display = Screen.FromHandle(target).WorkingArea;
        return (new Point(display.Right - this.Px(42), display.Top + this.Px(12)), display);
    }

    public Point PanelLocation(nint target, Size size)
    {
        var (logo, display) = ResolveAnchor(target);
        int x = logo.X + size.Width <= display.Right ? logo.X : logo.X + this.Px(30) - size.Width;
        return new Point(Math.Clamp(x, display.Left, Math.Max(display.Left, display.Right - size.Width)),
            Math.Clamp(logo.Y, display.Top, Math.Max(display.Top, display.Bottom - size.Height)));
    }

    public void Follow(nint target)
    {
        if (target == 0)
        {
            if (Visible) Hide();
            return;
        }
        if (Visible && (pressed is not null || Screen.FromPoint(origin).WorkingArea == area)) return;
        pressed = null;
        dragging = false;
        var (logo, display) = ResolveAnchor(target);
        Place(logo, display);
        if (!Visible) Show();
    }
}
