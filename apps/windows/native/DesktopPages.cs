using System.Diagnostics;
using Microsoft.Win32;

namespace ExileWorth.Windows;

internal sealed class DesktopPages : IDisposable
{
    private const string RepositoryUrl = "https://github.com/wild-butterfly/ExileWorth";

    private readonly Worker tradeWorker = new();
    private readonly Func<string?> preferred;
    private readonly Func<DesktopPreferences> settings;
    private readonly Func<League, Task> selectLeague;
    private readonly Func<string, Task> selectGame;
    private readonly Func<string, Task> selectStatus;
    private readonly Action<DesktopPreferences> save;
    private DesktopPreferences current;

    // Currency: every exchange item, priced from completed trades.
    private readonly MarketPage market;

    // Trades.
    public event Action<string, bool, bool> Handled
    {
        add => trades.Handled += value;
        remove => trades.Handled -= value;
    }
    private readonly TradeView trades = new(compact: false) { Dock = DockStyle.Fill };
    private readonly Label tradeStatus = Ui.Label("", WindowTheme.Sans(9f), WindowTheme.Dim);
    private bool loadingTrades;

    // Settings.
    private readonly FlowLayoutPanel leagueChips = Ui.Row();
    private readonly FlowLayoutPanel gameChips = Ui.Row();
    private readonly FlowLayoutPanel statusChips = Ui.Row();
    private readonly Label feedback = Ui.Label("", WindowTheme.Sans(9f), WindowTheme.UpText);
    private readonly Label tradesTitle = Ui.Label("", WindowTheme.Display(18f), WindowTheme.Foreground);
    private Label? leagueTitle;
    private Label? statusTitle;
    private string? selectedLeague;
    public string? SelectedLeague => selectedLeague;
    /// <summary>
    /// The game every page shows. Currency, Trades and the per-game settings follow it, so the two games'
    /// leagues, prices and trades never mix.
    /// </summary>
    private string game;

    private readonly Toggle startup = new() { AccessibleName = "Start with Windows" };
    private bool syncingStartup;

    /// <summary>
    /// Follows a game switch made anywhere (the Price Check header, the overlay strip or Settings): every
    /// page shows the new game right away, with nothing of the other game left on screen.
    /// </summary>
    public void SyncGame(string gameId)
    {
        foreach (var chip in gameChips.Controls.OfType<FlatButton>()) chip.Selected = Equals(chip.Tag, gameId);
        if (game == gameId) return;
        game = gameId;
        selectedLeague = null;
        ShowGameLabels();
        SyncStatus(gameId, settings().StatusFor(gameId));
        market.GameChanged();
        trades.Trades = [];
        SetTradeStatus($"Reading {DesktopPreferences.GameName(game)} trade whispers…", WindowTheme.Dim);
        if (Trades.Parent is not null) _ = LoadTradesAsync();
    }

    /// <summary>Marks the chosen seller filter after a change on the Price Check page or the overlay.</summary>
    public void SyncStatus(string gameId, string status)
    {
        if (gameId != game) return;
        foreach (var chip in statusChips.Controls.OfType<FlatButton>()) chip.Selected = Equals(chip.Tag, status);
    }

    private void ShowGameLabels()
    {
        string name = DesktopPreferences.GameName(game);
        tradesTitle.Text = $"Trades · {name}" + (selectedLeague is null ? "" : $" · {selectedLeague}");
        if (leagueTitle is not null) leagueTitle.Text = $"Trade league · {name}";
        if (statusTitle is not null) statusTitle.Text = $"Sellers · {name}";
        trades.Placeholder = $"No recent {name} trade whispers. Start {name} and refresh.";
    }

    /// <summary>Reflects a change made elsewhere (the first-run banner, the game or sellers) without re-saving.</summary>
    public void SyncStartup(DesktopPreferences updated)
    {
        current = updated;
        syncingStartup = true;
        try { startup.Checked = Startup.IsEnabled(); }
        finally { syncingStartup = false; }
    }

