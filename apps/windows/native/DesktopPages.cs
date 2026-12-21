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

    private readonly Toggle startup = new() { AccessibleName = "Запускать вместе с Windows" };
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
        SetTradeStatus($"Загрузка сообщений о сделках в {DesktopPreferences.GameName(game)}…", WindowTheme.Dim);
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
        tradesTitle.Text = $"Сделки · {name}" + (selectedLeague is null ? "" : $" · {League.LabelFor(selectedLeague)}");
        if (leagueTitle is not null) leagueTitle.Text = $"Лига · {name}";
        if (statusTitle is not null) statusTitle.Text = $"Продавцы · {name}";
        trades.Placeholder = $"Нет новых сообщений. Запустите {name} и обновите список.";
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
        var reload = new FlatButton(ButtonKind.Primary, "Обновить");
        var page = Page(tradesTitle, "Последние сообщения о сделках из журнала выбранной игры.", out _, reload);
        page.Add(Fill(trades, new Padding(10, 6, 6, 6)), SizeType.Percent, 100);
        tradeStatus.Text = "Здесь кнопки копируют команду. На вкладке «Сделки» в оверлее они отправляют её в чат.";
        page.Add(tradeStatus);
        trades.Placeholder = "Нет новых сообщений. Запустите Path of Exile и обновите список.";
        reload.Click += async (_, _) => await LoadTradesAsync();
        trades.CommandChosen += (trade, command, label) =>
        {
            try
            {
                Clipboard.SetText(command);
                SetTradeStatus($"Скопировано «{command}». В игре нажмите Enter, Ctrl+V, Enter.", WindowTheme.UpText);
            }
            catch (System.Runtime.InteropServices.ExternalException)
            {
                SetTradeStatus("Буфер обмена занят. Попробуйте ещё раз.", WindowTheme.Down);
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
            SetTradeStatus(result.Length == 0 ? "Нет новых сообщений о сделках."
                : "Здесь кнопки копируют команду. На вкладке «Сделки» в оверлее они отправляют её в чат.", WindowTheme.Dim);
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
        var page = Page("Настройки", "Изменения вступают в силу сразу.", out _);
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
        var reset = new FlatButton(ButtonKind.Ghost, "Сбросить");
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
        ShowShortcut();
        var plus = Ui.Label("+", WindowTheme.Sans(10f), WindowTheme.Faint);
        plus.Anchor = AnchorStyles.None;
        plus.Margin = new Padding(0, 0, 8, 0);
        stack.Add(Ui.Section("Клавиши оценки",
            "Наведите указатель на предмет в активном окне Path of Exile и нажмите сочетание. " +
            $"ExileWorth скопирует предмет один раз. По умолчанию используется {Shortcut.Default}. При совпадении с командой игры выберите другое сочетание.",
            Ui.Row(modifier, plus, key, reset),
            Ui.Label("Ctrl + Alt + E открывает закреплённый оверлей. Если сочетание занято обычной оценкой, используйте Alt + Shift + E. Ctrl + Shift + Пробел скрывает и возвращает оверлей.", WindowTheme.Sans(9), WindowTheme.Secondary, wrap: true)));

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
        var addReply = new FlatButton(ButtonKind.Secondary, "+ Добавить ответ");
        void BuildReplies()
        {
            repliesList.SuspendLayout();
            while (repliesList.Controls.Count > 0) repliesList.Controls[0].Dispose();
            repliesList.RowStyles.Clear();
            for (int index = 0; index < replies.Count; index++)
            {
                int position = index;
                var field = new TextField("Текст ответа") { Width = 420, Margin = new Padding(0, 0, 8, 0) };
                field.Input.Text = replies[position];
                field.Input.MaxLength = 120;
                field.Input.TextChanged += (_, _) =>
                {
                    replies[position] = field.Input.Text;
                    replyDebounce.Stop();
                    replyDebounce.Start();
                };
                var remove = new FlatButton(ButtonKind.Ghost, "Удалить") { AccessibleName = $"Удалить ответ {position + 1}" };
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
        var repliesLabel = Ui.Label("Быстрые ответы", WindowTheme.Sans(9.5f), WindowTheme.Body);
        repliesLabel.Margin = new Padding(0, 14, 0, 2);
        var repliesHint = Ui.Label("Кнопка «Ответ» открывает список. Одно нажатие отправляет одно сообщение.",
            WindowTheme.Sans(8.5f), WindowTheme.Dim, wrap: true);
        repliesHint.Margin = new Padding(0, 0, 0, 8);
        var thanksLabel = Ui.Label("Кнопка «Спасибо»", WindowTheme.Sans(9.5f), WindowTheme.Body);
        thanksLabel.Margin = new Padding(0, 0, 0, 6);
        stack.Add(Ui.Section("Ответы при торговле",
            "Здесь можно изменить, добавить или удалить ответы для вкладки «Сделки» и оверлея. По умолчанию сообщения на английском.",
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
        stack.Add(Ui.Section("Цвет акцента",
            "Цвет кнопок, вкладок и выделения в приложении и оверлее. Логотип ExileWorth остаётся красным.",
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
        stack.Add(Ui.Section("Игра",
            "Все вкладки следуют за активной игрой. Здесь можно переключиться вручную. Для каждой игры сохраняются своя лига и фильтр продавцов.",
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
        var sellers = Ui.Section("Продавцы",
            "При личной торговле продавец может не ответить. При мгновенном выкупе предмет можно купить по указанной цене.",
            statusChips);
        statusTitle = SectionTitle(sellers);
        stack.Add(sellers);

        // League, for the chosen game.
        var leagues = Ui.Section("Лига",
            "Цены берутся из публичных объявлений выбранной лиги. Новые лиги появляются на сайте торговли и здесь автоматически. Частные лиги требуют входа в аккаунт и недоступны в ExileWorth.",
            leagueChips);
        leagueTitle = SectionTitle(leagues);
        stack.Add(leagues);
        leagueChips.WrapContents = true;
        leagueChips.MaximumSize = new Size(700, 0);

        // Overlay.
        var nearCursor = new Toggle { Checked = current.NearCursor, AccessibleName = "Открывать оверлей у указателя" };
        nearCursor.CheckedChanged += (_, _) => Apply(current with { NearCursor = nearCursor.Checked });
        var tradePopup = new Toggle { Checked = current.OpensTradesOnWhisper, AccessibleName = "Открывать «Сделки» при отправке и получении запросов" };
        tradePopup.CheckedChanged += (_, _) => Apply(current with { TradePopup = tradePopup.Checked });
        stack.Add(Ui.Section("Игровой оверлей", null,
            SwitchRow(nearCursor, "Открывать у указателя", "Если отключено, панель открывается в правом верхнем углу игры."),
            SwitchRow(tradePopup, "Открывать «Сделки» при отправке и получении запросов",
                "Панель с кнопками приглашения, обмена и ответа появляется справа вверху и остаётся открытой до закрытия вручную. " +
                "Перетащите панель, чтобы сохранить новое положение."),
            Ui.Label("Игра остаётся активной. При переходе в другое приложение оверлей скрывается. " +
                "Перемещайте его за верхнюю панель.", WindowTheme.Sans(8.5f), WindowTheme.Dim, wrap: true)));

        // Startup.
        startup.Checked = Startup.IsEnabled();
        startup.CheckedChanged += (_, _) =>
        {
            if (syncingStartup) return;
            try
            {
                Startup.SetEnabled(startup.Checked);
                Apply(current with { StartupPromptAnswered = true });
                ShowFeedback(startup.Checked ? "При входе в Windows ExileWorth запустится в трее." : "Автозапуск отключён.");
            }
            catch (Exception error) when (error is UnauthorizedAccessException or System.Security.SecurityException or IOException)
            {
                syncingStartup = true;
                try { startup.Checked = !startup.Checked; }
                finally { syncingStartup = false; }
                ShowFeedback("Windows не разрешила изменить настройки автозапуска.", error: true);
            }
        };
        var steamCopy = new FlatButton(ButtonKind.Secondary, "Скопировать параметр запуска Steam");
        steamCopy.Click += (_, _) =>
        {
            try
            {
                string launcher = Path.Combine(AppContext.BaseDirectory, "ExileWorthSteam.exe");
                if (!File.Exists(launcher))
                {
                    ShowFeedback("Распакуйте архив ExileWorth целиком, включая ExileWorthSteam.exe.", error: true);
                    return;
                }
                Clipboard.SetText($"\"{launcher}\" %command%");
                ShowFeedback("Скопировано. Вставьте в свойствах игры в Steam, в поле «Параметры запуска». После перемещения программы скопируйте заново.");
            }
            catch (System.Runtime.InteropServices.ExternalException)
            {
                ShowFeedback("Windows запретила копирование. Попробуйте ещё раз.", error: true);
            }
        };
        stack.Add(Ui.Section("Автозапуск", null,
            SwitchRow(startup, "Запускать вместе с Windows", "При входе в Windows приложение запускается в трее. При запуске PoE 1 или PoE 2 открывается главное окно."),
            Ui.Label("Для запуска вместе с игрой откройте в Steam свойства Path of Exile или Path of Exile 2. " +
                "Вставьте скопированную строку в «Параметры запуска». По кнопке «Играть» откроется и ExileWorth. " +
                "Запуск с Windows можно отключить.", WindowTheme.Sans(8.5f), WindowTheme.Dim, wrap: true),
            steamCopy));

        var advancedCopy = new Toggle { Checked = current.AdvancedItemCopy == true, AccessibleName = "Копировать подробное описание" };
        advancedCopy.CheckedChanged += (_, _) => Apply(current with { AdvancedItemCopy = advancedCopy.Checked });
        stack.Add(Ui.Section("Копирование предмета",
            "Обычное копирование использует Ctrl + C. Если подробное описание закрепляет подсказку, измените клавишу её закрепления в игре или включите обычное копирование.",
            SwitchRow(advancedCopy, "Копировать подробное описание",
                "Ctrl + Alt + C копирует расширенные сведения о свойствах. Если Alt закрепляет подсказки в игре, подсказка останется на экране.")));

        // Updates.
        var updateText = Ui.Label("", WindowTheme.Sans(9.5f), WindowTheme.Body, wrap: true);
        updateText.Margin = new Padding(0, 0, 0, 8);
        var updateNow = new FlatButton(ButtonKind.Primary, "Обновить") { Visible = false };
        var checkNow = new FlatButton(ButtonKind.Secondary, "Проверить");
        var releaseNotes = new FlatButton(ButtonKind.Ghost, "Релизы оригинала ↗");
        var autoCheck = new Toggle { Checked = current.ChecksForUpdates, AccessibleName = "Автоматически проверять версию оригинала" };
        void ShowUpdates()
        {
            updateText.Text = Updates.Describe();
            var available = Updates.Available;
            updateNow.Visible = available is not null;
            updateNow.Text = available is null ? "Обновить" : $"Обновить до {available.Version}";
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
        stack.Add(Ui.Section("Обновления",
            $"Установлена русская сборка ExileWorth {Program.Version}. Проверка показывает версию оригинального проекта на GitHub. " +
            "Установка английских обновлений из приложения отключена, чтобы сохранить русскую версию.",
            updateText, Ui.Row(updateNow, checkNow, releaseNotes),
            SwitchRow(autoCheck, "Автоматически проверять версию оригинала",
                "Приложение запрашивает версию для Windows на GitHub при запуске, при открытии из трея и каждые 15 минут. Данные аккаунта не передаются.", topMargin: 12)));

        // Data.
        var folder = new FlatButton(ButtonKind.Secondary, "Открыть папку настроек");
        folder.Click += (_, _) =>
        {
            string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vaaluation");
            Directory.CreateDirectory(path);
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
        };
        stack.Add(Ui.Section("Данные",
            "Настройки хранятся на компьютере. Цены загружаются через API торговли. Журнал чата обрабатывается локально. Русская сборка не отправляет статистику использования.",
            folder));
        var github = new FlatButton(ButtonKind.Secondary, "GitHub ↗");
        var issue = new FlatButton(ButtonKind.Ghost, "Сообщить об ошибке ↗");
        github.Click += (_, _) => Process.Start(new ProcessStartInfo(RepositoryUrl) { UseShellExecute = true });
        issue.Click += (_, _) => Process.Start(new ProcessStartInfo($"{RepositoryUrl}/issues/new/choose") { UseShellExecute = true });
        stack.Add(Ui.Section("Справка", $"ExileWorth {Program.Version} · русская сборка для Windows. Ссылки ведут на страницу оригинала.",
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

    private void Apply(DesktopPreferences next, Action? then = null)
    {
        if (next == current) { then?.Invoke(); return; }
        try
        {
            save(next);
            bool shortcutChanged = next.Shortcut != current.Shortcut;
            current = next;
            ShowFeedback(shortcutChanged ? $"Сохранено. Для оценки нажмите {next.Shortcut} в активном окне Path of Exile." : "Сохранено.");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            ShowFeedback("Не удалось сохранить настройки.", error: true);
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
                var chip = new FlatButton(ButtonKind.Chip, entry.DisplayName) { Tag = entry, Margin = new Padding(0, 0, 6, 6) };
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
