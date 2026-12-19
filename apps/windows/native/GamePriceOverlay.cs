using System.Diagnostics;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

/// <summary>What the compact overlay shows for the current price check.</summary>
internal sealed record PriceView(
    string Title, string Meta, IReadOnlyList<Listing> Listings, IReadOnlyList<Modifier> Filters,
    TypicalPrice? Typical, int Total, string? Currency, bool Busy, bool HasItem, Uri? TradeUrl, int CooldownSeconds = 0, bool Exchange = false,
    string ExchangeUnit = "chaos", string Status = "securable", string Game = "poe1", string? Rewards = null);

/// <summary>
/// The compact in-game panel. It opens without focus; clicking a minimum input
/// temporarily activates it for typing. Other clicks keep the game focused.
/// </summary>
internal sealed class GamePriceOverlay : Form
{
    public static readonly (string Label, string? Id, string Short)[] CurrencyFilters =
    [
        ("All currencies", null, "All"), ("Orb of Alchemy", "alch", "Alch"), ("Chaos Orb", "chaos", "Chaos"),
        ("Exalted Orb", "exalted", "Exalted"), ("Divine Orb", "divine", "Divine"),
    ];

    private const int StripHeight = 66;
    private const int MaxModifierRows = 4;
    public bool HasKeyboardFocus => IsHandleCreated && GetForegroundWindow() == Handle;

    private readonly Func<DesktopPreferences> preferences;
    private readonly Action<League> selectLeague;
    private readonly Worker tradeWorker = new();
    private readonly FlatButton priceTab = new(ButtonKind.Tab, "Price") { TabStop = false };
    private readonly FlatButton tradeTab = new(ButtonKind.Tab, "Trades") { TabStop = false };
    private readonly FlatButton[] gameButtons =
    [
        new(ButtonKind.Chip, "PoE 1") { TabStop = false, Tag = "poe1", AccessibleName = "Path of Exile 1" },
        new(ButtonKind.Chip, "PoE 2") { TabStop = false, Tag = "poe2", AccessibleName = "Path of Exile 2" },
    ];
    /// <summary>The league, as a dropdown: pick another without opening Settings.</summary>
    private readonly FlatButton league = new(ButtonKind.Chip, "League  ▾")
    {
        TabStop = false, AccessibleName = "Trade league", Anchor = AnchorStyles.None, Margin = Padding.Empty,
    };

