using System.Diagnostics;

namespace ExileWorth.Windows;

internal sealed partial class PriceWindow : Form
{
    private readonly FlatButton league = new(ButtonKind.Secondary, "Лига ▾") { AccessibleName = "Лига" };
    private readonly ContextMenuStrip leagueMenu = WindowTheme.Menu();
    private readonly FlatButton currencyFilter = new(ButtonKind.Chip, "Все  ▾") { AccessibleName = "Валюта цены" };
    private readonly ContextMenuStrip currencyMenu = WindowTheme.Menu();
    private readonly FlatButton[] gameButtons =
    [
        new(ButtonKind.Chip, "PoE 1") { Tag = "poe1", AccessibleName = "Path of Exile 1" },
        new(ButtonKind.Chip, "PoE 2") { Tag = "poe2", AccessibleName = "Path of Exile 2" },
    ];
    private readonly FlatButton sellersFilter = new(ButtonKind.Chip, "Выкуп  ▾") { AccessibleName = "Продавцы" };
    private readonly ContextMenuStrip sellersMenu = WindowTheme.Menu();
    private Modifier[] currentFilters = [];
    private string? listingCurrency;
    private readonly RowStyle heroRow = new(SizeType.Absolute);
    private readonly PriceHeader hero = new(compact: false) { Dock = DockStyle.Fill, BackColor = WindowTheme.Card };
    private readonly ListingView listings = new(compact: false) { Dock = DockStyle.Fill };
    private readonly FlatButton properties = new(ButtonKind.Icon, "⚙") { AccessibleName = "Фильтры предмета" };
    private readonly ModifierView filters = new() { Dock = DockStyle.Fill };
    private readonly FlatButton paste = new(ButtonKind.Secondary, "Из буфера");
    private readonly FlatButton search = new(ButtonKind.Primary, "Поиск") { Enabled = false };
    private readonly FlatButton open = new(ButtonKind.Ghost, "Торговля ↗") { Enabled = false };
    private readonly Label listingHint = Ui.Label("", WindowTheme.Sans(8.5f), WindowTheme.Dim);
    private readonly Label pricesHeading = Ui.Eyebrow("Цены продавцов");
    private readonly Label modifiersHeading = Ui.Eyebrow("Свойства");
    private readonly NotifyIcon tray;
    private readonly ContextMenuStrip menu = WindowTheme.Menu();
    private readonly ToolStripMenuItem updateMenuItem = new("Обновить с GitHub");
    private bool exitPending;
    private Control? updateBanner;
    private string? dismissedUpdate;
    private string? overlayUpdate;
    private readonly bool justUpdated = Environment.GetCommandLineArgs().Skip(1).Contains(UpdateService.UpdatedArgument);
    private readonly Worker worker = new();
    private readonly GamePriceOverlay overlay;
    private readonly TradeWatcher tradeWatcher;
    private Listing[] currentListings = [];
    /// <summary>Each game remembers its own league: PoE 1 keeps the original file.</summary>
    private static string LeaguePath(string game) => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Vaaluation", game == "poe2" ? "league-poe2.txt" : "league.txt");
    private string settingsPath => LeaguePath(game);
    private string game = "poe1";
    private DesktopPreferences preferences;
    private readonly DesktopPages pages;
    private readonly Panel pageHost = new() { Dock = DockStyle.Fill, BackColor = WindowTheme.Background };
    private readonly Control pricePage;
    private readonly ReleaseNews news = new();
    private readonly HomePage home;
    private readonly FlatButton watch = new(ButtonKind.Chip, "Следить") { Visible = false };
    private WatchItem? draft;
    private readonly List<(FlatButton Button, Control Page)> navigation = [];
    private readonly Label statusTitle = Ui.Label("Ожидание игры", WindowTheme.Sans(8.5f, FontStyle.Bold), WindowTheme.Foreground);
    private readonly Label statusMeta = Ui.Label("", WindowTheme.Mono(7.5f), WindowTheme.Muted);
    private readonly Panel statusDot = new() { Size = new Size(7, 7), Margin = new Padding(0, 6, 7, 0) };
    private readonly RateStrip sideRates = new(sidebar: true);
    private readonly System.Windows.Forms.Timer tickerTimer = new() { Interval = 3000 };
    private bool tickerPending;
    private readonly System.Windows.Forms.Timer gameWatch = new() { Interval = 3000 };
    private readonly System.Windows.Forms.Timer cooldownTimer = new() { Interval = 1000 };
    private long cooldownUntil;
    private Func<Task>? pendingPrice;
    private CachedPrice? cachedPrice;
    private string? copiedItem;
    private int CooldownSeconds => (int)Math.Max(0, (cooldownUntil - Environment.TickCount64 + 999) / 1000);
    private GameHotkey? hotkey;
    private string? preferred;
    private string leagueName = "";
    private string statusText = "";
    private string? itemName;
    private string? itemIconName, matchedIconUrl;
    private string meta = "";
    private TypicalPrice? typical;
    private ExchangeQuote? exchange;
    private int total;
    private Uri? tradeUrl;
    private bool quitting, busy, hasItem, waitingForPrice, copySent;
    private (nint Game, Keys Trigger, bool Pad)? nextCapture;
    private string? pendingGame;
    // Started from the Windows Run key: live in the tray until opened.
    private bool startHidden;
    private HashSet<(int Id, DateTime Started)> knownClients;
    private bool openingWithGame;
    protected override bool ShowWithoutActivation => openingWithGame;

    private void CheckForGameLaunch()
    {
        if (quitting || Disposing || IsDisposed) return;
        var clients = GameHotkey.RunningClients();
        bool launched = !clients.IsSubsetOf(knownClients);
        knownClients = clients;
        if (!launched || (Visible && WindowState != FormWindowState.Minimized)) return;

        // Do not activate the desktop, hide an overlay or reset the selected page.
        openingWithGame = true;
        try
        {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized)
                ShowWindow(Handle, 4); // SW_SHOWNOACTIVATE restores without taking focus.
        }
        finally { openingWithGame = false; }
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool ShowWindow(nint window, int command);

    private readonly EventWaitHandle revealRequest;
    private RegisteredWaitHandle? revealWait;

    public PriceWindow(EventWaitHandle revealRequest, bool startHidden, DesktopPreferences initialSettings)
    {
        this.revealRequest = revealRequest;
        this.startHidden = startHidden;
        knownClients = startHidden ? [] : GameHotkey.RunningClients();
        preferences = initialSettings;
        news.SetShortcut(preferences.Hotkeys.Primary);
        game = preferences.GameId;
        preferred = ReadLeague(game);

        Text = "CHApoe Overlay";
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.None;
        int S(int value) => value * DeviceDpi / 96;
        // Wide enough for every Currency column (name, price, volume, sparkline,
        // change), but never larger than the screen it opens on.
        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, S(1280), S(800));
        ClientSize = new Size(Math.Min(S(1180), area.Width * 9 / 10), Math.Min(S(720), area.Height * 9 / 10));
        MinimumSize = new Size(S(780), S(540));
        BackColor = WindowTheme.Background;
        ForeColor = WindowTheme.Foreground;
        Font = WindowTheme.Sans(9.5f);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;
        KeyPreview = true;
        ShowInTaskbar = true;

        league.Click += (_, _) => leagueMenu.Show(league, new Point(0, league.Height + 4));
        listings.Placeholder = "После оценки здесь появятся предложения.";
        filters.Placeholder = "Здесь появятся свойства для сравнения.";
        filters.Changed += () =>
        {
            search.Enabled = hasItem && !busy && CooldownSeconds == 0 && filters.HasValidMinimums;
            if (CooldownSeconds > 0) QueueFilterEdits(filters.HasValidMinimums, filters.Selected, filters.Minimums);
        };
        listings.RowClicked += (index, _) => CopyWhisper(listings.Listings[index]);

        pricePage = BuildPricePage();
        pages = new DesktopPages(preferences, SavePreferences, () => ReadLeague(game), SelectLeague, () => preferences, SelectGame,
            id => SelectStatusAsync(id));
        overlay = new GamePriceOverlay((id, selected, minimums) => _ = SelectCurrencyAsync(id, selected, minimums),
            (selected, minimums) => _ = RunAsync(() => CheckAsync(null, currentFilters.Length == 0 ? null : selected, minimums)), () => preferences,
            (id, selected, minimums) => _ = SelectStatusAsync(id, selected, minimums),
            id => _ = SelectGame(id),
            entry => _ = SelectLeague(entry));
        // The price page marked the game before the overlay existed; mark it there too, so a Trades popup
        // opened by a whisper (before any price check) shows the right game.
        overlay.ShowGame(game);
        overlay.WaitingFiltersChanged += QueueFilterEdits;
        overlay.CraftRequested += () => _ = CalculateCraftAsync();
        overlay.CraftOpened += AutoCraft;
        overlay.BulkRequested += OpenBulk;
        overlay.CraftTradeRequested += () => _ = CalculateCraftAsync(trade: true);
        overlay.CraftResetRequested += RestartCraft;
        overlay.CraftConfirmRequested += () => _ = CalculateCraftAsync(confirm: true);
        overlay.RewardsScrolled += target =>
        {
            int revision = overlay.ComparisonRevision;
            if (busy || CooldownSeconds > 0 || IsDisposed) return;
            if (CanScrollRewards(target, revision))
                _ = RunAsync(() => ContinueRewardsAsync(target, revision));
            else if (overlay.WatchingRewards)
            {
                statusText = "Нажмите клавиши оценки для нового сканирования";
                Render();
            }
        };
        // A launcher or whisper can open Trades after a desktop switch while
        // the overlay was hidden. Refresh its Price tab before it can be used.
        overlay.VisibleChanged += (_, _) => { if (overlay.Visible && !IsDisposed) Render(); };