    public Worker Worker { get; } = new();
    public UpdateService Updates { get; }
    /// <summary>The user chose to install the available update; the window downloads it and restarts.</summary>
    public event Action? UpdateRequested;
    public Control Settings { get; }
    public Control Currency { get; }
    public Control Trades { get; }
    public League[] Available { get; private set; } = [];

    public DesktopPages(DesktopPreferences preferences, Action<DesktopPreferences> save,
        Func<string?> preferred, Func<League, Task> selectLeague, Func<DesktopPreferences> settings,
        Func<string, Task> selectGame, Func<string, Task> selectStatus)
    {
        current = preferences;
        game = preferences.GameId;
        this.save = save;
        this.preferred = preferred;
        this.selectLeague = selectLeague;
        this.selectGame = selectGame;
        this.selectStatus = selectStatus;
        this.settings = settings;
        // The Currency page shows the chosen game's market: GGG publishes completed-trade history for each
        // game separately, so PoE 2 shows PoE 2 prices in Exalted Orbs and PoE 1 its own in Chaos Orbs.
        Currency = market = new MarketPage(() => game, () => selectedLeague ?? preferred());
        Trades = BuildTrades();
        Updates = new UpdateService(Worker, () => current.ChecksForUpdates);
        Settings = BuildSettings();
        ShowGameLabels();
    }

    // ── Shared page frame ────────────────────────────────────────────────

    private static TableLayoutPanel Page(string title, string subtitle, out Label subtitleLabel, params Control[] actions) =>
        Page(Ui.Label(title, WindowTheme.Display(18f), WindowTheme.Foreground), subtitle, out subtitleLabel, actions);