    private readonly PriceHeader header = new(compact: true) { Dock = DockStyle.Fill, BackColor = WindowTheme.Overlay };
    private readonly ModifierView modifiers = new(compact: true) { Dock = DockStyle.Fill, BackColor = WindowTheme.Overlay };
    private readonly RichTextBox rewards = new() {
        Visible = false, ReadOnly = true, Multiline = true, ScrollBars = RichTextBoxScrollBars.Vertical, DetectUrls = false,
        Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = WindowTheme.Overlay,
        ForeColor = WindowTheme.Foreground, Font = WindowTheme.Sans(9.5f), TabStop = false
    };
    private readonly ListingView listings = new(compact: true)
    {
        Dock = DockStyle.Fill, BackColor = WindowTheme.Overlay, ShowLevel = false,
        Placeholder = "Hover an item in Path of Exile and press the shortcut.",
    };
    private readonly FlatButton currency = new(ButtonKind.Chip, "All  ▾") { TabStop = false, AccessibleName = "Listing currency" };
    private readonly CurrencyPicker picker = new();
    private readonly FlatButton properties = new(ButtonKind.Chip, "⚙ Item filters") { TabStop = false, AccessibleName = "Edit item filters", Anchor = AnchorStyles.Left };
    private readonly FlatButton preset = new(ButtonKind.Chip, "Exact  ▾") { TabStop = false };
    private readonly PresetPicker presetPicker = new();
    private readonly OptionPicker statusPicker = new("Sellers")
    {
        Options = DesktopPreferences.ListingStatuses.Select(option => (option.Label, option.Id)).ToArray(),
    };
    private readonly OptionPicker leaguePicker = new("Trade league", 190);
    private string? selectedLeague;
    private League[] availableLeagues = [];
    private readonly FlatButton sellers = new(ButtonKind.Chip, "Instant  ▾") { TabStop = false, AccessibleName = "Sellers" };
    private string selectedStatus = "securable";
    private readonly FlatButton combinedResistance = new(ButtonKind.Chip, "Combine resistances") { TabStop = false, Visible = false };
    private int? selectedPreset;
    private readonly FlatButton search = new(ButtonKind.Accent, "Search") { TabStop = false, Enabled = false };
    private readonly FlatButton tradeSite = new(ButtonKind.Chip, "Trade site ↗") { TabStop = false, Enabled = false };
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
        Placeholder = "Sent and received trade requests from the last 30 minutes appear here.",
    };
    private readonly Label tradeStatus = new()
    {
        Dock = DockStyle.Fill, AutoEllipsis = true, Font = WindowTheme.Sans(8f),
        ForeColor = WindowTheme.Dim, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false,
    };
    private readonly Panel pricePage = new() { Dock = DockStyle.Fill };
    private readonly Panel tradePage = new() { Dock = DockStyle.Fill };
    private readonly TableLayoutPanel priceLayout = new() { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 6, Margin = Padding.Empty };
    private IReadOnlyList<Modifier>? shownFilters;
    private string? selectedCurrency;
    private nint game;
    /// <summary>The game the panel shows ("poe1" or "poe2"); its Trades tab lists that game's trades only.</summary>
    private string? shownGame;
    private Uri? tradeUrl;
    private bool loadingTrades, reloadTrades, sending, busy, hasItem;
    private int cooldownSeconds;
    private Point? drag;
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
    private static readonly Bitmap FreePin = PinIcon(false), FixedPin = PinIcon(true);
    private readonly FlatButton pin = new(ButtonKind.Icon, "") {
        Icon = FreePin,
        TabStop = false, AccessibleName = "Pin overlay", Anchor = AnchorStyles.Right, Margin = Padding.Empty
    };
    public bool CombiningPages => pin.Selected;
    public bool WatchingRewards => Visible && CombiningPages && rewards.Visible && !tradeTab.Selected;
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
        autoPin = false;
        if (!value) { scrollPause.Stop(); ComparisonRevision++; }
        pin.Selected = value;
        pin.Icon = value ? FixedPin : FreePin;
        pin.AccessibleName = value ? "Unpin overlay" : "Pin overlay";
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
        if (!Visible) return;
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

    /// <summary>Raised by the in-game "Update now" button.</summary>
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
    /// the game both closes this panel and still reaches the game.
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
            if (!inside && !pinned) BeginInvoke(() => { if (Visible && !pinned) Hide(); });
        }
        return CallNextHookEx(0, code, message, data);
    }

    private nint ObserveEscape(int code, nint message, nint data)
    {
        if (code >= 0 && message == 0x0100 && Marshal.ReadInt32(data) == (int)Keys.Escape && IsHandleCreated && !pinned && !(HasKeyboardFocus && modifiers.Editing))
            BeginInvoke(() => { if (Visible && !pinned) Hide(); });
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
        launcher.OpenRequested += OpenTrades;
        Text = "ExileWorth Price Overlay";
        AccessibleName = Text;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = WindowTheme.Overlay;
        ForeColor = WindowTheme.Foreground;
        Font = WindowTheme.Sans(9f);
        int S(int value) => value * DeviceDpi / 96;

        // The league gets a separate row so long names cannot squeeze either
        // game selector behind the Trades tab. Empty chrome drags the panel.
        var strip = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 7, RowCount = 2, BackColor = WindowTheme.Raised,
            Padding = new Padding(S(10), S(5), S(6), S(5)), Margin = Padding.Empty,
        };
        strip.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        strip.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        strip.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        var mark = new BrandMark(S(18)) { Anchor = AnchorStyles.Left, Margin = new Padding(0, 0, S(8), 0) };
        var close = new FlatButton(ButtonKind.Icon, "✕") { TabStop = false, AccessibleName = "Hide overlay", Anchor = AnchorStyles.Right, Margin = Padding.Empty };
        priceTab.Anchor = tradeTab.Anchor = AnchorStyles.Left;
        strip.Controls.Add(mark, 0, 0);
        strip.Controls.Add(priceTab, 1, 0);
        strip.Controls.Add(tradeTab, 2, 0);
        // PoE 1 / PoE 2 switch, always in view.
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
            strip.Controls.Add(button, 4 + i, 0);
        }
        strip.Controls.Add(close, 6, 0);
        strip.Controls.Add(league, 0, 1);
        strip.SetColumnSpan(league, strip.ColumnCount - 2);
        strip.Controls.Add(pin, 5, 1);
        strip.SetColumnSpan(pin, 2);
        scrollPause.Tick += OnScrollPause;
        pin.Click += (_, _) =>
        {
            SetPin(!pinned);
            if (rewards.Visible && !busy)
                status.Text = CombiningPages ? "Scroll the game list and pause · Close to reset" : "Scan again to start a new comparison";
        };
        strip.Paint += (_, e) =>
        {
            using var line = new Pen(WindowTheme.Hairline);
            e.Graphics.DrawLine(line, 0, strip.Height - 1, strip.Width, strip.Height - 1);
        };
        foreach (var handle in new Control[] { strip, mark }) EnableDrag(handle);
        league.Click += (_, _) =>
        {
            if (game != 0) SetForegroundWindow(game);
            if (availableLeagues.Length == 0) return;
            picker.Visible = presetPicker.Visible = statusPicker.Visible = false;
            var corner = PointToClient(league.Parent!.PointToScreen(new Point(league.Right, league.Bottom + S(2))));
            leaguePicker.Toggle(new Point(Math.Max(S(4), corner.X - S(190)), corner.Y), selectedLeague ?? "");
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
        priceTab.Click += (_, _) => Open(game, preferences().NearCursor);
        tradeTab.Click += async (_, _) =>
        {
            ShowTrades(true);
            await LoadTradesAsync();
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
        var toolbar = ToolRow(currency, sellers, search, tradeSite);
        var comparisons = ToolRow(properties, combinedResistance, preset);
        var tip = new ToolTip { InitialDelay = 250, ShowAlways = true };
        tip.SetToolTip(properties, "Edit item level, quality, sockets and item conditions. Untick to remove a filter, then Search.");
        properties.Click += (_, _) =>
        {
            picker.Visible = presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
            modifiers.ToggleProperties();
            UpdateModifierTools();
            if (HasKeyboardFocus && game != 0) SetForegroundWindow(game);
        };
        tip.SetToolTip(currency, "Only show listings priced in one currency");
        tip.SetToolTip(pin, "Toggle pin · keep the overlay open and combine Runeshape scans");
        tip.SetToolTip(search, "Search again with the ticked modifiers");
        foreach (var button in gameButtons)
            tip.SetToolTip(button, $"Price check {DesktopPreferences.GameName((string)button.Tag!)} items");
        tip.SetToolTip(sellers, "Count Instant Buyout listings, In Person (whisper) listings, or both.\nIn Person prices can be bait from sellers who never answer.");
        sellers.Click += (_, _) =>
        {
            picker.Visible = presetPicker.Visible = false;
            var below = PointToClient(sellers.Parent!.PointToScreen(new Point(sellers.Left, sellers.Bottom + S(4))));
            below.X = Math.Clamp(below.X, 0, Math.Max(0, ClientSize.Width - S(212)));
            statusPicker.Toggle(below, selectedStatus);
        };
        statusPicker.Chosen += id => selectStatus(id, modifiers.Selected, modifiers.Minimums);
        tip.SetToolTip(tradeSite, "Open this search on pathofexile.com");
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
            status.Text = "Filters changed · Search to update prices.";
        };
        tradeSite.Click += (_, _) =>
        {
            if (tradeUrl is not null) Process.Start(new ProcessStartInfo(tradeUrl.AbsoluteUri) { UseShellExecute = true });
        };

        var modifierHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(S(10), S(4), S(6), 0), Margin = Padding.Empty };
        modifierHost.Controls.Add(modifiers);
        tip.SetToolTip(preset, "Lower checked search minimums from the original item values");
        preset.Click += (_, _) =>
        {
            picker.Visible = statusPicker.Visible = false;
            var below = PointToClient(preset.Parent!.PointToScreen(new Point(preset.Left, preset.Bottom + S(4))));
            below.X = Math.Clamp(below.X, 0, Math.Max(0, ClientSize.Width - S(112)));
            presetPicker.Toggle(below, selectedPreset);
        };
        presetPicker.Chosen += percent => modifiers.ApplyPreset(percent);
        combinedResistance.Click += (_, _) => modifiers.ToggleCombinedResistance();
        tip.SetToolTip(combinedResistance, "Match any mix of fire, cold and lightning resistance. Chaos is excluded. Tick the total to apply it.");

        var listHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(S(8), S(4), S(4), 0), Margin = Padding.Empty };
        listHost.Controls.Add(listings);
        listHost.Controls.Add(rewards);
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
        var refresh = new FlatButton(ButtonKind.Chip, "↻ Refresh") { TabStop = false };
        var hideout = new FlatButton(ButtonKind.Chip, "Go to hideout") { TabStop = false };
        refresh.Click += async (_, _) => await LoadTradesAsync();
        hideout.Click += async (_, _) => await SendAsync("/hideout", "Go to hideout");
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
        var updateNow = new FlatButton(ButtonKind.Primary, "Update now") { TabStop = false, Anchor = AnchorStyles.Right, Margin = new Padding(S(6), 0, 0, 0) };
        var later = new FlatButton(ButtonKind.Ghost, "Later") { TabStop = false, Anchor = AnchorStyles.Right, Margin = new Padding(S(4), 0, 0, 0) };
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

        var root = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, Margin = Padding.Empty };
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, S(StripHeight)));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        var body = new Panel { Dock = DockStyle.Fill, Margin = Padding.Empty };
        body.Controls.AddRange([pricePage, tradePage]);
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
        foreach (var control in new Control[] { strip, header, toolbar, comparisons, modifiers, listings, trades, status, search, tradeSite, combinedResistance, sellers })
            control.MouseDown += (_, _) => { picker.Visible = false; presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false; };
        ClientSize = FullSize;
        ShowTrades(false);
        CurrencyIcons.Changed += ShowCurrency;
        WindowTheme.ThemeChanged += OnThemeChanged;
        ShowCurrency();
    }

    private Control Footer(Label text)
    {
        var footer = new Panel { Dock = DockStyle.Fill, BackColor = WindowTheme.Sunken, Padding = new Padding(this.Px(12), 0, this.Px(10), 0), Margin = Padding.Empty };
        footer.Paint += (_, e) =>
        {
            using var line = new Pen(WindowTheme.Hairline);
            e.Graphics.DrawLine(line, 0, 0, footer.Width, 0);
        };
        text.BackColor = WindowTheme.Sunken;
        footer.Controls.Add(text);
        return footer;
    }

    /// <summary>The dropdown chip shows the chosen currency's icon and short name.</summary>
    private void ShowCurrency()
    {
        var entry = CurrencyFilters.First(option => option.Id == selectedCurrency);
        currency.Icon = entry.Id is null ? null : CurrencyIcons.Get(entry.Id);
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
        combinedResistance.Enabled = !busy;
        combinedResistance.Visible = modifiers.HasCombinedResistance;
        combinedResistance.Selected = modifiers.CombinedResistance;
        selectedPreset = PresetPicker.Percentages.Cast<int?>().FirstOrDefault(percent => modifiers.MatchesPreset(percent!.Value));
        preset.Text = selectedPreset is 0 ? "Min: Exact  ▾" : selectedPreset is int percent ? $"Min: −{percent}%  ▾" : "Min: Custom  ▾";
        preset.Selected = selectedPreset is > 0;
        int rows = Math.Min(modifiers.ItemCount, MaxModifierRows);
        priceLayout.RowStyles[2].Height = modifiers.HasFilters ? this.Px(30) : 0;
        priceLayout.RowStyles[3].Height = rows == 0 ? 0 : rows * this.Px(24) + this.Px(6);
    }

    private void OnThemeChanged()
    {
        if (IsHandleCreated) WindowTheme.ApplyPopupFrame(Handle);
        WindowTheme.Repaint(this);
        WindowTheme.Repaint(launcher);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        WindowTheme.ApplyPopupFrame(Handle);
    }

    private void EnableDrag(Control handle)
    {
        handle.MouseDown += (_, e) => { if (e.Button == MouseButtons.Left) drag = Cursor.Position - (Size)Location; };
        handle.MouseMove += (_, _) => { if (drag is { } start) Location = Cursor.Position - (Size)start; };
        handle.MouseUp += (_, _) =>
        {
            drag = null;
            if (tradePage.Visible) launcher.SavePosition(Location);
        };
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
        else Open(target, nearCursor);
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

    public void Open(nint target, bool nearCursor)
    {
        temporarilyHidden = false;
        game = target;
        bool leavingTrades = tradeTab.Selected;
        if (autoPin) SetPin(false);
        ShowTrades(false);
        picker.Visible = false;
        presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
        if (Visible && !leavingTrades) return;
        Point cursor = Cursor.Position;
        Rectangle area = Screen.FromHandle(target).WorkingArea;
        int right = cursor.X + 22;
        int x = !nearCursor ? area.Right - Width - 12
            : right + Width <= area.Right ? right : cursor.X - Width - 16;
        int y = nearCursor ? cursor.Y + 16 : area.Top + 12;
        Location = new Point(
            Math.Clamp(x, area.Left, Math.Max(area.Left, area.Right - Width)),
            Math.Clamp(y, area.Top, Math.Max(area.Top, area.Bottom - Height)));
        Show();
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
        pin.Icon = FixedPin;
        pin.AccessibleName = "Unpin overlay";
        ShowTrades(true);
        Location = launcher.PanelLocation(game, Size);
        if (GameHotkey.ForegroundGame() != 0 || HasKeyboardFocus) Show();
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
        launcher.Follow(!Visible && !pinned ? target : 0);
        if (!pinned || temporarilyHidden) return;
        bool gameInFront = target != 0 || HasKeyboardFocus;
        if (gameInFront && !Visible) Show();
        else if (!gameInFront && Visible) FocusLost();
    }

    /// <summary>Shows "ExileWorth X is ready" with Update now, or hides it when there is no newer version.</summary>
    public void ShowUpdate(string? version, bool installing)
    {
        updateVersion = version;
        updateText.Text = version is null ? "" : installing ? $"Updating to ExileWorth {version}…" : $"ExileWorth {version} is ready, with fixes";
        LayoutUpdateBar();
    }

    private void LayoutUpdateBar()
    {
        if (overlayRoot is null) return;
        overlayRoot.RowStyles[1].Height = UpdateBarHeight;
        FitToTrades();
    }

    /// <summary>Marks the game the app is pricing for; called whenever it changes, anywhere.</summary>
    public void ShowGame(string id)
    {
        foreach (var button in gameButtons) button.Selected = Equals(button.Tag, id);
    }

    /// <summary>The leagues the dropdown offers, with the chosen one ticked.</summary>
    public void SetLeagues(League[] available, string? selected)
    {
        availableLeagues = available;
        if (selectedLeague != selected)
        {
            selectedLeague = selected;
            trades.Trades = [];
            tradeTab.Badge = null;
            if (tradePage.Visible && selected is not null) _ = LoadTradesAsync();
        }
        leaguePicker.Options = available.Select(entry => (entry.Text, entry.Id)).ToArray();
        if (available.Length == 0) leaguePicker.Visible = false;
        var current = available.FirstOrDefault(entry => entry.Id == selected);
        // A switch to the other game clears the list: never keep showing the old game's league.
        league.Text = current is not null ? $"{current.Text}  ▾" : "League  ▾";
    }

    public void Present(PriceView view, string message, string? leagueName)
    {
        busy = view.Busy;
        cooldownSeconds = view.CooldownSeconds;
        hasItem = view.HasItem;
        header.Show(view.Title, view.Meta, view.Typical, view.Total, view.Exchange);
        rewards.Visible = view.Rewards is not null;
        listings.Visible = view.Rewards is null;
        if (rewards.Text != (view.Rewards ?? ""))
        {
            rewards.Text = view.Rewards ?? "";
            rewards.SelectAll();
            rewards.SelectionColor = WindowTheme.Foreground;
            int length = 0;
            foreach (string line in rewards.Lines.TakeWhile(l => l.StartsWith("★ ")))
                length += line.Length + 1;
            if (length > 0)
            {
                rewards.Select(0, length - 1);
                rewards.SelectionColor = Color.FromArgb(255, 210, 104);
            }
            rewards.Select(0, 0);
            rewards.ScrollToCaret();
        }
        listings.Exchange = view.Exchange;
        listings.ExchangeUnit = view.ExchangeUnit;
        if (priceLayout.RowStyles[0].Height != header.MeasuredHeight) priceLayout.RowStyles[0].Height = header.MeasuredHeight;
        league.Text = string.IsNullOrEmpty(leagueName) ? "League  ▾" : $"{leagueName}  ▾";
        league.Enabled = !view.Busy;
        if (!ReferenceEquals(listings.Listings, view.Listings)) listings.Listings = view.Listings;
        listings.Placeholder = view.Busy ? "Searching…" : message;
        // Keep unsearched ticks until a new result replaces the modifiers.
        if (!ReferenceEquals(shownFilters, view.Filters))
        {
            shownFilters = view.Filters;
            modifiers.SetItems(view.Filters);
            UpdateModifierTools();
        }
        status.Text = message;
        status.ForeColor = WindowTheme.Dim;
        tradeUrl = view.TradeUrl;
        tradeSite.Enabled = tradeUrl is not null && !view.Busy;
        search.Text = cooldownSeconds > 0 ? $"Wait {cooldownSeconds}s" : view.Busy && view.HasItem ? "Searching…" : view.Exchange ? "Refresh" : "Search";
        search.AccessibleName = cooldownSeconds > 0 ? "Trade API cooldown" : "Search";
        tradeSite.Text = view.Exchange ? "Exchange site ↗" : "Trade site ↗";
        tradeSite.AccessibleName = view.Exchange ? "Exchange site" : "Trade site";
        UpdateSearch();
        modifiers.Enabled = !view.Busy && cooldownSeconds == 0;
        if (!busy && hasItem && view.Total == 0 && modifiers.HasProperties && !view.Exchange && view.TradeUrl is not null && cooldownSeconds == 0)
        {
            listings.Placeholder = "No matching listings";
            status.Text = "Lower a minimum or untick a filter, then click Search.";
        }
        properties.Enabled = !view.Busy && cooldownSeconds == 0 && modifiers.HasValidMinimums;
        preset.Enabled = combinedResistance.Enabled = !view.Busy && cooldownSeconds == 0;
        if (view.Busy) presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
        currency.Visible = sellers.Visible = !view.Exchange;
        currency.Enabled = sellers.Enabled = !view.Busy && cooldownSeconds == 0;
        selectedCurrency = view.Currency;
        ShowCurrency();
        selectedStatus = view.Status;
        foreach (var button in gameButtons)
        {
            button.Selected = Equals(button.Tag, view.Game);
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
        var sellerOption = DesktopPreferences.ListingStatuses.First(entry => entry.Id == selectedStatus);
        sellers.Text = $"{sellerOption.Short}  ▾";
        sellers.AccessibleName = $"Sellers: {sellerOption.Label}";
    }

    private void CopyWhisper(Listing listing)
    {
        if (listing.Whisper is null) return;
        try
        {
            Clipboard.SetText(listing.Whisper);
            status.Text = $"Whisper to {listing.AccountName} copied. In game: Enter, Ctrl+V.";
            status.ForeColor = WindowTheme.UpText;
        }
        catch (System.Runtime.InteropServices.ExternalException)
        {
            status.Text = "The clipboard is busy. Try again.";
        }
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == 0x0021) // WM_MOUSEACTIVATE
        {
            message.Result = modifiers.InputAtCursor ? 1 : 3; // MA_ACTIVATE only for text inputs.
            return;
        }
        base.WndProc(ref message);
    }

    /// <summary>The Price tab's size; the Trades tab is only as tall as its whispers.</summary>
    private Size FullSize => new(this.Px(430), this.Px(430));
    /// <summary>The Price tab's size, with room for the update bar when it shows.</summary>
    private Size PriceSize => new(FullSize.Width, FullSize.Height + UpdateBarHeight);

    /// <summary>
    /// Sizes the Trades tab to its rows, so one buy request is a short strip of buttons instead of half
    /// the game screen. The top edge stays put, so a pinned panel shrinks and grows from the bottom.
    /// </summary>
    private void FitToTrades()
    {
        if (!tradePage.Visible)
        {
            if (overlayRoot is not null && ClientSize != PriceSize) ClientSize = PriceSize;
            return;
        }
        int chrome = this.Px(StripHeight) + UpdateBarHeight + this.Px(30) + this.Px(24) + this.Px(8);
        int height = Math.Clamp(chrome + Math.Max(trades.ContentHeight, this.Px(40)), this.Px(160), FullSize.Height + UpdateBarHeight);
        if (ClientSize.Height != height) ClientSize = new Size(FullSize.Width, height);
        if (drag is null) Location = launcher.PanelLocation(game, Size);
    }

    private void ShowTrades(bool show)
    {
        if (show) { scrollPause.Stop(); tradePage.Visible = true; FitToTrades(); }
        else if (ClientSize != PriceSize) ClientSize = PriceSize;
        priceTab.Selected = !show;
        tradeTab.Selected = show;
        pricePage.Visible = !show;
        tradePage.Visible = show;
        picker.Visible = false;
        presetPicker.Visible = statusPicker.Visible = leaguePicker.Visible = false;
    }

    private async Task SendAsync(string command, string description)
    {
        if (sending) return;
        sending = true;
        try
        {
            await GameHotkey.SendReplyAsync(game, command);
            if (!IsDisposed) SetTradeStatus($"Sent: {description}.", WindowTheme.UpText);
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
        SetTradeStatus("Reading recent trade whispers…", WindowTheme.Dim);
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
            SetTradeStatus(requestCount == 0 ? "No open trade requests." : "Close game chat first. Each button sends one command.",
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
            scrollPause.Dispose();
            StopWatchingInput();
            CurrencyIcons.Changed -= ShowCurrency;
            WindowTheme.ThemeChanged -= OnThemeChanged;
            launcher.Dispose();
            tradeWorker.Dispose();
        }
        base.Dispose(disposing);
    }
}

/// <summary>A compact entry to Trades before the first whisper, without activating ExileWorth.</summary>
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
        Text = "ExileWorth Trades Launcher";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = WindowTheme.Overlay;
        button = new FlatButton(ButtonKind.Launcher)
        {
            Dock = DockStyle.Fill, AutoSize = false, TabStop = false,
            AccessibleName = "Open Trades", IconOnRight = true,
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
        int size = this.Px(30), width = expanded ? this.Px(88) : size;
        button.IconOnRight = origin.X - (width - size) >= area.Left;
        int x = button.IconOnRight ? origin.X - (width - size) : origin.X;
        Bounds = new Rectangle(x, origin.Y, width, size);
        button.Text = expanded ? "Trades" : "";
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
