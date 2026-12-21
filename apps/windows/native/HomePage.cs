using System.Diagnostics;
using System.Globalization;

namespace ExileWorth.Windows;

internal sealed class HomePage : Panel
{
    private readonly Worker worker;
    private readonly HomeData data = HomeData.Load();
    public readonly AreaClock Clock = new();
    private readonly FlatButton poe1 = new(ButtonKind.Chip, "PoE 1");
    private readonly FlatButton poe2 = new(ButtonKind.Chip, "PoE 2");
    private readonly FlatButton leagueButton = new(ButtonKind.Secondary, "Лига ▾");
    private readonly FlatButton add = new(ButtonKind.Primary, "+ Добавить");
    private readonly Label message = Detail("");
    private readonly TableLayoutPanel rows = Ui.Stack();
    private readonly MapTimes maps = new();
    private readonly Label mapTime = Ui.Label("", WindowTheme.Sans(10, FontStyle.Bold), WindowTheme.Body);
    private readonly Label areaTotal = Detail("");
    private readonly Label otherTotal = Detail("");
    private readonly HomeBanner banner;
    private readonly Label[] metrics = [Value(), Value(), Value()];
    private readonly TableLayoutPanel stats = new() { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3 };
    private readonly Label ready = Detail("Время в игре и число оценок появятся здесь автоматически.");
    private readonly Label date = Detail("");
    private readonly TableLayoutPanel columns = new() { Dock = DockStyle.Top, AutoSize = true, Margin = Padding.Empty };
    private readonly Card watchCard, areaCard;
    private string game = "poe1";
    private string? league;
    private List<WatchItem> items = [];
    private bool pending, editing, dirty;
    public bool Editing => editing;
    public event Action? EditorClosed;
    private long next, lastSave, nextNotificationCheck;
    private bool notificationsOff;
    private static bool NotificationsDisabled()
    {
        try
        {
            return Microsoft.Win32.Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\PushNotifications",
                "ToastEnabled", null) is 0;
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException or System.Security.SecurityException) { return false; }
    }
    private readonly Dictionary<string, long> attempts = [];
    private readonly Queue<(WatchItem Item, string League, string Link)> alerts = new();
    private WatchAlert? popup;
    private readonly Func<bool> available;
    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    private static Label Detail(string text) => Ui.Label(text, WindowTheme.Sans(9), WindowTheme.Secondary, true);
    private static Label Value() => Ui.Label("", WindowTheme.Display(14), WindowTheme.Foreground);
    private static string Time(double seconds) => seconds switch
    {
        <= 0 => "0 мин", < 60 => "<1 мин", < 3600 => $"{(int)seconds / 60} мин",
        _ => $"{(int)seconds / 3600} ч {(int)seconds / 60 % 60} мин"
    };

    private static TableLayoutPanel Pair(Control left, Control right)
    {
        var panel = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 2, Margin = Padding.Empty };
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        right.Anchor = AnchorStyles.Right;
        panel.Controls.Add(left, 0, 0);
        panel.Controls.Add(right, 1, 0);
        return panel;
    }

    public HomePage(Worker worker, Func<string, Task> select, ContextMenuStrip menu,
        Func<bool> available, Card announcement)
    {
        this.worker = worker;
        this.available = available;
        AutoScroll = true;
        BackColor = WindowTheme.Background;
        var stack = Ui.Stack(this.Px(18));
        stack.Dock = DockStyle.Top;
        var title = Ui.Label("Главная", WindowTheme.Display(18), WindowTheme.Foreground);
        stack.Add(Pair(title, Ui.Row(poe1, poe2, leagueButton))).Margin = new Padding(0, 0, 0, 12);
        poe1.Click += async (_, _) => await select("poe1");
        poe2.Click += async (_, _) => await select("poe2");
        leagueButton.Click += (_, _) => menu.Show(leagueButton, new Point(0, leagueButton.Height));
        banner = stack.Add(new HomeBanner(data, Save));
        stack.Add(announcement);
        string[] labels = ["В игре", "Оценок", "Локаций"];
        string[] icons = ["◷", "◇", "⌖"];
        for (int i = 0; i < labels.Length; i++)
        {
            stats.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f / labels.Length));
            var group = Ui.Stack();
            group.Add(Detail(labels[i]));
            group.Add(metrics[i]);
            var icon = Ui.Label(icons[i], WindowTheme.Display(17), WindowTheme.AccentSoftText);
            icon.Anchor = AnchorStyles.Left;
            stats.Controls.Add(Ui.Row(icon, group), i, 0);
        }
        stack.Add(Section("Сегодня", date, ready, stats));
        add.Click += (_, _) => Edit(null);
        rows.Dock = maps.Dock = DockStyle.Top;
        var standard = new FlatButton(ButtonKind.Chip, "5 мин");
        var fast = new FlatButton(ButtonKind.Chip, "1 мин");
        var pacing = Detail("Поиски обновляются по очереди. Нагрузка и лимиты запросов могут задержать проверку.");
        void ShowMode()
        {
            standard.Selected = !data.FastWatch;
            fast.Selected = pacing.Visible = data.FastWatch;
        }
        void SetMode(bool enabled)
        {
            data.FastWatch = enabled;
            ShowMode();
            Save();
        }
        standard.Click += (_, _) => SetMode(false);
        fast.Click += (_, _) => SetMode(true);
        ShowMode();
        var sound = new FlatButton(ButtonKind.Chip);
        void UpdateSound()
        {
            sound.Selected = data.WatchSound;
            sound.AccessibleName = sound.Text = data.WatchSound ? "Звук вкл." : "Звук выкл.";
        }
        sound.Click += (_, _) => { data.WatchSound = !data.WatchSound; UpdateSound(); Save(); };
        UpdateSound();
        var interval = Detail("Проверка");
        interval.Anchor = AnchorStyles.Left;
        interval.Margin = new Padding(0, 0, this.Px(8), 0);
        sound.Margin = Padding.Empty;
        var preferences = Pair(Ui.Row(interval, standard, fast), sound);
        preferences.Margin = new Padding(0, 0, 0, this.Px(6));
        watchCard = Section("Наблюдение", add, preferences, pacing, message, rows);
        message.Visible = false;
        message.TextChanged += (_, _) => message.Visible = message.Text.Length > 0;
        areaCard = Section("Время по картам", mapTime, maps, Pair(areaTotal, otherTotal));
        // WinForms measures percentage columns before wrapping child labels.
        // Reserve space for the empty state, then grow to the measured contents.
        watchCard.MinimumSize = areaCard.MinimumSize = new Size(0, this.Px(154));
        watchCard.SizeChanged += (_, _) => FitLabels(watchCard);
        areaCard.SizeChanged += (_, _) => FitLabels(areaCard);
        columns.Layout += (_, _) =>
        {
            int height = Math.Max(watchCard.Bottom, areaCard.Bottom) + this.Px(12);
            if (columns.MinimumSize.Height != height) columns.MinimumSize = new Size(0, height);
        };
        stack.Add(columns);
        stack.Add(Detail("Активность за сегодня во всех лигах · Наблюдение в выбранной лиге"));
        Controls.Add(stack);
        Resize += (_, _) => ArrangeCards();
        ArrangeCards();
        CurrencyIcons.Changed += ImagesChanged;
    }

    private static Card Section(string title, Control action, params Control[] body)
    {
        var card = new Card { Dock = DockStyle.Top, AutoSize = true };
        var content = Ui.Stack();
        content.Dock = DockStyle.Top;
        var heading = Ui.Label(title, WindowTheme.Sans(10.5f, FontStyle.Bold), WindowTheme.Foreground);
        heading.Anchor = AnchorStyles.Left;
        content.Add(Pair(heading, action)).Margin = new Padding(0, 0, 0, 10);
        foreach (var control in body) content.Add(control);
        card.Controls.Add(content);
        return card;
    }

    private void FitLabels(Card card)
    {
        int width = card.ClientSize.Width - card.Padding.Horizontal - this.Px(10);
        if (width < this.Px(160)) return;
        void Fit(Control parent)
        {
            foreach (Control control in parent.Controls)
            {
                if (control is Label label && label.MaximumSize.Width != 0)
                {
                    int max = label.Cursor == Cursors.Hand ? this.Px(140) : width;
                    if (label.MaximumSize.Width != max) label.MaximumSize = new Size(max, 0);
                }
                else if (control.HasChildren) Fit(control);
            }
        }
        Fit(card);
    }

    private void ArrangeCards()
    {
        bool wide = ClientSize.Width >= this.Px(720);
        if (columns.Controls.Count != 0 && wide == (columns.ColumnCount == 2)) return;
        columns.SuspendLayout();
        columns.Controls.Clear();
        columns.ColumnStyles.Clear();
        columns.RowStyles.Clear();
        columns.RowCount = wide ? 1 : 2;
        columns.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        if (!wide) columns.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        columns.ColumnCount = wide ? 2 : 1;
        columns.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, wide ? 58 : 100));
        if (wide) columns.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 42));
        watchCard.Margin = new Padding(0, 0, wide ? 12 : 0, 12);
        columns.Controls.Add(watchCard, 0, 0);
        columns.Controls.Add(areaCard, wide ? 1 : 0, wide ? 0 : 1);
        columns.ResumeLayout();
    }

    public void SelectScope(string gameId, string? selected, string name)
    {
        poe1.Selected = gameId == "poe1";
        poe2.Selected = gameId == "poe2";
        leagueButton.Text = (selected == null ? "Лига" : name) + " ▾";
        leagueButton.AccessibleName = leagueButton.Text;
        if (game == gameId && league == selected && rows.Controls.Count > 0) return;
        game = gameId;
        league = selected;
        string scope = game + "/" + selected;
        if (!data.Lists.TryGetValue(scope, out items!)) data.Lists[scope] = items = [];
        message.Text = "";
        RenderList();
        UpdateStats();
    }

    private void Save()
    {
        dirty = !data.Save();
        if (dirty) message.Text = "Не удалось сохранить данные. Проверьте права на запись в папку.";
        lastSave = Now;
    }

    public void CheckedItem() { data.Today(game).Checks++; Save(); }
    public void Handled(string key, bool incoming, bool done) { data.Handled(game, key, incoming, done); Save(); }

    public void Poll()
    {
        dirty |= Clock.Tick(data);
        if (Now >= nextNotificationCheck && items.Any(i => i.Target > 0))
        {
            nextNotificationCheck = Now + 5000;
            bool disabled = NotificationsDisabled();
            if (disabled != notificationsOff)
            {
                notificationsOff = disabled;
                if (!disabled) { data.HideAlertReminder = false; Save(); }
                RenderList();
            }
        }
        if (dirty && Now - lastSave >= 30000) Save();
        if (Visible && Parent != null) UpdateStats();
        if (pending || editing || league == null || Now < next || !available()) return;
        long Last(WatchItem i) => Math.Max(i.Checked, attempts.GetValueOrDefault(i.Url));
        long now = Now;
        var due = items.Where(i => WatchTiming.Due(now, Last(i), data.FastWatch)).MinBy(Last);
        if (due != null) _ = RefreshItem(due, true);
    }

    private static void ClearRows(TableLayoutPanel panel)
    {
        while (panel.Controls.Count > 0) panel.Controls[0].Dispose();
        panel.RowStyles.Clear();
    }

    private static bool IsVisit(string name) => name is not ("Other areas" or "Loading")
        && !name.Contains("hideout", StringComparison.OrdinalIgnoreCase)
        && !name.Contains("убежище", StringComparison.OrdinalIgnoreCase) && name != "Загрузка";

    private static string AreaName(string name) => name switch
    {
        "Other areas" => "Другие локации",
        "Loading" => "Загрузка",
        _ => name,
    };


    public void UpdateStats()
    {
        var day = data.Today(game);
        date.Text = day.Day.ToString("dddd, d MMMM", CultureInfo.GetCultureInfo("ru-RU"));
        banner.RefreshActivity(game, Clock);
        double time = day.Areas.Values.Sum();
        bool hasActivity = time > 0 || day.Checks > 0;
        ready.Visible = !hasActivity;
        stats.Visible = hasActivity;
        metrics[0].Text = Time(time);
        metrics[1].Text = day.Checks.ToString();
        foreach (var label in ages) label.Text = Age((WatchItem)label.Tag!);
        var visits = day.Areas.Where(pair => IsVisit(pair.Key)).ToArray();
        metrics[2].Text = visits.Length.ToString();
        double namedTime = visits.Sum(pair => pair.Value);
        double otherTime = day.Areas.Where(pair => !IsVisit(pair.Key)).Sum(pair => pair.Value);
        mapTime.Text = time > 0 ? Time(time) : "";
        areaTotal.Text = namedTime > 0 ? $"Карты  {Time(namedTime)}" : "";
        otherTotal.Text = otherTime > 0 ? $"Прочее  {Time(otherTime)}" : "";
        maps.UpdateAreas(game, day.Day, day.Areas);
    }

    private sealed class MapTimes : ScrollList
    {
        private (string Game, DateTime Day) scope;
        private KeyValuePair<string, double>[] entries = [];
        protected override int Count => entries.Length;
        protected override int RowHeight => this.Px(42);

        public MapTimes()
        {
            AccessibleName = "Время на картах по убыванию";
            Placeholder = "Войдите в локацию в активном окне игры, чтобы начать отсчёт.";
            Margin = Padding.Empty;
        }

        public void UpdateAreas(string game, DateTime day, Dictionary<string, double> areas)
        {
            Height = RowHeight * (areas.Count == 0 ? 2 : Math.Min(5, areas.Count));
            if (scope != (game, day))
            {
                scope = (game, day);
                Reset();
            }
            else if (Count == areas.Count && entries.All(e => areas.TryGetValue(e.Key, out double value) && e.Value == value))
                return;
            entries = areas.OrderByDescending(e => e.Value).ThenBy(e => e.Key).ToArray();
            AccessibleDescription = string.Join(", ", entries.Select(e => $"{AreaName(e.Key)} {Time(e.Value)}"));
            Invalidate();
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            // Keep Home still while scrolling a long history.
            if (ContentHeight > Height && e is HandledMouseEventArgs wheel) wheel.Handled = true;
            base.OnMouseWheel(e);
        }

        protected override void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered)
        {
            int width = bounds.Width - this.Px(4);
            if (width < this.Px(60)) return;
            var (name, seconds) = entries[index];
            bool visit = IsVisit(name);
            var duration = Time(seconds);
            var font = WindowTheme.Sans(9, FontStyle.Bold);
            int right = TextRenderer.MeasureText(duration, font).Width;
            var line = new Rectangle(0, bounds.Top, width, this.Px(23));
            WindowTheme.Text(g, duration, font, line, visit ? WindowTheme.AccentSoftText : WindowTheme.Secondary,
                TextFormatFlags.Right | TextFormatFlags.VerticalCenter);
            line.Width = Math.Max(1, width - right - this.Px(6));
            WindowTheme.Text(g, AreaName(name), WindowTheme.Sans(9.5f), line, hovered ? WindowTheme.Foreground : WindowTheme.Body);
            var track = new Rectangle(0, bounds.Top + this.Px(27), width, this.Px(5));
            WindowTheme.FillRounded(g, track, track.Height / 2, WindowTheme.BorderStrong);
            if (seconds <= 0) return;
            track.Width = Math.Clamp((int)Math.Round(width * seconds / entries[0].Value), track.Height, width);
            WindowTheme.FillRounded(g, track, track.Height / 2, visit ? WindowTheme.Accent : WindowTheme.Muted);
        }
    }

    private readonly List<Label> ages = [];
    private readonly List<PictureBox> pictures = [];
    private void ImagesChanged()
    {
        foreach (var picture in pictures)
            if (picture.Tag is WatchItem item)
                picture.Image = CurrencyIcons.GetUrl(item.Icon) ?? CurrencyIcons.Get(item.Name);
            else if (picture.Tag is string id)
                picture.Image = CurrencyIcons.Get(id);
    }
    private static string Age(WatchItem item) =>
        WatchTiming.AutoLabel(item.Checked, item.AutoChecked) ??
        (Now - item.Checked < 60000 ? "Проверено только что" : $"Проверено {Time((Now - item.Checked) / 1000)} назад");

    private static void AddSellers(FlatButton button, Func<string, Task> change)
    {
        var menu = WindowTheme.Menu();
        button.Disposed += (_, _) => menu.Dispose();
        foreach (var (_, id, label) in DesktopPreferences.ListingStatuses)
        {
            var option = new ToolStripMenuItem(label) { Tag = id };
            option.Click += async (_, _) => { if (!option.Checked) await change(id); };
            menu.Items.Add(option);
        }
        button.Click += (_, _) =>
        {
            foreach (ToolStripMenuItem option in menu.Items)
                option.Checked = Equals(button.Tag, option.Tag);
            menu.Show(button, new Point(0, button.Height + 3));
        };
    }

    private static void SelectSeller(FlatButton button, WatchItem item)
    {
        var label = DesktopPreferences.ListingStatuses.FirstOrDefault(entry => entry.Id == item.SellerStatus).Short;
        button.Tag = item.SellerStatus;
        button.Text = (label ?? "Продавцы") + " ▾";
        button.AccessibleName = label == null ? "Продавцы" : "Продавцы: " + label;
    }

    private TableLayoutPanel WatchActions(int height, int top, params FlatButton[] buttons)
    {
        var bar = new TableLayoutPanel
        {
            Dock = DockStyle.Top, Height = this.Px(height), ColumnCount = buttons.Length,
            RowCount = 1, Margin = new Padding(0, this.Px(top), 0, 0)
        };
        bar.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        int gap = this.Px(4);
        for (int i = 0; i < buttons.Length; i++)
        {
            bar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f / buttons.Length));
            var button = buttons[i];
            button.AutoSize = false;
            button.Dock = DockStyle.Fill;
            button.Margin = new Padding(i == 0 ? 0 : gap, 0, i == buttons.Length - 1 ? 0 : gap, 0);
            bar.Controls.Add(button, i, 0);
        }
        return bar;
    }

    private void RenderList()
    {
        add.Enabled = league != null && !pending;
        rows.SuspendLayout();
        ages.Clear();
        pictures.Clear();
        ClearRows(rows);
        if (items.Count == 0) rows.Add(Detail(league == null ? "Загрузка лиг…" :
            "Нажмите «+ Добавить» и вставьте ссылку на поиск или выберите «Следить» после оценки в приложении."));
        foreach (var item in items)
        {
            var picture = new PictureBox { Width = this.Px(42), Height = this.Px(48), Anchor = AnchorStyles.Left, Margin = new Padding(0, 0, this.Px(10), 0), SizeMode = PictureBoxSizeMode.Zoom, Tag = item };
            pictures.Add(picture);
            var name = Ui.Label(CurrencyText.Name(item.Name), WindowTheme.Sans(11, FontStyle.Bold), WindowTheme.Foreground);
            name.AutoSize = false;
            name.AutoEllipsis = true;
            name.Dock = DockStyle.Top;
            name.Height = this.Px(22);
            name.Cursor = Cursors.Hand;
            void OpenSearch(bool liveSearch)
            {
                var url = WatchTiming.SearchLink(item.ResultUrl, game, league) ?? WatchTiming.SearchLink(item.Url, game, league);
                if (url != null) Open(liveSearch ? url + "/live" : url);
                else message.Text = "Проверьте ссылку и выбранную лигу.";
            }
            name.Click += (_, _) => OpenSearch(false);
            var details = Ui.Stack();
            details.Add(name);
            if (item.Price != null && !string.IsNullOrWhiteSpace(item.Seller))
            {
                var seller = details.Add(Ui.Label(item.Seller, WindowTheme.Sans(9), WindowTheme.Secondary));
                seller.AutoSize = false;
                seller.AutoEllipsis = true;
                seller.Dock = DockStyle.Top;
                seller.Height = this.Px(18);
            }
            var age = Detail(Age(item));
            age.Tag = item;
            ages.Add(age);
            var price = Ui.Label(item.Price == null ? "—" : $"{item.Price} {WindowTheme.ShortCurrency(item.Currency)}", WindowTheme.Sans(11, FontStyle.Bold),
                item.Hit ? WindowTheme.UpText : WindowTheme.Gold);
            var quote = Ui.Stack();
            var coin = new PictureBox { Size = new Size(this.Px(20), this.Px(20)), Margin = Padding.Empty,
                SizeMode = PictureBoxSizeMode.Zoom, Tag = item.Currency, Visible = item.Price != null };
            pictures.Add(coin);
            quote.Add(Ui.Row(coin, price)).Anchor = AnchorStyles.Right;
            var target = item.Target == null ? (item.Price == null ? "Нет объявлений" : "Минимальная цена")
                : $"{(item.Hit ? "✓ Достигнута цель" : "Цель")} {item.Target} {WindowTheme.ShortCurrency(item.TargetCurrency ?? item.Currency)}";
            quote.Add(Ui.Label(target, WindowTheme.Sans(9), item.Hit ? WindowTheme.UpText : WindowTheme.Secondary))
                .Anchor = AnchorStyles.Right;

            var summary = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3, Margin = Padding.Empty };
            summary.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            summary.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            summary.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            summary.Controls.Add(picture, 0, 0);
            summary.Controls.Add(details, 1, 0);
            summary.Controls.Add(quote, 2, 0);
            var line = Ui.Stack();
            line.Dock = DockStyle.Top;
            line.Add(summary);
            line.Add(age).Margin = new Padding(this.Px(52), 0, 0, 0);
            var refresh = new FlatButton(ButtonKind.Secondary, "Обновить") { Enabled = !pending };
            refresh.Click += async (_, _) => await RefreshItem(item, false);
            var edit = new FlatButton(ButtonKind.Secondary, "Изменить") { Enabled = !pending };
            edit.Click += (_, _) => Edit(item);
            var sellers = new FlatButton(ButtonKind.Secondary);
            AddSellers(sellers, status => RefreshItem(item, false, status));
            SelectSeller(sellers, item);
            var live = new FlatButton(ButtonKind.Secondary, "Живой поиск ↗");
            live.Click += (_, _) => OpenSearch(true);
            var trade = new FlatButton(ButtonKind.Primary, "Торговля ↗");
            trade.Click += (_, _) => OpenSearch(false);
            var tips = new ToolTip();
            tips.SetToolTip(coin, CurrencyText.Name(item.Currency));
            tips.SetToolTip(trade, "Для мгновенного выкупа перейдите в убежище продавца с сайта торговли.");
            tips.SetToolTip(live, "Включите поиск в реальном времени на сайте торговли и оставьте вкладку открытой для уведомлений.");
            tips.SetToolTip(name, CurrencyText.Name(item.Name));
            line.Disposed += (_, _) => tips.Dispose();
            line.Add(WatchActions(36, 12, trade, live));
            line.Add(WatchActions(30, 8, sellers, refresh, edit));
            var card = new Card
            {
                Dock = DockStyle.Top, AutoSize = true, BackColor = WindowTheme.Rail,
                Edge = item.Hit ? WindowTheme.UpText : WindowTheme.Border, RimLight = false,
                Padding = new Padding(this.Px(12)), Margin = new Padding(0, this.Px(6), 0, this.Px(6))
            };
            card.Controls.Add(line);
            rows.Add(card);
        }
        if (items.Any(i => i.Target > 0))
        {
            var settings = new FlatButton(ButtonKind.Ghost, "Настройки уведомлений ↗");
            settings.Click += (_, _) =>
            {
                try { Process.Start(new ProcessStartInfo("ms-settings:notifications") { UseShellExecute = true }); }
                catch (System.ComponentModel.Win32Exception) { message.Text = "Откройте «Параметры Windows → Система → Уведомления»."; }
            };
            if (notificationsOff && !data.HideAlertReminder)
            {
                rows.Add(Detail("Уведомления Windows отключены. Включите их, чтобы получать оповещения о ценах."));
                var dismiss = new FlatButton(ButtonKind.Chip, "Скрыть напоминание");
                dismiss.Click += (_, _) => { data.HideAlertReminder = true; Save(); RenderList(); };
                rows.Add(settings);
                rows.Add(dismiss);
            }
            else rows.Add(settings);
        }
        FitLabels(watchCard);
        rows.ResumeLayout();
        ImagesChanged();
    }

    private void Open(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            uri.Host is not ("www.pathofexile.com" or "ru.pathofexile.com" or "pathofexile2.com")) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { message.Text = "Не удалось открыть сайт торговли."; }
    }

    private async Task<WatchItem?> Lookup(WatchItem item, bool background)
    {
        var scope = items;
        bool deferred = false;
        pending = true;
        if (!background) message.Text = "Проверка объявлений…";
        try
        {
            var reply = await worker.SendAsync<WatchReply>(new { action = "watch", game, preferred = league, watch = item, background });
            if (IsDisposed || items != scope) return null;
            if (reply.Delay > 0)
            {
                // The worker deferred before sending a trade request.
                deferred = true;
                next = Math.Max(next, Now + reply.Delay);
                return null;
            }
            message.Text = "";
            attempts.Remove(item.Url);
            return reply.Item is { } result
                ? result with { AutoChecked = background ? result.Checked : 0 }
                : null;
        }
        catch (Exception ex)
        {
            var retry = (ex as TradeException)?.RetryAfterMs ?? 0;
            next = Math.Max(next, Now + (long)Math.Max(60000, retry));
            if (background) attempts[item.Url] = Now;
            if (!IsDisposed && items == scope) message.Text = background
                ? $"Не удалось обновить «{item.Name}». Показана последняя известная цена." : ex.Message;
            return null;
        }
        finally
        {
            pending = false;
            if (!deferred) next = Math.Max(next, Now + 30000);
            if (!IsDisposed)
            {
                add.Enabled = league != null;
                if (scope != items) RenderList();
            }
        }
    }

    private async Task RefreshItem(WatchItem item, bool background, string? status = null)
    {
        if (pending || editing) return;
        var result = await Lookup(status == null ? item : item with { SellerStatus = status }, background);
        if (result != null && items.Contains(item)) Store(result);
    }

    private void ShowNextAlert()
    {
        if (popup != null || IsDisposed || Disposing || !alerts.TryDequeue(out var next)) return;
        popup = new WatchAlert(next.Item, League.LabelFor(next.League), () => Open(next.Link));
        popup.FormClosed += (_, _) => { popup = null; ShowNextAlert(); };
        popup.Show();
        if (data.WatchSound) System.Media.SystemSounds.Asterisk.Play();
    }

    private void Store(WatchItem item)
    {
        int index = items.FindIndex(i => i.Url == item.Url);
        var old = index < 0 ? null : items[index];
        bool sent = old?.Alerted == true && old.SellerStatus == item.SellerStatus && old.Target == item.Target && old.TargetCurrency == item.TargetCurrency;
        bool fresh = Now - item.Checked < 60000;
        if (item.Hit && fresh && !sent && !NotificationsDisabled())
        {
            var link = WatchTiming.SearchLink(item.ResultUrl, game, league) ?? WatchTiming.SearchLink(item.Url, game, league);
            if (link != null && league != null)
            {
                alerts.Enqueue((item, league, link));
                ShowNextAlert();
                sent = true;
            }
        }
        item = item with { Alerted = item.Hit && sent };
        if (index < 0) items.Insert(0, item);
        else items[index] = item;
        Save();
        RenderList();
    }

    private static Form Dialog(string title, TableLayoutPanel body)
    {
        var form = new Form
        {
            Text = title, StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, MaximizeBox = false, MinimizeBox = false,
            BackColor = WindowTheme.Background, ForeColor = WindowTheme.Foreground, ShowInTaskbar = false,
            Font = WindowTheme.Sans(10)
        };
        body.Dock = DockStyle.None;
        form.Controls.Add(body);
        form.Load += (_, _) => WindowTheme.ApplyTitleBar(form.Handle, WindowTheme.Background);
        return form;
    }

    private TextBox Field(TableLayoutPanel body, string title, string value, bool showTitle = true)
    {
        if (showTitle) body.Add(Detail(title));
        return body.Add(new TextBox { Text = value, AccessibleName = title, Width = this.Px(360), MaxLength = 17000,
            ForeColor = WindowTheme.Foreground, BackColor = WindowTheme.Raised, Margin = new Padding(0, 0, 0, 12) });
    }

    private static bool Amount(string text, out decimal value) =>
        decimal.TryParse(text.Trim().Replace(',', '.'), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out value)
        && value <= 1_000_000_000_000 && Math.Round(value, 4) == value;

    public void Edit(WatchItem? draft)
    {
        if (pending || editing || league == null) return;
        editing = true;
        try
        {
            var body = Ui.Stack(18);
            using var form = Dialog("Наблюдение · " + League.LabelFor(league), body);
            var address = body.Add(Ui.Stack());
            var link = Field(address, "Полная ссылка на поиск · Ctrl+V", draft?.Url ?? "");
            var price = Ui.Label("", WindowTheme.Sans(11, FontStyle.Bold), WindowTheme.Foreground);
            PictureBox CurrencyImage() => new() { Size = new Size(this.Px(20), this.Px(20)), SizeMode = PictureBoxSizeMode.Zoom };
            var priceImage = CurrencyImage();
            var targetImage = CurrencyImage();
            var quoteRow = body.Add(Ui.Row(priceImage, price));
            var details = body.Add(Ui.Stack());
            var sellers = details.Add(new FlatButton(ButtonKind.Chip));
            var name = Field(details, "Название поиска", "");
            details.Add(Detail("Уведомить при цене не выше · по желанию"));
            var targetRow = details.Add(Ui.Stack());
            var currencyLabel = Ui.Label("", WindowTheme.Sans(10, FontStyle.Bold), WindowTheme.Gold);
            var target = Field(targetRow, "Целевая цена", "", false);
            target.Width = this.Px(230);
            targetRow.ColumnCount = 2;
            targetRow.Controls.Add(Ui.Row(targetImage, currencyLabel), 1, 0);
            var error = body.Add(Detail(""));
            var save = new FlatButton(ButtonKind.Primary, "Проверить цену");
            var remove = new FlatButton(ButtonKind.Ghost, "Удалить");
            var cancel = new FlatButton(ButtonKind.Secondary, "Отмена") { DialogResult = DialogResult.Cancel };
            body.Add(Ui.Row(save, remove, cancel));
            form.CancelButton = cancel;
            form.AcceptButton = save;
            WatchItem? current = null;
            async Task ChangeSeller(string status)
            {
                if (pending || current == null) return;
                sellers.Enabled = save.Enabled = false;
                var result = await Lookup(current with { SellerStatus = status }, false);
                if (form.IsDisposed || !form.Visible) return;
                sellers.Enabled = save.Enabled = true;
                error.Text = result == null ? message.Text : "";
                if (result != null) ShowPrice(result);
            }
            void RefreshIcons()
            {
                if (current == null || form.IsDisposed) return;
                var currency = items.Find(i => i.Url == current.Url)?.TargetCurrency ?? current.Currency;
                priceImage.Image = CurrencyIcons.Get(current.Currency);
                priceImage.Visible = current.Price != null && priceImage.Image != null;
                targetImage.Image = CurrencyIcons.Get(currency);
                targetImage.Visible = targetImage.Image != null;
            }
            CurrencyIcons.Changed += RefreshIcons;
            form.Disposed += (_, _) => CurrencyIcons.Changed -= RefreshIcons;
            void ShowPrice(WatchItem value)
            {
                current = value;
                SelectSeller(sellers, value);
                var quote = value.Price == null ? "Нет объявлений" : $"Минимальная цена · {value.Price} {WindowTheme.ShortCurrency(value.Currency)}";
                var currency = items.Find(i => i.Url == value.Url)?.TargetCurrency ?? value.Currency;
                price.Text = quote;
                RefreshIcons();
                currencyLabel.Text = CurrencyText.Name(currency);
            }
            void Display(WatchItem? value)
            {
                current = value;
                address.Visible = value == null;
                details.Visible = quoteRow.Visible = value != null;
                remove.Visible = false;
                if (value == null) return;
                var old = items.Find(i => i.Url == value.Url);
                remove.Visible = old != null;
                name.Text = old?.Name ?? value.Name;
                target.Text = old?.Target?.ToString() ?? "";
                ShowPrice(value);
                save.AccessibleName = save.Text = old == null ? "Сохранить" : "Сохранить изменения";
                target.Focus();
                target.SelectAll();
            }
            AddSellers(sellers, ChangeSeller);
            Display(draft);
            using var preview = new System.Windows.Forms.Timer { Interval = 500 };
            link.TextChanged += (_, _) =>
            {
                preview.Stop();
                var url = WatchTiming.SearchLink(link.Text.Trim(), game, league);
                if (url?.Split('/').Last().StartsWith("H4sI", StringComparison.Ordinal) == true) preview.Start();
            };
            preview.Tick += (_, _) =>
            {
                preview.Stop();
                if (current == null && !pending && form.Visible) save.PerformClick();
            };
            form.Shown += (_, _) => { if (current != null) target.Focus(); else link.Focus(); };
            save.Click += async (_, _) =>
            {
                if (current == null)
                {
                    preview.Stop();
                    save.Text = "Проверка цены…";
                    save.Enabled = link.Enabled = false;
                    var result = await Lookup(new WatchItem(link.Text.Trim(), "", "divine"), false);
                    if (form.IsDisposed || !form.Visible) return;
                    save.Text = "Проверить цену";
                    save.Enabled = link.Enabled = true;
                    error.Text = result == null ? message.Text : "";
                    Display(result);
                    return;
                }
                double? limit = null;
                if (!string.IsNullOrWhiteSpace(target.Text))
                {
                    if (!Amount(target.Text, out var amount) || amount <= 0)
                    { error.Text = "Укажите цену больше нуля или оставьте поле пустым."; return; }
                    limit = (double)amount;
                }
                var old = items.Find(i => i.Url == current.Url);
                var savedName = name.Text.Trim().Length == 0 ? current.Name : name.Text.Trim();
                Store(current with { Name = savedName,
                    Target = limit, TargetCurrency = limit == null ? null : old?.TargetCurrency ?? current.Currency });
                if (!dirty) message.Text = "✓ Сохранено · " + savedName;
                form.Close();
            };
            remove.Click += (_, _) =>
            {
                items.RemoveAll(i => i.Url == current?.Url);
                Save();
                RenderList();
                form.Close();
            };
            form.ShowDialog(this);
        }
        finally { editing = false; EditorClosed?.Invoke(); }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            alerts.Clear();
            popup?.Close();
            CurrencyIcons.Changed -= ImagesChanged;
            if (dirty) Save();
        }
        base.Dispose(disposing);
    }
}