        // Docking runs last-added first: the rail takes the left edge, the
        // banner the top of what remains, and the page fills the rest.
        Startup.Repair();
        Controls.Add(pageHost);
        Controls.Add(BuildStartupBanner());
        Controls.Add(updateBanner = BuildUpdateBanner());
        home = new HomePage(worker, SelectGame, leagueMenu, () => !busy && CooldownSeconds == 0, news.Preview(() => ShowPage(news)));
        home.SelectScope(game, null, "");
        home.EditorClosed += ApplyPendingGame;
        tradeWatcher = new TradeWatcher(() => preferences.OpensTradesOnWhisper, () => game, () => pages.SelectedLeague);
        tradeWatcher.LogRead += home.Clock.Receive;
        pages.Handled += home.Handled;
        overlay.Handled += home.Handled;
        watch.Click += (_, _) => { ShowPage(home); home.Edit(draft); };
        Controls.Add(BuildRail());
        ShowPage(home);

        updateMenuItem.Click += async (_, _) =>
        {
            Reveal();
            ShowPage(pages.Settings);
            pages.ShowUpdateSettings();
            await InstallUpdateAsync();
        };
        menu.Items.Add(updateMenuItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Открыть CHApoe Overlay", null, (_, _) => Reveal());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Выход", null, async (_, _) => await ExitAsync());
        tray = new() { Text = "CHApoe Overlay", Icon = Icon, Visible = true, ContextMenuStrip = menu };
        tray.DoubleClick += (_, _) => Reveal();
        tray.BalloonTipClicked += (_, _) => { if (pages.Updates.Available is not null) Reveal(); };
        pages.UpdateRequested += () => _ = InstallUpdateAsync();
        pages.Updates.ManualCheckCompleted += () => dismissedUpdate = null;
        pages.Updates.Changed += OnUpdatesChanged;
        overlay.UpdateRequested += () => { Reveal(); _ = InstallUpdateAsync(); };

        paste.Click += async (_, _) => await RunAsync(async () =>
        {
            ClearPrice();
            if (!Clipboard.ContainsText()) throw new InvalidOperationException("Сначала скопируйте предмет в Path of Exile (Ctrl + C).");
            await CheckAsync(Clipboard.GetText(), null);
        });
        search.Click += async (_, _) => await RunAsync(() => CheckAsync(null, !filters.HasFilters ? null : filters.Selected, filters.Minimums));
        open.Click += (_, _) =>
        {
            if (tradeUrl is not null) Process.Start(new ProcessStartInfo(tradeUrl.AbsoluteUri) { UseShellExecute = true });
        };
        KeyDown += (_, e) =>
        {
            if (filters.Editing) return;
            if (e.KeyCode == Keys.Escape) { Hide(); e.SuppressKeyPress = true; }
            else if (e.Control && e.KeyCode is >= Keys.D0 and <= Keys.D4 && (int)(e.KeyCode - Keys.D0) < navigation.Count)
            {
                ShowPage(e.KeyCode == Keys.D4 ? pages.Settings : navigation[e.KeyCode - Keys.D0].Page);
                e.SuppressKeyPress = true;
            }
        };