    private static TableLayoutPanel Page(Label titleLabel, string subtitle, out Label subtitleLabel, params Control[] actions)
    {
        var page = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 1, BackColor = WindowTheme.Background,
            Padding = new Padding(24, 20, 24, 20),
        };
        page.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        var top = new TableLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 2, Margin = new Padding(0, 0, 0, 14) };
        top.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        top.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        var titles = Ui.Stack();
        titles.Add(titleLabel).Margin = Padding.Empty;
        subtitleLabel = titles.Add(Ui.Label(subtitle, WindowTheme.Sans(9f), WindowTheme.Muted));
        top.Controls.Add(titles, 0, 0);
        var row = Ui.Row(actions);
        row.Anchor = AnchorStyles.Right;
        top.Controls.Add(row, 1, 0);
        page.Add(top);
        return page;
    }

    private static Card Fill(Control content, Padding? padding = null)
    {
        var card = new Card { Dock = DockStyle.Fill, Padding = padding ?? new Padding(12), Margin = new Padding(0, 0, 0, 10) };
        card.Controls.Add(content);
        return card;
    }

    // ── Currency ─────────────────────────────────────────────────────────

    public void CurrencyShown() => market.Shown();

    // ── Trades ───────────────────────────────────────────────────────────

    private Control BuildTrades()
    {
        var reload = new FlatButton(ButtonKind.Primary, "Refresh");
        var page = Page(tradesTitle, "Recent trade whispers from the chosen game's chat log. Each game shows only its own.", out _, reload);
        page.Add(Fill(trades, new Padding(10, 6, 6, 6)), SizeType.Percent, 100);
        tradeStatus.Text = "Buttons here copy the chat command. The in-game overlay's Trades tab types it for you.";
        page.Add(tradeStatus);
        trades.Placeholder = "No recent trade whispers. Start Path of Exile and refresh.";
        reload.Click += async (_, _) => await LoadTradesAsync();
        trades.CommandChosen += (trade, command, label) =>
        {
            try
            {
                Clipboard.SetText(command);
                SetTradeStatus($"Copied “{command}”. In game: Enter, Ctrl+V, Enter.", WindowTheme.UpText);
            }
            catch (System.Runtime.InteropServices.ExternalException)
            {
                SetTradeStatus("The clipboard is busy. Try again.", WindowTheme.Down);
            }
        };
        return page;
    }

    public void TradesShown() => _ = LoadTradesAsync();

    private void SetTradeStatus(string text, Color color)
    {
        tradeStatus.Text = text;
        tradeStatus.ForeColor = color;
    }

    private async Task LoadTradesAsync()
    {
        if (loadingTrades) return;
        loadingTrades = true;
        // Only the chosen game's log: PoE 1 and PoE 2 trades never share the list.
        string requested = game;
        string? leagueId = selectedLeague;
        bool Changed() => requested != game || leagueId != selectedLeague;
        try
        {
            var result = await TradeLog.ReadAsync(tradeWorker, GameHotkey.FindClientLog(requested), settings().Thanks,
                settings().Replies, requested, leagueId);
            if (Trades.IsDisposed || Changed()) return;
            trades.Trades = result;
            SetTradeStatus(result.Length == 0 ? "No recent trade whispers."
                : "Buttons here copy the chat command. The in-game overlay's Trades tab types it for you.", WindowTheme.Dim);
        }
        catch (Exception error)
        {
            if (!Trades.IsDisposed && !Changed()) SetTradeStatus(error.Message, WindowTheme.Muted);
        }
        finally
        {
            loadingTrades = false;
            if (Changed() && !Trades.IsDisposed && Trades.Parent is not null) _ = LoadTradesAsync();
        }
    }

    // ── Settings ─────────────────────────────────────────────────────────

    private Control BuildSettings()
    {
        var page = Page("Settings", "Changes apply immediately.", out _);
        var scroller = new Panel { Dock = DockStyle.Fill, AutoScroll = true, Margin = Padding.Empty };
        var stack = Ui.Stack();
        stack.Dock = DockStyle.Top;
        stack.MaximumSize = new Size(760, 0);
        stack.Padding = new Padding(0, 0, 12, 0);

        // Shortcut.
        var modifier = new FlatButton(ButtonKind.Secondary);
        var key = new FlatButton(ButtonKind.Secondary);
        var modifierMenu = WindowTheme.Menu();
        var keyMenu = WindowTheme.Menu();
        keyMenu.MaximumSize = new Size(0, 420);
        var reset = new FlatButton(ButtonKind.Ghost, "Reset to default");
        var easyShortcut = new Shortcut(1, Keys.D);
        var easy = new FlatButton(ButtonKind.Secondary, "Use Alt + D");
        void ShowShortcut()
        {
            modifier.Text = $"{Shortcut.FormatModifiers(current.Shortcut.Modifiers)}  ▾";
            key.Text = $"{current.Shortcut.Key}  ▾";
            foreach (ToolStripMenuItem item in modifierMenu.Items)
            {
                item.Checked = Equals(item.Tag, current.Shortcut.Modifiers);
                item.Enabled = Shortcut.IsAllowed((uint)item.Tag!, current.Shortcut.Key);
            }
            foreach (ToolStripMenuItem item in keyMenu.Items)
            {
                item.Checked = Equals(item.Tag, current.Shortcut.Key);
                item.Enabled = Shortcut.IsAllowed(current.Shortcut.Modifiers, (Keys)item.Tag!);
            }
            reset.Enabled = current.Shortcut != Shortcut.Default;
            easy.Visible = current.Shortcut != easyShortcut;
        }
        foreach (uint option in Shortcut.ModifierOptions)
            modifierMenu.Items.Add(new ToolStripMenuItem(Shortcut.FormatModifiers(option), null,
                (_, _) => Apply(current with { Shortcut = current.Shortcut with { Modifiers = option } }, ShowShortcut)) { Tag = option });
        foreach (Keys option in Shortcut.KeyOptions)
            keyMenu.Items.Add(new ToolStripMenuItem(option.ToString(), null,
                (_, _) => Apply(current with { Shortcut = current.Shortcut with { Key = option } }, ShowShortcut)) { Tag = option });
        modifier.Click += (_, _) => modifierMenu.Show(modifier, new Point(0, modifier.Height + 4));
        key.Click += (_, _) => keyMenu.Show(key, new Point(0, key.Height + 4));
        reset.Click += (_, _) => Apply(current with { Shortcut = Shortcut.Default }, ShowShortcut);
        easy.Click += (_, _) => Apply(current with { Shortcut = easyShortcut }, ShowShortcut);
        ShowShortcut();
        var plus = Ui.Label("+", WindowTheme.Sans(10f), WindowTheme.Faint);
        plus.Anchor = AnchorStyles.None;
        plus.Margin = new Padding(0, 0, 8, 0);
        stack.Add(Ui.Section("Price-check shortcut",
            "Press it while hovering an item in Path of Exile. It only works while the game is in front, " +
            "and ExileWorth copies the item once. Alt + D is the easiest to press; if the game pins its item tooltip " +
            "when you use it, move Path of Exile's Pin Popups binding off Alt or choose Ctrl + Shift.",
            Ui.Row(modifier, plus, key, easy, reset)));

        // Trade replies.
        var thanksField = new TextField(DesktopPreferences.DefaultThanks) { Width = 420 };
        thanksField.Input.Text = current.ThanksMessage ?? "";
        thanksField.Input.MaxLength = 120;
        var debounce = new System.Windows.Forms.Timer { Interval = 600 };
        debounce.Tick += (_, _) =>
        {
            debounce.Stop();
            Apply(current with { ThanksMessage = thanksField.Input.Text.Trim() is { Length: > 0 } text ? text : null });
        };
        thanksField.Input.TextChanged += (_, _) => { debounce.Stop(); debounce.Start(); };
        var repliesList = Ui.Stack();
        repliesList.Dock = DockStyle.Top;
        var replies = current.Replies.ToList();
        var replyDebounce = new System.Windows.Forms.Timer { Interval = 600 };
        void SaveReplies() => Apply(current with
        {
            QuickReplies = replies.Select(reply => reply.Trim()).Where(reply => reply.Length > 0).ToArray(),
        });
        replyDebounce.Tick += (_, _) => { replyDebounce.Stop(); SaveReplies(); };
        var addReply = new FlatButton(ButtonKind.Secondary, "+ Add reply");
        void BuildReplies()
        {
            repliesList.SuspendLayout();
            while (repliesList.Controls.Count > 0) repliesList.Controls[0].Dispose();
            repliesList.RowStyles.Clear();
            for (int index = 0; index < replies.Count; index++)
            {
                int position = index;
                var field = new TextField("Reply text") { Width = 420, Margin = new Padding(0, 0, 8, 0) };
                field.Input.Text = replies[position];
                field.Input.MaxLength = 120;
                field.Input.TextChanged += (_, _) =>
                {
                    replies[position] = field.Input.Text;
                    replyDebounce.Stop();
                    replyDebounce.Start();
                };
                var remove = new FlatButton(ButtonKind.Ghost, "Remove") { AccessibleName = $"Remove reply {position + 1}" };
                // Rebuild after the click returns: disposing a button in its own Click is unsafe.
                remove.Click += (_, _) => repliesList.BeginInvoke(() =>
                {
                    replies.RemoveAt(position);
                    SaveReplies();
                    BuildReplies();
                });
                var row = Ui.Row(field, remove);
                row.Margin = new Padding(0, 0, 0, 6);
                repliesList.Add(row);
            }
            repliesList.ResumeLayout();
            addReply.Enabled = replies.Count < 8;
        }
        addReply.Click += (_, _) => repliesList.BeginInvoke(() =>
        {
            replies.Add("Hi, are you still interested?");
            SaveReplies();
            BuildReplies();
        });
        BuildReplies();
        var repliesLabel = Ui.Label("Quick replies", WindowTheme.Sans(9.5f), WindowTheme.Body);
        repliesLabel.Margin = new Padding(0, 14, 0, 2);
        var repliesHint = Ui.Label("Shown under Reply on each trade whisper. One press sends one message.",
            WindowTheme.Sans(8.5f), WindowTheme.Dim, wrap: true);
        repliesHint.Margin = new Padding(0, 0, 0, 8);
        var thanksLabel = Ui.Label("Thanks button", WindowTheme.Sans(9.5f), WindowTheme.Body);
        thanksLabel.Margin = new Padding(0, 0, 0, 6);
        stack.Add(Ui.Section("Trade replies",
            "Edit, add, or remove replies used in the desktop Trades tab and the in-game overlay.",
            thanksLabel, thanksField, repliesLabel, repliesHint, repliesList, addReply));

        // Accent colour.
        var swatches = Ui.Row();
        swatches.WrapContents = true;
        swatches.MaximumSize = new Size(700, 0);
        foreach (var theme in WindowTheme.Themes)
        {
            var chip = new FlatButton(ButtonKind.Chip, theme.Label)
            {
                Tag = theme.Id, Icon = WindowTheme.Swatch(theme.Accent, 16),
                Selected = theme.Id == WindowTheme.ThemeName, Margin = new Padding(0, 0, 6, 6),
            };
            chip.Click += (_, _) =>
            {
                Apply(current with { Theme = theme.Id });
                foreach (var other in swatches.Controls.OfType<FlatButton>()) other.Selected = Equals(other.Tag, theme.Id);
            };
            swatches.Controls.Add(chip);
        }
        stack.Add(Ui.Section("Accent colour",
            "Tints buttons, tabs and highlights in this window and the in-game overlay. The ExileWorth mark stays red.",
            swatches));

        // Game.
        foreach (string game in new[] { "poe1", "poe2" })
        {
            var chip = new FlatButton(ButtonKind.Chip, DesktopPreferences.GameName(game))
            {
                Tag = game, Selected = game == current.GameId, Margin = new Padding(0, 0, 6, 6),
                AccessibleName = DesktopPreferences.GameName(game),
            };
            chip.Click += async (_, _) =>
            {
                await selectGame(game);
                foreach (var other in gameChips.Controls.OfType<FlatButton>()) other.Selected = Equals(other.Tag, settings().GameId);
            };
            gameChips.Controls.Add(chip);
        }
        stack.Add(Ui.Section("Game",
            "All pages follow the game you bring to the front. You can also switch here. Each game remembers its own league and sellers.",
            gameChips));

        // Sellers, for the chosen game.
        foreach (var (label, id, _) in DesktopPreferences.ListingStatuses)
        {
            var chip = new FlatButton(ButtonKind.Chip, label)
            {
                Tag = id, Selected = id == current.StatusFor(game), Margin = new Padding(0, 0, 6, 6), AccessibleName = label,
            };
            chip.Click += async (_, _) =>
            {
                await selectStatus(id);
                SyncStatus(game, settings().StatusFor(game));
            };
            statusChips.Controls.Add(chip);
        }
        var sellers = Ui.Section("Sellers",
            "Which listings price checks count. In Person prices can be bait from sellers who never answer; Instant Buyout listings can be bought at the price shown.",
            statusChips);
        statusTitle = SectionTitle(sellers);
        stack.Add(sellers);

        // League, for the chosen game.
        var leagues = Ui.Section("Trade league",
            "Prices come from this league's public trade listings. Leagues load from the trade site, so a new league appears here as soon as it opens, with no update needed. Private leagues need a sign-in, which ExileWorth deliberately does not ask for.",
            leagueChips);
        leagueTitle = SectionTitle(leagues);
        stack.Add(leagues);
        leagueChips.WrapContents = true;
        leagueChips.MaximumSize = new Size(700, 0);

        // Overlay.
        var nearCursor = new Toggle { Checked = current.NearCursor, AccessibleName = "Open the overlay next to the cursor" };
        nearCursor.CheckedChanged += (_, _) => Apply(current with { NearCursor = nearCursor.Checked });
        var tradePopup = new Toggle { Checked = current.OpensTradesOnWhisper, AccessibleName = "Open Trades for sent and received requests" };
        tradePopup.CheckedChanged += (_, _) => Apply(current with { TradePopup = tradePopup.Checked });
        stack.Add(Ui.Section("In-game overlay", null,
            SwitchRow(nearCursor, "Open next to the cursor", "Otherwise the panel opens in the top-right corner of the game's screen."),
            SwitchRow(tradePopup, "Open Trades for sent and received requests",
                "The Trades panel opens in the top-right corner with invite, trade and reply buttons, and stays open until you close it, " +
                "even when you click in the game. Drag it once and it keeps that spot."),
            Ui.Label("The overlay never takes focus from the game, and hides itself when you switch to another app. " +
                "Drag its top bar to move it.", WindowTheme.Sans(8.5f), WindowTheme.Dim, wrap: true)));

        // Startup.
        startup.Checked = Startup.IsEnabled();
        startup.CheckedChanged += (_, _) =>
        {
            if (syncingStartup) return;
            try
            {
                Startup.SetEnabled(startup.Checked);
                Apply(current with { StartupPromptAnswered = true });
                ShowFeedback(startup.Checked ? "ExileWorth will start in the tray when you sign in." : "Start with Windows turned off.");
            }
            catch (Exception error) when (error is UnauthorizedAccessException or System.Security.SecurityException or IOException)
            {
                syncingStartup = true;
                try { startup.Checked = !startup.Checked; }
                finally { syncingStartup = false; }
                ShowFeedback("Windows did not allow changing the startup setting.", error: true);
            }
        };
        var steamCopy = new FlatButton(ButtonKind.Secondary, "Copy Steam launch option");
        steamCopy.Click += (_, _) =>
        {
            try
            {
                Clipboard.SetText(SteamLaunchOption(Application.ExecutablePath));
                ShowFeedback("Copied. Paste in Steam → Properties → Launch Options for each game. Copy again if you move ExileWorth.");
            }
            catch (System.Runtime.InteropServices.ExternalException)
            {
                ShowFeedback("Windows did not allow copying. Try again.", error: true);
            }
        };
        stack.Add(Ui.Section("Startup", null,
            SwitchRow(startup, "Start with Windows", "Opens quietly in the notification area when you sign in, so the shortcut is ready whenever Path of Exile is in front."),
            Ui.Label("Start with the game instead (Steam): copy this launch option and paste it in Steam under Path of Exile " +
                "(or Path of Exile 2) → Properties → Launch Options. Pressing Play then opens ExileWorth too, and you can turn " +
                "Start with Windows off.", WindowTheme.Sans(8.5f), WindowTheme.Dim, wrap: true),
            steamCopy));

        var advancedCopy = new Toggle { Checked = current.AdvancedItemCopy == true, AccessibleName = "Use advanced item copy" };
        advancedCopy.CheckedChanged += (_, _) => Apply(current with { AdvancedItemCopy = advancedCopy.Checked });
        stack.Add(Ui.Section("Item copy",
            "Standard copy uses Ctrl + C. The default shortcut is Alt + D; if the game pins its tooltip, change its Pin Popups binding or choose another shortcut.",
            SwitchRow(advancedCopy, "Use advanced item copy",
                "Uses Ctrl + Alt + C for extra modifier details. This may pin the game’s tooltip if Pin Popups uses Alt.")));

        // Updates.
        var updateText = Ui.Label("", WindowTheme.Sans(9.5f), WindowTheme.Body, wrap: true);
        updateText.Margin = new Padding(0, 0, 0, 8);
        var updateNow = new FlatButton(ButtonKind.Primary, "Update now") { Visible = false };
        var checkNow = new FlatButton(ButtonKind.Secondary, "Check now");
        var releaseNotes = new FlatButton(ButtonKind.Ghost, "Release notes ↗");
        var autoCheck = new Toggle { Checked = current.ChecksForUpdates, AccessibleName = "Check for updates automatically" };
        void ShowUpdates()
        {
            updateText.Text = Updates.Describe();
            var available = Updates.Available;
            updateNow.Visible = available is not null;
            updateNow.Text = available is null ? "Update now" : $"Update to {available.Version}";
            updateNow.AccessibleName = updateNow.Text;
            updateNow.Enabled = !Updates.Installing;
            checkNow.Enabled = !Updates.Checking && !Updates.Installing;
        }
        Updates.Changed += ShowUpdates;
        updateNow.Click += (_, _) => UpdateRequested?.Invoke();
        checkNow.Click += async (_, _) => await Updates.CheckAsync(manual: true);
        releaseNotes.Click += (_, _) => Process.Start(new ProcessStartInfo(
            Updates.Available?.PageUrl ?? Updates.Status?.Latest?.PageUrl ?? UpdateService.ReleasesPage) { UseShellExecute = true });
        autoCheck.CheckedChanged += (_, _) =>
        {
            Apply(current with { UpdateChecks = autoCheck.Checked });
            if (autoCheck.Checked) _ = Updates.CheckAsync(manual: false);
            ShowUpdates();
        };
        ShowUpdates();
        stack.Add(Ui.Section("Updates",
            $"You have ExileWorth {Program.Version}. Updates come from ExileWorth's GitHub releases. ExileWorth checks each download " +
            "against the checksum GitHub publishes, replaces its own files, and restarts. Your settings stay.",
            updateText, Ui.Row(updateNow, checkNow, releaseNotes),
            SwitchRow(autoCheck, "Check for updates automatically",
                "Asks GitHub for the newest Windows release on startup, when reopened from the tray and every 15 minutes, and tells you when one is ready. No account or personal data is sent.", topMargin: 12)));

        // Data.
        var folder = new FlatButton(ButtonKind.Secondary, "Open settings folder");
        folder.Click += (_, _) =>
        {
            string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vaaluation");
            Directory.CreateDirectory(path);
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
        };
        var usageCount = new Toggle { Checked = current.SharesUsageCount, AccessibleName = "Count me as an ExileWorth user" };
        usageCount.CheckedChanged += (_, _) => Apply(current with { UsageCount = usageCount.Checked });
        stack.Add(Ui.Section("Data",
            "Settings are stored on this PC only. ExileWorth reads the public trade API and your game's chat log; neither is uploaded.",
            folder,
            SwitchRow(usageCount, "Count me as an ExileWorth user",
                "While ExileWorth is open, it sends an anonymous count every ten minutes: a random id, Windows, which game and the app " +
                "version. Nothing else, no IP address is kept, and it helps show how many people use the app.", topMargin: 12)));
        var github = new FlatButton(ButtonKind.Secondary, "GitHub ↗");
        var issue = new FlatButton(ButtonKind.Ghost, "Report an issue ↗");
        github.Click += (_, _) => Process.Start(new ProcessStartInfo(RepositoryUrl) { UseShellExecute = true });
        issue.Click += (_, _) => Process.Start(new ProcessStartInfo($"{RepositoryUrl}/issues/new/choose") { UseShellExecute = true });
        stack.Add(Ui.Section("Help", $"ExileWorth {Program.Version} for Path of Exile on Windows.",
            Ui.Row(github, issue)));

        feedback.Margin = new Padding(2, 4, 0, 0);
        stack.Add(feedback);

        scroller.Controls.Add(stack);
        page.Add(scroller, SizeType.Percent, 100);
        return page;
    }

    /// <summary>The bold title a <see cref="Ui.Section"/> starts with, so it can follow the game.</summary>
    private static Label? SectionTitle(Control section) =>
        section.Controls.OfType<Control>().SelectMany(child => child.Controls.OfType<Label>()).FirstOrDefault();

    private static Control SwitchRow(Toggle toggle, string title, string detail, int topMargin = 0)
    {
        var row = new TableLayoutPanel { AutoSize = true, ColumnCount = 2, Margin = new Padding(0, topMargin, 0, 6), Dock = DockStyle.Top };
        row.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        toggle.Margin = new Padding(0, 2, 12, 0);
        row.Controls.Add(toggle, 0, 0);
        row.SetRowSpan(toggle, 2);
        var label = Ui.Label(title, WindowTheme.Sans(9.5f), WindowTheme.Body);
        label.Margin = Padding.Empty;
        label.Cursor = Cursors.Hand;
        label.Click += (_, _) => toggle.Checked = !toggle.Checked;
        row.Controls.Add(label, 1, 0);
        row.Controls.Add(Ui.Label(detail, WindowTheme.Sans(8.5f), WindowTheme.Dim, wrap: true), 1, 1);
        return row;
    }

    /// <summary>
    /// The Steam launch option that opens ExileWorth with the game: Steam runs it through cmd, which starts
    /// ExileWorth in the tray without waiting for it and then runs the game (<c>%command%</c>). When
    /// ExileWorth is already open, the second copy exits silently (<see cref="Program.WithGameArgument"/>).
    /// </summary>
    internal static string SteamLaunchOption(string exePath) => $"cmd /d /v:off /c start \"\" \"{exePath}\" --tray {Program.WithGameArgument} & %command%";

    private void Apply(DesktopPreferences next, Action? then = null)
    {
        if (next == current) { then?.Invoke(); return; }
        try
        {
            save(next);
            bool shortcutChanged = next.Shortcut != current.Shortcut;
            current = next;
            ShowFeedback(shortcutChanged ? $"Saved. Price check: {next.Shortcut} while Path of Exile is in front." : "Saved.");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            ShowFeedback("Could not save your settings.", error: true);
        }
        then?.Invoke();
    }

    private void ShowFeedback(string text, bool error = false)
    {
        feedback.Text = text;
        feedback.ForeColor = error ? WindowTheme.Down : WindowTheme.UpText;
    }

    // ── League ───────────────────────────────────────────────────────────

    public void SetLeagues(League[] available, string? selected)
    {
        Available = available;
        // Rebuild only when the leagues change: a chip's own click lands here,
        // and disposing the button inside its Click handler is unsafe.
        var existing = leagueChips.Controls.OfType<FlatButton>().ToArray();
        if (!existing.Select(chip => (chip.Tag as League)?.Id).SequenceEqual(available.Select(entry => (string?)entry.Id)))
        {
            leagueChips.SuspendLayout();
            while (leagueChips.Controls.Count > 0) leagueChips.Controls[0].Dispose();
            foreach (var entry in available)
            {
                var chip = new FlatButton(ButtonKind.Chip, entry.Text) { Tag = entry, Margin = new Padding(0, 0, 6, 6) };
                chip.Click += async (_, _) => await selectLeague(entry);
                leagueChips.Controls.Add(chip);
            }
            leagueChips.ResumeLayout();
            existing = leagueChips.Controls.OfType<FlatButton>().ToArray();
        }
        foreach (var chip in existing) chip.Selected = (chip.Tag as League)?.Id == selected;

        if (selectedLeague == selected) return;
        selectedLeague = selected;
        ShowGameLabels();
        trades.Trades = [];
        if (Trades.Parent is not null) _ = LoadTradesAsync();
        // An empty list while the other game's leagues load is not a choice.
        if (selected is null) return;
        market.LeagueChanged();
    }

    public void Dispose()
    {
        Updates.Dispose();
        Worker.Dispose();
        tradeWorker.Dispose();
        Settings.Dispose();
        Currency.Dispose();
        Trades.Dispose();
    }
}