        tradeWatcher.BuyRequest += target => { if (!IsDisposed) overlay.OpenTrades(target); };
        tradeWatcher.Tick += () => overlay.FollowGame();
        tickerTimer.Tick += async (_, _) => await LoadTickerAsync();
        gameWatch.Tick += (_, _) => { CheckForGameLaunch(); home.Poll(); if (Visible) UpdateGameStatus(); };
        gameWatch.Start();
        cooldownTimer.Tick += (_, _) =>
        {
            if (CooldownSeconds == 0)
            {
                if (busy || calculating) return;
                cooldownTimer.Stop();
                if (game == "poe1" && pendingPrice is { } retry && !quitting)
                    _ = RunAsync(retry);
            }
            SetControlsEnabled();
            Render();
        };
        CurrencyIcons.Changed += RefreshCurrencyFilter;
        WindowTheme.ThemeChanged += OnThemeChanged;
        UpdateGameStatus();
        Render();
    }

    private Control BuildRail()
    {
        int S(int value) => value * DeviceDpi / 96;
        var rail = new Panel { Dock = DockStyle.Left, Width = S(214), BackColor = WindowTheme.Rail };
        rail.Paint += (_, e) =>
        {
            using var line = new Pen(WindowTheme.Hairline);
            e.Graphics.DrawLine(line, rail.Width - 1, 0, rail.Width - 1, rail.Height);
        };
        var layout = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3,
            Padding = new Padding(S(10), S(22), S(10), S(12)),
        };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));

        var brand = new TableLayoutPanel { AutoSize = true, ColumnCount = 2, Margin = new Padding(S(6), 0, 0, S(18)) };
        var mark = new BrandMark(S(30)) { Margin = new Padding(0, 0, S(10), 0) };
        brand.Controls.Add(mark, 0, 0);
        brand.SetRowSpan(mark, 2);
        var name = Ui.Label("CHApoe Overlay", WindowTheme.Display(10.5f), WindowTheme.Foreground);
        name.Margin = new Padding(0, S(1), 0, 0);
        // The version makes a stale copy left running in the tray easy to spot.
        var sub = Ui.Label($"v{Program.Version} · на базе ExileWorth", WindowTheme.Sans(7.5f), WindowTheme.Dim);
        sub.Margin = Padding.Empty;
        brand.Controls.Add(name, 1, 0);
        brand.Controls.Add(sub, 1, 1);
        layout.Controls.Add(brand, 0, 0);

        var nav = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1 };
        nav.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        foreach (var (label, glyph, page) in new (string, string, Control)[]
        {
            ("Главная", "home", home), ("Оценка", "search", pricePage), ("Сделки", "trades", pages.Trades), ("Валюта", "currency", pages.Currency),
            ("Что нового", "sparkle", news), ("Настройки", "settings", pages.Settings),
        })
        {
            var button = new FlatButton(ButtonKind.Nav, label)
            {
                Glyph = glyph, Dock = DockStyle.Top, Height = S(38),
                Hint = page == news ? (news.Unread ? "НОВОЕ" : null) : page == pages.Settings ? "Ctrl+4" : $"Ctrl+{navigation.Count}",
            };
            button.Click += (_, _) => ShowPage(page);
            navigation.Add((button, page));
            nav.Add(button);
        }
        layout.Controls.Add(nav, 0, 1);

        var status = new Card { Dock = DockStyle.Fill, AutoSize = true, Padding = new Padding(S(12)), Margin = Padding.Empty };
        var statusStack = Ui.Stack();
        statusStack.Dock = DockStyle.Top;
        statusDot.Size = new Size(S(7), S(7));
        statusDot.Paint += (_, e) =>
        {
            e.Graphics.Clear(status.BackColor);
            e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using var brush = new SolidBrush(statusDot.ForeColor);
            e.Graphics.FillEllipse(brush, 0, 0, statusDot.Width - 1, statusDot.Height - 1);
        };
        statusTitle.Margin = Padding.Empty;
        statusStack.Add(Ui.Row(statusDot, statusTitle));
        statusMeta.Margin = new Padding(0, S(3), 0, 0);
        statusStack.Add(statusMeta);
        sideRates.Dock = DockStyle.Top;
        sideRates.Margin = new Padding(0, S(6), 0, 0);
        sideRates.Visible = game == "poe2";
        statusStack.Add(sideRates);
        status.Controls.Add(statusStack);
        layout.Controls.Add(status, 0, 2);
        rail.Controls.Add(layout);
        return rail;
    }

    private Control BuildPricePage()
    {
        int S(int value) => value * DeviceDpi / 96;
        var page = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 3, BackColor = WindowTheme.Background,
            Padding = new Padding(S(24), S(20), S(24), S(20)),
        };
        page.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 42));
        page.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 58));
        page.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        heroRow.Height = S(112);
        page.RowStyles.Add(heroRow);
        page.RowStyles.Add(new RowStyle(SizeType.Percent, 100));

        // Title row: heading and the league picker.
        var top = new TableLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 3, Margin = new Padding(0, 0, 0, S(14)) };
        top.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        top.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        top.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        var titles = Ui.Stack();
        titles.Add(Ui.Label("Оценка", WindowTheme.Display(18f), WindowTheme.Foreground)).Margin = Padding.Empty;
        titles.Add(Ui.Label($"Наведите на предмет и нажмите {preferences.Hotkeys.Primary}.", WindowTheme.Sans(9f), WindowTheme.Muted, wrap: true))
            .Name = "shortcutHint";
        top.Controls.Add(titles, 0, 0);
        // Game switch beside the league, so PoE 1 / PoE 2 is always in view.
        var games = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Anchor = AnchorStyles.Right, Margin = new Padding(0, 0, S(10), 0) };
        var gameTip = new ToolTip();
        foreach (var button in gameButtons)
        {
            string id = (string)button.Tag!;
            button.Margin = new Padding(0, 0, S(4), 0);
            button.Click += async (_, _) => await SelectGame(id);
            gameTip.SetToolTip(button, $"Оценка предметов в {DesktopPreferences.GameName(id)}");
            games.Controls.Add(button);
        }
        bulkButton.Click += (_, _) => OpenBulk();
        games.Controls.Add(bulkButton);
        RefreshGameButtons();
        top.Controls.Add(games, 1, 0);
        league.Anchor = AnchorStyles.Right;
        league.Margin = Padding.Empty;
        top.Controls.Add(league, 2, 0);
        page.Controls.Add(top, 0, 0);
        page.SetColumnSpan(top, 2);

        var heroCard = new Card { Dock = DockStyle.Fill, Padding = new Padding(S(18), S(14), S(18), S(12)) };
        heroCard.Controls.Add(hero);
        page.Controls.Add(heroCard, 0, 1);
        page.SetColumnSpan(heroCard, 2);

        // Modifiers card.
        var modCard = new Card { Dock = DockStyle.Fill, Margin = new Padding(0, 0, S(12), 0), Padding = new Padding(S(14)) };
        var mods = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 };
        mods.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        mods.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        mods.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        mods.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        properties.Click += (_, _) =>
        {
            filters.ToggleProperties();
            properties.Selected = filters.PropertiesOpen;
        };
        mods.Controls.Add(Ui.Row(properties, modifiersHeading), 0, 0);
        filters.Margin = new Padding(0, 0, 0, S(10));
        mods.Controls.Add(filters, 0, 1);
        var actions = Ui.Row(search, paste);
        actions.WrapContents = true;
        actions.Dock = DockStyle.Fill;
        mods.Controls.Add(actions, 0, 2);
        modCard.Controls.Add(mods);
        page.Controls.Add(modCard, 0, 2);

        // Listings card with the currency filter as small icon chips.
        var listCard = new Card { Dock = DockStyle.Fill, Padding = new Padding(S(14)) };
        var list = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 };
        list.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        list.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        list.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        list.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var listTop = new TableLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 2, Margin = Padding.Empty };
        listTop.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        listTop.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        listTop.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        listTop.ColumnCount = 3;
        listTop.Controls.Add(pricesHeading, 0, 0);
        sellersFilter.Margin = new Padding(0, 0, S(6), S(6));
        foreach (var (label, id, _) in DesktopPreferences.ListingStatuses)
        {
            var option = new ToolStripMenuItem(label) { Tag = id };
            option.Click += async (_, _) => await SelectStatusAsync(id);
            sellersMenu.Items.Add(option);
        }
        sellersFilter.Click += (_, _) => sellersMenu.Show(sellersFilter, new Point(0, sellersFilter.Height + 4));
        new ToolTip().SetToolTip(sellersFilter, "Выберите мгновенный выкуп, личную встречу или оба варианта.\nПри личной встрече продавец может занизить цену и не отвечать.");
        listTop.Controls.Add(sellersFilter, 1, 0);
        currencyFilter.Margin = new Padding(0, 0, 0, S(6));
        currencyMenu.ShowImageMargin = true;
        foreach (var (label, id, _) in GamePriceOverlay.CurrencyFilters)
        {
            var option = new ToolStripMenuItem(label) { Tag = id, Checked = id is null };
            option.Click += async (_, _) => await SelectCurrencyAsync(id);
            currencyMenu.Items.Add(option);
        }
        currencyFilter.Click += (_, _) => currencyMenu.Show(currencyFilter, new Point(0, currencyFilter.Height + 4));
        new ToolTip().SetToolTip(currencyFilter, "Показывать цены только в выбранной валюте");
        listTop.Controls.Add(currencyFilter, 2, 0);
        RefreshSellersFilter();
        list.Controls.Add(listTop, 0, 0);
        listings.Margin = new Padding(0, 0, 0, S(8));
        list.Controls.Add(listings, 0, 1);
        var listBottom = new TableLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 2, Margin = Padding.Empty };
        listBottom.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        listBottom.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        listingHint.Anchor = AnchorStyles.Left;
        listingHint.AutoEllipsis = true;
        listBottom.Controls.Add(listingHint, 0, 0);
        listBottom.Controls.Add(Ui.Row(watch, open), 1, 0);
        list.Controls.Add(listBottom, 0, 2);
        listCard.Controls.Add(list);
        page.Controls.Add(listCard, 1, 2);
        return page;
    }

    /// <summary>The dropdown shows the chosen currency, and its menu lists each with its icon.</summary>
    private void RefreshGameButtons()
    {
        foreach (var button in gameButtons) button.Selected = Equals(button.Tag, game);
        bulkButton.Visible = game == "poe2";
        overlay?.ShowGame(game);
    }

    /// <summary>Which sellers price checks count, from the saved preference or the game's default.</summary>
    private string ListingStatus => preferences.StatusFor(game);

    private void RefreshSellersFilter()
    {
        var entry = DesktopPreferences.ListingStatuses.First(option => option.Id == ListingStatus);
        sellersFilter.Text = $"{entry.Short}  ▾";
        sellersFilter.AccessibleName = $"Продавцы: {entry.Label}";
        foreach (ToolStripMenuItem item in sellersMenu.Items)
            item.Checked = Equals(item.Tag, entry.Id);
    }

    private async Task SelectStatusAsync(string id, string[]? selected = null, Dictionary<string, double>? minimums = null)
    {
        if (busy || ListingStatus == id) return;
        // Each game keeps its own seller filter.
        try { SavePreferences(preferences.WithStatus(game, id)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { preferences = preferences.WithStatus(game, id); }
        pages.SyncStartup(preferences);
        pages.SyncStatus(game, ListingStatus);
        RefreshSellersFilter();
        if (hasItem && !awaitingSearch && exchange is null) await RunAsync(() => CheckAsync(null, selected ?? filters.Selected, minimums ?? filters.Minimums));
        else Render();
    }

    private void RefreshCurrencyFilter()
    {
        var entry = GamePriceOverlay.CurrencyFilters.First(option => option.Id == listingCurrency);
        currencyFilter.Icon = entry.Id is null ? null : CurrencyIcons.Get(entry.Id);
        currencyFilter.Text = $"{entry.Short}  ▾";
        currencyFilter.Selected = entry.Id is not null;
        foreach (ToolStripMenuItem item in currencyMenu.Items)
        {
            item.Checked = Equals(item.Tag, listingCurrency);
            if (item.Tag is string id) item.Image = CurrencyIcons.Get(id);
        }
    }

    private void OnThemeChanged()
    {
        if (IsHandleCreated) WindowTheme.ApplyTitleBar(Handle, WindowTheme.Background);
        WindowTheme.Repaint(this);
        // Hidden pages are not children of the window, so repaint them too.
        foreach (var (_, page) in navigation)
            if (page.Parent is null) WindowTheme.Repaint(page);
    }

    private void ShowPage(Control page)
    {
        pageHost.SuspendLayout();
        pageHost.Controls.Clear();
        page.Dock = DockStyle.Fill;
        pageHost.Controls.Add(page);
        pageHost.ResumeLayout();
        foreach (var (button, target) in navigation) button.Selected = target == page;
        if (page == news)
        {
            news.Mark("seen");
            var nav = navigation.First(n => n.Page == news).Button;
            nav.Hint = null;
            nav.Invalidate();
        }
        if (page == home) home.UpdateStats();
        if (page == pages.Currency) pages.CurrencyShown();
        if (page == pages.Trades) pages.TradesShown();
    }

    private void UpdateGameStatus()
    {
        bool running = GameHotkey.FindClientLog() is not null || GameHotkey.ForegroundGame() != 0;
        int error = hotkey?.RegistrationError ?? 0;
        statusDot.ForeColor = running && error == 0 ? WindowTheme.Glow : WindowTheme.Disabled;
        statusDot.Invalidate();
        statusTitle.Text = error switch
        {
            1409 => "Клавиши заняты",
            0 => running ? "Оверлей готов" : "Ожидание игры",
            _ => $"Ошибка клавиш {error}",
        };
        statusMeta.Text = hotkey?.Unavailable ?? $"{preferences.Hotkeys.Primary} при наведении";
    }

    /// <summary>
    /// Ask once before enabling the sign-in entry.
    /// </summary>
    private Control BuildStartupBanner()
    {
        int S(int value) => value * DeviceDpi / 96;
        var host = new Panel
        {
            Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            BackColor = WindowTheme.Background, Padding = new Padding(S(24), S(16), S(24), 0),
            Visible = preferences.StartupPromptAnswered != true && !Startup.IsEnabled(),
        };
        var card = new Card { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(S(16), S(12), S(12), S(12)), Margin = Padding.Empty };
        var layout = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3, Margin = Padding.Empty };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        var text = Ui.Stack();
        text.Add(Ui.Label("Запускать CHApoe Overlay вместе с Windows?", WindowTheme.Sans(10f, FontStyle.Bold), WindowTheme.Foreground)).Margin = Padding.Empty;
        var hint = text.Add(Ui.Label(
            "Приложение останется в трее и откроет окно при запуске PoE 1 или PoE 2. " +
            "Это можно изменить в настройках.", WindowTheme.Sans(8.5f), WindowTheme.Muted, wrap: true));
        hint.Margin = new Padding(0, S(2), S(12), 0);
        var turnOn = new FlatButton(ButtonKind.Primary, "Включить") { Anchor = AnchorStyles.Right };
        var notNow = new FlatButton(ButtonKind.Ghost, "Не сейчас") { Anchor = AnchorStyles.Right, Margin = Padding.Empty };
        layout.Controls.Add(text, 0, 0);
        layout.Controls.Add(turnOn, 1, 0);
        layout.Controls.Add(notNow, 2, 0);
        card.Controls.Add(layout);
        host.Controls.Add(card);

        void Answer(bool enable)
        {
            if (enable)
            {
                try { Startup.SetEnabled(true); }
                catch (Exception error) when (error is UnauthorizedAccessException or System.Security.SecurityException or IOException)
                {
                    hint.Text = "Windows запретила автозапуск. Попробуйте включить его в настройках.";
                    hint.ForeColor = WindowTheme.Down;
                    return;
                }
            }
            try { SavePreferences(preferences with { StartupPromptAnswered = true }); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
            pages.SyncStartup(preferences);
            // Hide after the click returns; never dispose a button inside its handler.
            BeginInvoke(() => host.Visible = false);
        }
        turnOn.Click += (_, _) => Answer(true);
        notNow.Click += (_, _) => Answer(false);
        return host;
    }

    /// <summary>
    /// Shown across the top of every page while a newer Windows release is
    /// available, until installed or dismissed with Later (for this launch).
    /// </summary>
    private Control BuildUpdateBanner()
    {
        int S(int value) => value * DeviceDpi / 96;
        var host = new Panel
        {
            Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            BackColor = WindowTheme.Background, Padding = new Padding(S(24), S(16), S(24), 0), Visible = false,
        };
        var card = new Card
        {
            Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(S(16), S(12), S(12), S(12)), Margin = Padding.Empty,
            Edge = WindowTheme.AccentBorder,
        };
        var layout = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 4, Margin = Padding.Empty };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        for (int column = 0; column < 3; column++) layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        var text = Ui.Stack();
        var title = text.Add(Ui.Label("", WindowTheme.Sans(10f, FontStyle.Bold), WindowTheme.Foreground));
        title.Margin = Padding.Empty;
        title.Name = "updateTitle";
        var hint = text.Add(Ui.Label("", WindowTheme.Sans(8.5f), WindowTheme.Muted, wrap: true));
        hint.Margin = new Padding(0, S(2), S(12), 0);
        hint.Name = "updateHint";
        var install = new FlatButton(ButtonKind.Primary, "Обновить") { Anchor = AnchorStyles.Right, Name = "updateInstall" };
        var notes = new FlatButton(ButtonKind.Ghost, "Что нового ↗") { Anchor = AnchorStyles.Right, Name = "updateNotes" };
        var later = new FlatButton(ButtonKind.Ghost, "Позже") { Anchor = AnchorStyles.Right, Margin = Padding.Empty, Name = "updateLater" };
        layout.Controls.Add(text, 0, 0);
        layout.Controls.Add(install, 1, 0);
        layout.Controls.Add(notes, 2, 0);
        layout.Controls.Add(later, 3, 0);
        card.Controls.Add(layout);
        host.Controls.Add(card);
        install.Click += async (_, _) => await InstallUpdateAsync();
        notes.Click += (_, _) =>
        {
            if (pages.Updates.Available is { } release) Process.Start(new ProcessStartInfo(release.PageUrl) { UseShellExecute = true });
        };
        later.Click += (_, _) =>
        {
            dismissedUpdate = pages.Updates.Available?.Version;
            // Hide after the click returns; never hide a button's parent inside its handler.
            BeginInvoke(OnUpdatesChanged);
        };
        return host;
    }

    private void OnUpdatesChanged()
    {
        if (IsDisposed || updateBanner is null) return;
        var updates = pages.Updates;
        var release = updates.Available;
        updateMenuItem.Enabled = !updates.Checking && !updates.Installing;
        updateMenuItem.Text = release is null ? "Обновить с GitHub" : $"Обновить с GitHub до {release.Version}";
        tray.Text = release is null ? "CHApoe Overlay" : $"CHApoe Overlay · доступна версия {release.Version}";
        // Updating the in-game banner relays out the price panel. Do not do
        // that on every download progress event or during a background check.
        string? visibleUpdate = preferences.ChecksForUpdates || updates.Installing ? null : release?.Version;
        if (overlayUpdate != visibleUpdate)
        {
            overlayUpdate = visibleUpdate;
            overlay.ShowUpdate(visibleUpdate, false);
        }

        updateBanner.Visible = release is not null && (updates.Installing || dismissedUpdate != release.Version);
        if (release is not null)
        {
            if (updateBanner.Controls.Find("updateTitle", true).FirstOrDefault() is Label title)
                title.Text = updates.Ready ? $"Загружен CHApoe Overlay {release.Version}" : $"Доступен CHApoe Overlay {release.Version}";
            if (updateBanner.Controls.Find("updateHint", true).FirstOrDefault() is Label hint)
                hint.Text = updates.Installing || updates.Scheduled || updates.Progress is not null
                    ? updates.Describe() : "При обновлении оверлей перезапустится. Настройки сохранятся.";
            foreach (string name in new[] { "updateInstall", "updateNotes", "updateLater" })
                if (updateBanner.Controls.Find(name, true).FirstOrDefault() is FlatButton button) button.Enabled = !updates.Installing && !updates.Checking;
        }

        // One notification per version, even across restarts.
        if (release is not null && updates.Scheduled && !updates.Installing && UpdateService.NotifiedVersion != release.Version)
        {
            tray.ShowBalloonTip(10_000, $"Доступен CHApoe Overlay {release.Version}",
                "Установится по команде «Выход» в трее. Для обновления сейчас нажмите здесь.", ToolTipIcon.Info);
            UpdateService.NotifiedVersion = release.Version;
        }
    }

    private async Task ExitAsync()
    {
        if (exitPending || quitting) return;
        exitPending = true;
        var updates = pages.Updates;
        if (updates.Scheduled && !updates.Installing && !updates.Checking && updates.Available is { } release)
        {
            try { await updates.InstallAsync(release, restart: false); }
            catch (UpdateException) { /* Keep the current build. Try again on next launch. */ }
        }
        quitting = true;
        Close();
    }

    private async Task InstallUpdateAsync()
    {
        var updates = pages.Updates;
        if (exitPending || updates.Checking || updates.Installing) return;
        if (!updates.Ready) await updates.CheckAsync(manual: true);
        if (exitPending || IsDisposed || updates.Available is not { } release || updates.Installing) return;
        if (MessageBox.Show(this, $"Обновить CHApoe Overlay до {release.Version} и перезапустить оверлей? Настройки сохранятся.",
            "Обновление с GitHub", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
        try
        {
            if (await updates.InstallAsync(release, restart: true))
            {
                quitting = true;
                Close();
            }
        }
        catch (UpdateException error)
        {
            var answer = MessageBox.Show(this, $"{error.Message}\n\nОткрыть страницу загрузки на GitHub?", "Обновление CHApoe Overlay",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
            if (answer == DialogResult.Yes) Process.Start(new ProcessStartInfo(release.PageUrl) { UseShellExecute = true });
        }
    }

    private void SavePreferences(DesktopPreferences updated)
    {
        updated.Save();
        bool themeChanged = updated.Theme != preferences.Theme;
        if (preferences.Options != updated.Options || preferences.Poe2ListingStatus != updated.Poe2ListingStatus) ResetCraft();
        presetChangePending |= DifferentPriceRules(preferences.Options, updated.Options);
        preferences = updated;
        if (presetChangePending && IsHandleCreated) BeginInvoke(ApplyChangedPreset);
        hotkey?.SetBindings(updated.Hotkeys);
        news.SetShortcut(updated.Hotkeys.Primary);
        if (themeChanged) WindowTheme.ApplyTheme(updated.Theme);
        if (pricePage.Controls.Find("shortcutHint", true).FirstOrDefault() is Label hint)
            hint.Text = $"Наведите на предмет и нажмите {updated.Hotkeys.Primary}.";
        UpdateGameStatus();
        if (!hasItem && !busy) ShowShortcutHint();
    }

    private void ShowShortcutHint()
    {
        statusText = $"Наведите на предмет и нажмите {preferences.Hotkeys.Primary} или скопируйте его и выберите «Из буфера».";
        Render();
    }

    protected override void SetVisibleCore(bool value)
    {
        if (startHidden && value)
        {
            startHidden = false;
            if (!IsHandleCreated) CreateHandle();
            value = false;
        }
        base.SetVisibleCore(value);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        revealWait = ThreadPool.RegisterWaitForSingleObject(revealRequest, (_, _) =>
        {
            try
            {
                BeginInvoke(() =>
                {
                    if (!quitting && !Disposing && !IsDisposed) Reveal();
                });
            }
            catch (InvalidOperationException) { /* Window closed while dispatching. */ }
        }, null, Timeout.Infinite, executeOnlyOnce: false);
        BeginInvoke(async () =>
        {
            CurrencyIcons.SelectGame(game);
            await RunAsync(LoadLeaguesAsync);
        });
        pages.Updates.Start();
        if (justUpdated)
        {
            tray.ShowBalloonTip(6_000, $"CHApoe Overlay обновлён до {Program.Version}", "Настройки и сочетание клавиш сохранены.", ToolTipIcon.Info);
        }
        WindowTheme.ApplyTitleBar(Handle, WindowTheme.Background);
        hotkey = new GameHotkey(Handle, preferences.Hotkeys, HandleBinding, active =>
        {
            if (active == 0)
            {
                // A non-activating overlay click can briefly leave Windows
                // without a foreground window. Recheck after focus settles.
                BeginInvoke(() =>
                {
                    if (!IsDisposed && !overlay.HasKeyboardFocus && GameHotkey.ForegroundGame() == 0)
                        overlay.FocusLost();
                });
                return;
            }
            // Defer until the initial --tray SetVisibleCore call has completed.
            BeginInvoke(CheckForGameLaunch);
            overlay.FollowGame();
            if (GameHotkey.DetectGame(active) is { } detected) _ = SelectGame(detected);
        }, () => overlay.AcceptsHideKey);
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        revealWait?.Unregister(null);
        revealWait = null;
        hotkey?.Dispose();
        hotkey = null;
        base.OnHandleDestroyed(e);
    }

    protected override void WndProc(ref Message m)
    {
        // Handle the title-bar X and Alt+F4 even during a game-driven restore.
        // Leave WM_CLOSE from Task Manager, shutdown, Quit and updates alone.
        const int WM_SYSCOMMAND = 0x0112, SC_CLOSE = 0xF060;
        if (!quitting && m.Msg == WM_SYSCOMMAND && (m.WParam & 0xFFF0) == SC_CLOSE)
        {
            Hide();
            m.Result = 0;
            return;
        }
        if (m.Msg == GameHotkey.Message && hotkey?.HandleKey(m.WParam, m.LParam) == true) return;
        base.WndProc(ref m);
    }

    private readonly Dictionary<(string League, string Row), (long Until, Runeshapes.Quote Quote)> gemPrices = new();
    private string? rewardSummary;
    private readonly RuneshapeReader rewardReader = new();
    // Exchange history has a separate queue so background loading cannot
    // block price checks, Watchlist refreshes or the rate-limited gem queue.
    private readonly Worker rewardWorker = new();
    private Task<MarketResult?>? rewardLoad;
    private string? rewardLeague;
    private long rewardExpiry;

    private Task<MarketResult?> RewardRates(string league)
    {
        if (rewardLeague == league && rewardLoad != null &&
            (!rewardLoad.IsCompleted || Environment.TickCount64 < rewardExpiry)) return rewardLoad;
        rewardLeague = league;
        rewardExpiry = 0;
        return rewardLoad = LoadAsync();

        async Task<MarketResult?> LoadAsync()
        {
            try
            {
                var snapshot = await rewardWorker.SendAsync<MarketResult>(
                    new { action = "rewardMarket", preferred = league, period = "24h", game = "poe2" }, TimeSpan.FromSeconds(75));
                if (snapshot.GameId == "poe2" && snapshot.League == league && snapshot.Rows.Length > 0)
                {
                    if (rewardLeague == league)
                        rewardExpiry = Environment.TickCount64 + (snapshot.FailedHours > 0 ? 60000 : 300000);
                    return snapshot;
                }
            }
            catch (Exception e) { System.Diagnostics.Debug.WriteLine(e.Message); }
            return null;
        }
    }

    private readonly RewardPages rewardPages = new();

    private bool CanScrollRewards(nint target, int revision) =>
        !IsDisposed && game == "poe2" && rewardSummary != null && overlay.WatchingRewards &&
        overlay.ComparisonRevision == revision && GameHotkey.ForegroundGame() == target &&
        rewardPages.CanContinue(leagueName, revision, target, Environment.TickCount64);

    private async Task ContinueRewardsAsync(nint target, int revision)
    {
        // Hide only for the screenshot. Restore the previous ranking at its
        // dragged position while OCR runs, so another scroll can be queued.
        statusText = "Распознавание следующих наград…";
        overlay.HideForCapture();
        Task<string[]> read;
        try
        {
            await Task.Delay(50);
            if (IsDisposed || GameHotkey.ForegroundGame() != target) return;
            read = rewardReader.ReadAsync(target, _ => { });
        }
        finally
        {
            if (!IsDisposed) overlay.RestoreAfterScroll();
        }
        var page = await read;
        if (!CanScrollRewards(target, revision))
        {
            if (!IsDisposed) statusText = "Пауза. Нажмите клавиши оценки, чтобы продолжить.";
            return;
        }
        var rows = rewardPages.AppendScroll(page, leagueName, revision, target, Environment.TickCount64);
        if (rows == null)
        {
            statusText = "Новых предложений нет. Листайте дальше или закройте окно.";
            return;
        }
        tradeUrl = null;
        await PriceRewardsAsync(target, leagueName, rows, RewardRates(leagueName), false, revision);
    }

    private async Task ScanRewardsAsync(nint target)
    {
        overlay.HideForCapture();
        await Task.Delay(50);
        if (IsDisposed || GameHotkey.ForegroundGame() != target) return;
        string league = leagueName;
        if (string.IsNullOrWhiteSpace(league)) { statusText = "Сначала выберите лигу PoE 2."; return; }
        var prices = RewardRates(league);
        // Never merge a provisional read into pinned pages or select a winner.
        bool previewShown = false;
        string[] rows;
        try
        {
            rows = await rewardReader.ReadAsync(target, provisional =>
            {
                if (IsDisposed || game != "poe2" || leagueName != league ||
                    GameHotkey.ForegroundGame() != target || overlay.CombiningPages) return;
                var rates = prices.IsCompletedSuccessfully ? prices.Result : null;
                itemName = "Комбинации рун";
                itemIconName = matchedIconUrl = null;
                meta = "Проверка строк…";
                var rank = Runeshapes.Rank(provisional, rates?.Rows.Select(r => (r.Name, r.Chaos)) ?? [],
                    new Dictionary<string, Runeshapes.Quote?>(), false);
                rewardSummary = rank.Priced > 0 ? PriceArt.RewardText(rank.Text) : "Распознавание наград и загрузка курсов…";
                previewShown = true;
                overlay.Open(target, false);
                Render();
            });
        }
        finally { rewardSummary = null; meta = ""; }
        if (previewShown && !overlay.Visible)
        {
            // A dismissed preview must not reopen when the slower passes finish.
            rewardSummary = "";
            return;
        }
        if (game != "poe2" || leagueName != league) return;
        if (IsDisposed || GameHotkey.ForegroundGame() != target) return;
        bool emptyPage = rows.Length == 0;
        rows = rewardPages.Add(rows, overlay.CombiningPages, leagueName, overlay.ComparisonRevision, target, Environment.TickCount64);
        if (rows.Length == 0)
        {
            statusText = "Награды не распознаны. Откройте весь список. Для русского текста нужен пакет OCR Windows (русский).";
            return;
        }
        await PriceRewardsAsync(target, league, rows, prices, emptyPage);
    }

    private async Task PriceRewardsAsync(nint target, string league, string[] rows,
        Task<MarketResult?> prices, bool emptyPage, int? scrollRevision = null)
    {
        bool Current() => !IsDisposed && game == "poe2" && leagueName == league &&
            (scrollRevision == null || overlay.ComparisonRevision == scrollRevision);
        var quotes = new Dictionary<string, Runeshapes.Quote?>();
        var gems = rows.Where(Runeshapes.Gem).Distinct().ToArray();
        foreach (var key in gemPrices.Where(kv => kv.Value.Until <= Environment.TickCount64).Select(kv => kv.Key).ToArray())
            gemPrices.Remove(key);
        foreach (var row in gems)
            if (gemPrices.TryGetValue((league, row), out var cached)) quotes[row] = cached.Quote;
        MarketResult? rewardMarket = prices.IsCompletedSuccessfully ? prices.Result : null;
        void ShowRanking(bool done)
        {
            var rank = Runeshapes.Rank(rows, rewardMarket?.Rows.Select(r => (r.Name, r.Chaos)) ?? [], quotes, done);
            bool combined = rewardPages.Scans > 1;
            rewardSummary = PriceArt.RewardText(combined ? rank.Text.Replace("★ ЛУЧШЕЕ   ", "★ ЛУЧШЕЕ ИЗ ВИДИМЫХ   ") : rank.Text);
            if (emptyPage) rewardSummary = "Новых строк нет. Показаны предыдущие предложения.\n" + rewardSummary;
            meta = done
                ? $"Оценено {rank.Priced}/{rank.Detected} · {(combined ? $"сканов {rewardPages.Scans} · " : "на экране · ")}{(rank.Partial ? "не всё видно, сверьте" : "цены и курс за сутки")} · ex"
                : statusText;
            if (done)
            {
                statusText = overlay.CombiningPages
                    ? "Прокрутите список и подождите. Закройте для сброса."
                    : "Закрепите окно и прокрутите список в игре.";
                tradeUrl = TradeLink(rank.Url);
            }
            Render();
        }
        itemName = "Комбинации рун";
        itemIconName = matchedIconUrl = null;
        statusText = rewardMarket == null ? "Загрузка курсов…" : "Проверка предложений…";
        ShowRanking(false);
        if (scrollRevision == null) overlay.Open(target, false);
        Render();
        if (rewardMarket == null)
        {
            rewardMarket = await prices;
            if (!Current()) return;
            statusText = "Проверка предложений…";
            ShowRanking(false);
        }
        foreach (var row in gems)
        {
            if (!Current()) return;
            if (quotes.ContainsKey(row)) continue;
            for (int attempt = 0; attempt < 2; attempt++)
            {
                if (!Current()) return;
                statusText = $"Проверка камня {quotes.Count + 1} из {gems.Length}…";
                ShowRanking(false);
                try
                {
                    var quote = await worker.SendAsync<Runeshapes.Quote>(
                        new { action = "runeshapeGem", preferred = league, text = row, game = "poe2" }, TimeSpan.FromSeconds(45));
                    quotes[row] = quote;
                    gemPrices[(league, row)] = (Environment.TickCount64 + 120000, quote);
                    break;
                }
                catch (TradeException e) when (e.Code == "rate_limited")
                {
                    if (!Current()) return;
                    if (attempt != 0 || e.RetryAfterMs is not (> 0 and <= 30000))
                    {
                        ShowRanking(true);
                        statusText = "Лимит запросов. Часть цен недоступна.";
                        return;
                    }
                    var wait = (int)Math.Ceiling(e.RetryAfterMs.Value) + 250;
                    statusText = $"Лимит запросов. Повтор через {(wait + 999) / 1000} с…";
                    ShowRanking(false);
                    await Task.Delay(wait);
                }
                catch (Exception e) when (e is TradeException or IOException or TimeoutException)
                {
                    quotes[row] = null;
                    break;
                }
            }
        }
        if (Current()) ShowRanking(true);
    }

    private InventoryCheck? inventoryCheck;
    private void ClearPrice(bool capturing = false)
    {
        inventoryCheck = null;
        ResetCraft();
        if (!capturing) rewardPages.Reset();
        rewardSummary = null;
        copiedItem = itemName = itemIconName = matchedIconUrl = null;
        quickEstimate = null;
        awaitingSearch = previewEquipment = exchangeOnly = false;
        hasItem = false;
        meta = "";
        draft = null;
        currentFilters = [];
        filters.SetItems([]);
        exchange = null;
        typical = null;
        total = 0;
        tradeUrl = null;
        currentListings = [];
    }

    private Task CaptureAsync(nint game, Keys trigger, bool pad) => RunAsync(async () =>
    {
        statusText = "Копирование предмета из Path of Exile…";
        ClearPrice(capturing: true);
        Render();
        string? text;
        try
        {
            await overlay.Inventory.WaitForSelection(pad);
            if (IsDisposed || quitting) return;
            text = await GameHotkey.CopyItemAsync(game, trigger, this.game, preferences.AdvancedItemCopy == true,
                point =>
                {
                    copySent = true;
                    inventoryCheck = pad ? overlay.Inventory.BeginPadCheck(game) : overlay.Inventory.BeginCheck(game, point);
                });
            copySent = false;
            if (this.game == "poe2" && text is not null && Runeshapes.NeedsScan(text))
            {
                statusText = "Распознавание наград экспедиции…";
                await ScanRewardsAsync(game);
                return;
            }
        }
        catch (TimeoutException) when (pad && game == GameHotkey.ForegroundGame() && this.game == "poe2")
        {
            statusText = "Описание не скопировано. Выберите предмет крестовиной и снова нажмите оценку.";
            return;
        }
        catch (TimeoutException) when (game == GameHotkey.ForegroundGame() && this.game == "poe2")
        {
            statusText = "Распознавание наград экспедиции…";
            await ScanRewardsAsync(game);
            return;
        }
        finally
        {
            copySent = false;
            if (!IsDisposed && nextCapture == null && rewardSummary is null && GameHotkey.ForegroundGame() == game)
            {
                overlay.Open(game, preferences.NearCursor);
                Render();
            }
        }
        if (IsDisposed) return;
        if (text is null)
        {
            statusText = "Копирование отменено. Отпустите клавиши и повторите попытку.";
            return;
        }
        rewardPages.Reset();
        await CheckAsync(text, null);
    });

    private string CooldownMessage(int seconds)
    {
        string time = TradeCountdown.Format(seconds);
        string message = pendingPrice is null ? $"Торговля на паузе · {time}" : $"Лимит торговли · автопоиск через {time}";
        if (cachedPrice is not { } price) return message;
        long age = (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - price.At) / 1000;
        return age is >= 0 and < 300
            ? $"Из кэша · {price.Amount:G5} {CurrencyText.Short(price.Currency)} · {age} с назад · {message}"
            : message;
    }

    private async Task RunAsync(Func<Task> operation)
    {
        if (busy) return;
        if (CooldownSeconds == 0)
        {
            cooldownTimer.Stop();
            cooldownUntil = 0;
        }
        pendingPrice = null;
        cachedPrice = null;
        busy = true;
        SetControlsEnabled();
        try
        {
            await operation();
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            bool local = game == "poe2" && quickEstimate is not null;
            if (local) awaitingSearch = true;
            if (error is TradeException { Code: "rate_limited" } limited)
            {
                BeginCooldown(limited.RetryAfterMs is > 0 ? limited.RetryAfterMs.Value : 60_000, limited.RateSource);
                cachedPrice = local ? null : limited.Cached;
                // The engine parses the copied item before contacting the API and
                // retains it, so Search can retry even if the first lookup failed.
                if (copiedItem is not null) hasItem = true;
                statusText = "Пауза закончилась. Нажмите «Поиск».";
            }
            else if (local)
            {
                statusText = error is TradeException { Code: "not_searchable" }
                    ? "GGG не поддерживает поиск этой вещи. Показана предварительная оценка."
                    : "GGG не ответил. Показана предварительная оценка. Повторить можно кнопкой «Поиск».";
            }
            else
            {
                if (error is TradeException { Code: "not_searchable" } && copiedItem is not null)
                {
                    itemName = "Не удалось оценить предмет";
                    itemIconName = matchedIconUrl = null;
                    meta = "";
                }
                statusText = error.Message;
            }
        }
        finally
        {
            busy = false;
            if (nextCapture is { } next && !IsDisposed && !quitting)
            {
                nextCapture = null;
                if (GameHotkey.ForegroundGame() == next.Game)
                    _ = CaptureAsync(next.Game, next.Trigger, next.Pad);
            }
            if (!IsDisposed)
            {
                ApplyPendingGame();
                ApplyChangedPreset();
                SetControlsEnabled();
                Render();
                AutoCraft();
            }
        }
    }

    private void ApplyPendingGame()
    {
        if (pendingGame is { } next && !IsDisposed) _ = SelectGame(next);
    }

    private void SetControlsEnabled()
    {
        league.Enabled = paste.Enabled = !busy;
        filters.Enabled = !busy;
        currencyFilter.Enabled = sellersFilter.Enabled = !busy && CooldownSeconds == 0;
        search.Enabled = hasItem && !busy && CooldownSeconds == 0 && filters.HasValidMinimums;
        search.Text = CooldownSeconds > 0 ? TradeCountdown.Format(CooldownSeconds) : busy && hasItem ? "Поиск…" : exchange is not null ? "Обновить" : "Поиск";
        watch.Visible = draft != null && !busy && tradeUrl != null;
        open.Enabled = tradeUrl is not null && !busy;
    }

    /// <summary>Pushes the current state to the desktop page and the overlay.</summary>
    private void Render()
    {
        int seconds = CooldownSeconds;
        bool fromSnapshot = exchangeOnly && awaitingSearch;
        string message = seconds > 0 && !fromSnapshot ? CooldownMessage(seconds) : statusText;
        string title = itemName ?? (busy ? "Проверка цен…" : hasItem ? "Неизвестный предмет" : "Выберите предмет");
        hero.Show(title, rewardSummary is not null || (exchange is not null || awaitingSearch && meta.Length > 0) && seconds == 0 ? meta : message, typical, total, exchange is not null, quickEstimate, itemIconName, matchedIconUrl);
        int rowHeight = Math.Max(this.Px(112), hero.MeasuredHeight + this.Px(32));
        if (heroRow.Height != rowHeight) heroRow.Height = rowHeight;
        listings.Exchange = exchange is not null;
        listings.ExchangeUnit = exchange?.Unit ?? "chaos";
        pricesHeading.Text = !exchangeOnly && exchange is null ? "ПРЕДЛОЖЕНИЯ" : "КУРСЫ ОБМЕНА";
        properties.Visible = filters.HasProperties;
        properties.Selected = filters.PropertiesOpen;
        properties.Enabled = !busy;
        modifiersHeading.Text = exchange is null ? "СВОЙСТВА" : "ОБ ОБМЕНЕ";
        currencyFilter.Visible = sellersFilter.Visible = !exchangeOnly && exchange is null;
        open.Text = !fromSnapshot && exchange is null ? "Торговля ↗" : "Биржа ↗";
        open.AccessibleName = open.Text;
        listings.Preview = quickEstimate;
        listingHint.Text = currentListings.Any(listing => listing.Whisper is not null)
            ? "Клик по цене копирует сообщение." : quickEstimate is not null ? message : "";
        if (!ReferenceEquals(listings.Listings, currentListings)) listings.Listings = currentListings;
        listings.Placeholder = rewardSummary ?? (seconds > 0 && !fromSnapshot ? LimitExplanation : awaitingSearch ? quickEstimate?.Hint ?? "Нажмите «Поиск», чтобы обновить цены." : busy ? "Поиск…" : exchange is not null && exchange.Item.Id == exchange.Unit ? ReferenceText(exchange) : exchange is not null ? $"На бирже нет предложений за {UnitName(exchange.Unit)}. Попробуйте позже." : hasItem ? "Предложений нет. Снимите часть фильтров или выберите «Все валюты»."
            : "После оценки здесь появятся предложения.");
        if (overlay.Visible)
        {
            overlay.Present(new PriceView(itemName ?? "CHApoe Overlay", meta.Length > 0 ? meta : message, currentListings,
                currentFilters, typical, total, listingCurrency, busy, hasItem, tradeUrl, seconds, exchange is not null,
                exchange?.Unit ?? "chaos", ListingStatus, game, rewardSummary, seconds > 0 && !fromSnapshot ? LimitExplanation : null,
                Equipment: game == "poe2" && previewEquipment, Estimate: quickEstimate, AwaitingSearch: awaitingSearch, Snapshot: fromSnapshot, IconName: itemIconName, MatchedIconUrl: matchedIconUrl), message);
        }
    }

    private async Task SelectCurrencyAsync(string? id, string[]? selected = null, Dictionary<string, double>? minimums = null)
    {
        if (busy || listingCurrency == id) return;
        listingCurrency = id;
        RefreshCurrencyFilter();
        if (hasItem && !awaitingSearch) await RunAsync(() => CheckAsync(null, selected ?? filters.Selected, minimums ?? filters.Minimums));
        else Render();
    }

    private async Task LoadLeaguesAsync()
    {
        statusText = "Загрузка лиг…";
        Render();
        var data = await worker.SendAsync<LeagueResult>(new { action = game == "poe2" ? "localLeagues" : "leagues", preferred, game, refreshMarket = game == "poe2" });
        if (IsDisposed) return;
        SetLeagues(data.Leagues, data.Selected);
        ShowShortcutHint();
    }

    private static Uri? TradeLink(string? address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var url) &&
        url.Scheme == Uri.UriSchemeHttps && url.Host is "www.pathofexile.com" or "ru.pathofexile.com"
            ? url : null;

    private async Task CheckAsync(string? text, string[]? enabled, Dictionary<string, double>? minimums = null, bool retry = false, bool localOnly = false)
    {
        tradeUrl = null;
        draft = null;
        awaitingSearch = false;
        if (text is not null)
        {
            ResetCraft();
            quickEstimate = null;
            copiedItem = text;
            previewEquipment = exchangeOnly = false;
            hasItem = false;
            itemName = itemIconName = matchedIconUrl = null;
            filters.SetItems([]);
            currentFilters = [];
        }
        typical = null;
        exchange = null;
        total = 0;
        meta = "";
        currentListings = [];
        statusText = "Проверка цен и курсов…";
        Render();
        PriceResult result;
        try
        {
            waitingForPrice = true;
            worker.Interrupt(superseded: false);
            if (text is not null)
            {
                await ShowPreviewAsync(text);
                if (IsDisposed || quitting || nextCapture != null || awaitingSearch) return;
            }
            if (CooldownSeconds > 0)
            {
                if (game == "poe2") awaitingSearch = true;
                else pendingPrice = () => CheckAsync(null, enabled, minimums, retry: true);
                statusText = "Пауза закончилась. Нажмите «Поиск».";
                return;
            }
            if (localOnly)
            {
                awaitingSearch = true;
                statusText = "Новые фильтры применены. Нажмите «Поиск».";
                return;
            }
            // Include the copy on manual edits too. An offline preview has no
            // server-side search state to reuse, and the worker can restart.
            result = await worker.SendAsync<PriceResult>(new { action = "check", progress = true, preferred = craftLeague ?? preferred, text = copiedItem, enabled, minimums, currency = listingCurrency, game, status = ListingStatus, options = preferences.Options },
                progress: message => {
                    if (IsDisposed || nextCapture != null) return;
                    statusText = message.Length == 0 ? "Проверка объявлений…" : message + " · Проверка объявлений…";
                    Render();
                });
        }
        catch (TradeException error) when (game == "poe1" && !retry && error is { Code: "rate_limited", RetryAfterMs: > 0 })
        {
            // Legacy PoE 1 has no local estimate. Only it can replay once.
            // RunAsync drops this callback on a new check, league or game.
            pendingPrice = () => CheckAsync(null, enabled, minimums, retry: true);
            throw;
        }
        finally { waitingForPrice = false; }
        if (IsDisposed || nextCapture != null) return;
        SetLeagues(result.Leagues, result.Selected);
        draft = result.Watch;
        home.CheckedItem();
        hasItem = true;
        filters.SetItems(result.Filters);
        currentFilters = result.Filters;
        itemName = CurrencyText.Name(result.ItemName ?? "Оценка");
        itemIconName = result.IconName;
        matchedIconUrl = game == "poe2" && itemIconName != null && CurrencyText.IconUrl(itemIconName) == null &&
            result.MatchedIconUrl is { } icon && icon.StartsWith("https://web.poecdn.com/gen/image/", StringComparison.Ordinal) &&
            icon.EndsWith(".png", StringComparison.Ordinal) && ItemArtCache.Allowed(icon) ? icon : null;
        typical = result.Typical;
        exchange = result.Exchange;
        overlay.KeepPrice();
        overlay.Inventory.UpdateQuote(inventoryCheck, result);
        total = result.Total;
        currentListings = result.Listings;
        _ = CurrencyIcons.LoadAsync(pages.Worker, game, currentListings.Select(listing => listing.Currency).Distinct());
        tradeUrl = TradeLink(result.TradeUrl);
        if (exchange is not null)
        {
            meta = exchange.PerItemChaos is null ? $"Биржа · нет предложений за {UnitName(exchange.Unit)}"
                : exchange.Quantity > 1 && exchange.StackChaos is double stack
                    ? $"Стопка {exchange.Quantity} шт. ≈ {WindowTheme.ExchangeAmount(stack)} {CurrencyText.Short(exchange.Unit)}" : "Биржа · оптовые предложения";
            var checkedAt = DateTimeOffset.FromUnixTimeMilliseconds(exchange.UpdatedAt).ToLocalTime();
            statusText = $"Оптовых предложений на сайте: {result.Total} · {checkedAt:HH:mm} · кэш до 5 мин.";
            if (exchange.Item.Id == exchange.Unit) statusText = "Биржа · " + ReferenceText(exchange);
            filters.Placeholder = exchange.Item.Id == exchange.Unit ? ReferenceText(exchange)
                : $"Курсы оптового обмена на сайте торговли.\nПроверено в {checkedAt:HH:mm} · кэш до 5 мин.\nУ продавца может быть минимальный объём.\nЗаявки из игры здесь не учитываются.";
            return;
        }
        filters.Placeholder = filters.HasProperties ? "Нажмите ⚙, чтобы изменить фильтры." : "Здесь появятся свойства для сравнения.";
        string currency = GamePriceOverlay.CurrencyFilters.First(entry => entry.Id == listingCurrency).Short;
        string sellers = DesktopPreferences.ListingStatuses.First(entry => entry.Id == ListingStatus).Short;
        string title = result.Leagues.FirstOrDefault(entry => entry.Id == result.Selected)?.DisplayName ?? result.Selected;
        string scope = listingCurrency is null ? $"{title} · {sellers}" : $"{title} · {sellers} · {currency}";
        meta = result.Total == 0 ? $"{scope} · ничего не найдено" : $"{scope} · найдено {result.Total:N0}";
        statusText = result.Total == 0
            ? filters.HasProperties ? "Нет совпадений. Измените фильтры ⚙ и нажмите «Поиск»." : $"Нет совпадений в {scope}. Снимите фильтры или выберите «Все валюты»."
            : $"Показано {result.Listings.Length} из {result.Total:N0} · от дешёвых к дорогим · {scope}";
        if (result.TierFallback || result.MissingTiers || result.TierEmpty || result.TierInferred)
        {
            string warning = TierWarning(result.TierFallback, result.MissingTiers, result.TierEmpty, result.TierInferred) + " · ";
            meta = warning + meta;
            statusText = warning + statusText;
        }
        if (result.SkippedRolls > 0)
        {
            string warning = $"Не учтено свойств: {result.SkippedRolls} · ";
            meta = warning + meta;
            statusText = warning + statusText;
        }
    }

    private void CopyWhisper(Listing listing)
    {
        if (listing.Whisper is null) return;
        try
        {
            Clipboard.SetText(listing.Whisper);
            listingHint.Text = $"Сообщение для {listing.AccountName} скопировано. Вставьте в чат игры.";
        }
        catch (System.Runtime.InteropServices.ExternalException)
        {
            listingHint.Text = "Буфер обмена занят. Повторите попытку.";
        }
    }

    private async Task LoadTickerAsync()
    {
        if (game != "poe2" || craftLeague == null || tickerPending || quitting) return;
        if (busy) { tickerTimer.Interval = 2500; return; }
        string leagueId = craftLeague;
        tickerPending = true;
        try
        {
            var data = await worker.SendAsync<TickerResult>(new { action = "ticker", game,
                preferred = leagueId, refreshMarket = CooldownSeconds == 0 });
            if (quitting || IsDisposed || game != "poe2" || craftLeague != leagueId) return;
            var quote = data.Ticker?.League == leagueId ? data.Ticker : null;
            sideRates.ShowRates(quote);
            overlay.UpdateRates(quote);
            // Give the existing asynchronous snapshot refresh a second pass.
            tickerTimer.Interval = tickerTimer.Interval < 3000 ? 5000 : quote == null ? 60_000 : 5 * 60_000;
        }
        catch (Exception ex) when (ex is IOException or TradeException or TimeoutException or InvalidOperationException)
        {
            if (!IsDisposed) tickerTimer.Interval = 60_000;
        }
        finally { tickerPending = false; }
    }

    private void SetLeagues(League[] available, string? selected)
    {
        if (craftLeague != selected || game != "poe2")
        {
            ResetCraft(clearHistory: true);
            sideRates.Visible = game == "poe2";
            sideRates.ShowRates(null);
            overlay.UpdateRates(null);
            tickerTimer.Stop();
            if (game == "poe2" && selected != null)
            {
                tickerTimer.Interval = 400;
                tickerTimer.Start();
            }
        }
        if (quickEstimate?.League is { } scope && scope != selected) quickEstimate = null;
        craftLeague = selected;
        pages.SetLeagues(available, selected);
        overlay.SetLeagues(available, selected);
        var current = available.FirstOrDefault(entry => entry.Id == selected);
        leagueName = current?.Text ?? selected ?? "";
        home.SelectScope(game, selected, current?.DisplayName ?? leagueName);
        league.Text = current is null ? "Лига ▾" : $"{current.DisplayName}  ▾";
        var items = leagueMenu.Items.OfType<ToolStripMenuItem>().ToArray();
        if (!items.Select(item => (item.Tag as League)?.Id).SequenceEqual(available.Select(entry => (string?)entry.Id)))
        {
            while (leagueMenu.Items.Count > 0) leagueMenu.Items[0].Dispose();
            foreach (var entry in available)
            {
                var option = new ToolStripMenuItem(entry.DisplayName) { Tag = entry };
                option.Click += async (_, _) => await SelectLeague(entry);
                leagueMenu.Items.Add(option);
            }
            items = leagueMenu.Items.OfType<ToolStripMenuItem>().ToArray();
        }
        foreach (var item in items) item.Checked = (item.Tag as League)?.Id == selected;
    }

    private static string? ReadLeague(string game)
    {
        try
        {
            string path = LeaguePath(game);
            if (File.Exists(path)) return File.ReadAllText(path).Trim() is { Length: > 0 } saved ? saved : null;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        return null;
    }

    private static string UnitName(string unit) => unit == "exalted" ? "сферы возвышения" : unit == "chaos" ? "сферы хаоса" : unit;

    private static string ReferenceText(ExchangeQuote quote) => quote.Unit == "exalted"
        ? "Базовая валюта — сфера возвышения (1 возв.)."
        : "Базовая валюта — сфера хаоса (1 хаос).";

    /// <summary>
    /// Switches price checks between Path of Exile 1 and 2. The worker keeps a
    /// separate client per game, so this only changes which one is asked.
    /// </summary>
    private async Task SelectGame(string next)
    {
        if (next is not ("poe1" or "poe2")) return;
        // Keep in-flight results and an open watchlist editor in their original scope.
        // Only the most recent choice matters when they finish.
        pendingGame = next == game ? null : next;
        if (pendingGame is null || busy || home.Editing) return;
        pendingGame = null;
        try { SavePreferences(preferences with { Game = next }); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { preferences = preferences with { Game = next }; }
        // The Settings page edits its own copy of the preferences; keep it current
        // so a later change there does not switch the game back.
        pages.SyncStartup(preferences);
        game = next;
        CurrencyIcons.SelectGame(game);
        RefreshGameButtons();
        pages.SyncGame(game);
        RefreshSellersFilter();
        preferred = ReadLeague(game);
        // Never submit a copied item or its filters to the other game's API.
        ClearPrice();
        listingCurrency = null;
        RefreshCurrencyFilter();
        SetLeagues([], null);
        await RunAsync(LoadLeaguesAsync);
    }

    private async Task SelectLeague(League entry)
    {
        if (busy) return;
        if (rewardSummary is not null) ClearPrice();
        ResetCraft();
        preferred = entry.Id;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(settingsPath)!);
            File.WriteAllText(settingsPath, entry.Id);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        SetLeagues(pages.Available, entry.Id);
        if (game == "poe2" && hasItem && copiedItem is not null) await RunAsync(() => CheckAsync(copiedItem, null));
        else if (hasItem && !awaitingSearch) await RunAsync(() => CheckAsync(null, !filters.HasFilters ? null : filters.Selected, filters.Minimums));
    }

    private void Reveal()
    {
        overlay.Hide();
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        BringToFront();
        Activate();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!quitting && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
        }
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            CurrencyIcons.Changed -= RefreshCurrencyFilter;
            if (pages is not null) pages.Updates.Changed -= OnUpdatesChanged;
            WindowTheme.ThemeChanged -= OnThemeChanged;
            currencyMenu.Dispose();
            sellersMenu.Dispose();
            tickerTimer.Dispose();
            gameWatch.Dispose();
            tradeWatcher.Dispose();
            cooldownTimer.Dispose();
            tray?.Dispose();
            menu.Dispose();
            leagueMenu.Dispose();
            home?.Dispose();
            news.Dispose();
            pages?.Dispose();
            overlay?.Dispose();
            rewardReader.Dispose();
            rewardWorker.Dispose();
            worker.Dispose();
        }
        base.Dispose(disposing);
    }
}
