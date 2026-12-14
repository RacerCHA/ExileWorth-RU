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
    private readonly FlatButton leagueButton = new(ButtonKind.Secondary, "League ▾");
    private readonly FlatButton add = new(ButtonKind.Primary, "+ Add item");
    private readonly Label message = Detail("");
    private readonly TableLayoutPanel rows = Ui.Stack();
    private readonly TableLayoutPanel maps = Ui.Stack();
    private readonly Label[] metrics = [Value(), Value(), Value(), Value()];
    private readonly Label direction = Detail("");
    private readonly Label date = Detail("");
    private readonly TableLayoutPanel columns = new() { Dock = DockStyle.Top, AutoSize = true, Margin = Padding.Empty };
    private readonly Card watchCard, areaCard;
    private string game = "poe1";
    private string? league;
    private List<WatchItem> items = [];
    private bool pending, editing, dirty;
    public bool Editing => editing;
    public event Action? EditorClosed;
    private long next, lastSave;
    private readonly Dictionary<string, long> attempts = [];
    private readonly Action<string, string> notify;
    private readonly Func<bool> available;
    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    private static Label Detail(string text) => Ui.Label(text, WindowTheme.Sans(9), WindowTheme.Secondary, true);
    private static Label Value() => Ui.Label("", WindowTheme.Display(14), WindowTheme.Foreground);
    private static string Time(double seconds) => seconds switch
    {
        <= 0 => "0m", < 60 => "<1m", < 3600 => $"{(int)seconds / 60}m",
        _ => $"{(int)seconds / 3600}h {(int)seconds / 60 % 60}m"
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
        Func<bool> available, Action<string, string> notify)
    {
        this.worker = worker;
        this.available = available;
        this.notify = notify;
        AutoScroll = true;
        BackColor = WindowTheme.Background;
        var stack = Ui.Stack(this.Px(18));
        stack.Dock = DockStyle.Top;
        var title = Ui.Label("Home", WindowTheme.Display(18), WindowTheme.Foreground);
        stack.Add(Pair(title, Ui.Row(poe1, poe2, leagueButton))).Margin = new Padding(0, 0, 0, 12);
        poe1.Click += async (_, _) => await select("poe1");
        poe2.Click += async (_, _) => await select("poe2");
        leagueButton.Click += (_, _) => menu.Show(leagueButton, new Point(0, leagueButton.Height));
        var stats = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 4 };
        string[] labels = ["Time played", "Price checks", "Trades handled", "Daily profit"];
        var breakdown = new FlatButton(ButtonKind.Chip, "Breakdown");
        breakdown.Click += (_, _) => Profit();
        Control[] captions = [Detail("Foreground"), Detail("Today"), direction, breakdown];
        for (int i = 0; i < labels.Length; i++)
        {
            stats.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 25));
            var group = Ui.Stack();
            group.Add(Detail(labels[i]));
            group.Add(metrics[i]);
            group.Add(captions[i]);
            stats.Controls.Add(group, i, 0);
        }
        stack.Add(Section("Today’s activity", date, stats));
        add.Click += (_, _) => Edit(null);
        rows.Dock = maps.Dock = DockStyle.Top;
        watchCard = Section("Watchlist", add, message, rows);
        message.Visible = false;
        message.TextChanged += (_, _) => message.Visible = message.Text.Length > 0;
        areaCard = Ui.Section("Time by map", null, maps, Detail("Foreground time includes towns and campaign areas."));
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
        stack.Add(Detail("Activity across all leagues today · Watchlist for the selected league"));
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
                    int max = label.Cursor == Cursors.Hand ? this.Px(140) : parent.Parent == maps ? width - this.Px(74) : width;
                    if (label.MaximumSize.Width != max) label.MaximumSize = new Size(max, 0);
                }
                else if (control.HasChildren) Fit(control);
            }
        }
        Fit(card);
    }

    private void ArrangeCards()
    {
        bool wide = ClientSize.Width >= this.Px(660);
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
        leagueButton.Text = (selected == null ? "League" : name) + " ▾";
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
        if (dirty) message.Text = "Could not save Home data. Check folder permissions.";
        lastSave = Now;
    }

    public void CheckedItem() { data.Today(game).Checks++; Save(); }
    public void Handled(string key, bool incoming, bool done) { data.Handled(game, key, incoming, done); Save(); }

    public void Poll()
    {
        dirty |= Clock.Tick(data);
        if (dirty && Now - lastSave >= 30000) Save();
        if (Visible && Parent != null) UpdateStats();
        if (pending || editing || league == null || Now < next || !available()) return;
        long Last(WatchItem i) => Math.Max(i.Checked, attempts.GetValueOrDefault(i.Url));
        var due = items.Where(i => Now - Last(i) >= 300000).MinBy(Last);
        if (due != null) _ = RefreshItem(due, true);
    }

    private static void ClearRows(TableLayoutPanel panel)
    {
        while (panel.Controls.Count > 0) panel.Controls[0].Dispose();
        panel.RowStyles.Clear();
    }

    private string? mapSnapshot;
    public void UpdateStats()
    {
        var day = data.Today(game);
        date.Text = day.Day.ToString("dddd d MMMM");
        metrics[0].Text = Time(day.Areas.Values.Sum());
        metrics[1].Text = day.Checks.ToString();
        metrics[2].Text = day.Handled.Count.ToString();
        int incoming = day.Handled.Values.Count(i => i);
        direction.Text = $"{incoming} in · {day.Handled.Count - incoming} out";
        metrics[3].Text = $"{day.Profit:0.####} div";
        metrics[3].ForeColor = day.Profit >= 0 ? WindowTheme.UpText : WindowTheme.AccentSoftText;
        foreach (var label in ages) label.Text = Age((long)label.Tag!);
        var ordered = day.Areas.OrderByDescending(pair => pair.Value).ToArray();
        string snapshot = string.Join("|", ordered.Select(pair => pair.Key + Time(pair.Value)));
        if (snapshot == mapSnapshot) return;
        mapSnapshot = snapshot;
        maps.SuspendLayout();
        ClearRows(maps);
        if (ordered.Length == 0) maps.Add(Detail("No areas recorded today. Enter an area with the game in front to start tracking."));
        foreach (var (name, seconds) in ordered)
            maps.Add(Pair(Detail(name), Detail(Time(seconds))));
        FitLabels(areaCard);
        maps.ResumeLayout();
    }

    private readonly List<Label> ages = [];
    private readonly List<PictureBox> pictures = [];
    private void ImagesChanged()
    {
        foreach (var picture in pictures) picture.Image = CurrencyIcons.GetUrl(picture.Tag as string);
    }
    private static string Age(long stamp) => Now - stamp < 60000 ? "Checked just now" : $"Checked {Time((Now - stamp) / 1000)} ago";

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
        button.Text = (label ?? "Sellers") + " ▾";
        button.AccessibleName = label == null ? "Sellers" : "Sellers: " + label;
    }

    private void RenderList()
    {
        add.Enabled = league != null && !pending;
        rows.SuspendLayout();
        ages.Clear();
        pictures.Clear();
        ClearRows(rows);
        if (items.Count == 0) rows.Add(Detail(league == null ? "Waiting for leagues…" :
            "Paste a full trade search with + Add item or choose Watch item after a desktop price check."));
        foreach (var item in items)
        {
            var picture = new PictureBox { Width = this.Px(36), Height = this.Px(40), SizeMode = PictureBoxSizeMode.Zoom, Tag = item.Icon };
            pictures.Add(picture);
            var name = Ui.Label(item.Name + " ↗", WindowTheme.Sans(10, FontStyle.Bold), WindowTheme.Foreground);
            name.MaximumSize = new Size(this.Px(160), 0);
            name.Cursor = Cursors.Hand;
            name.Click += (_, _) => Open(item.ResultUrl ?? item.Url);
            var details = Ui.Stack();
            details.Add(name);
            var age = details.Add(Detail(Age(item.Checked)));
            age.Tag = item.Checked;
            ages.Add(age);
            var price = Ui.Label(item.Price == null ? "—" : $"{item.Price} {item.Currency}", WindowTheme.Sans(11, FontStyle.Bold),
                item.Hit ? WindowTheme.UpText : Color.FromArgb(242, 207, 149));
            var quote = Ui.Stack();
            quote.Add(price);
            quote.Add(Detail(item.Price == null ? "No listings" : "Lowest listed"));
            var line = Ui.Stack();
            line.Margin = new Padding(0, 12, 0, 4);
            line.Add(Pair(Ui.Row(picture, details), quote));
            if (item.Target != null) line.Add(Detail($"{(item.Hit ? "✓ Met" : "Target")} {item.Target} {item.TargetCurrency}"));
            var refresh = new FlatButton(ButtonKind.Chip, "Refresh") { Enabled = !pending };
            refresh.Click += async (_, _) => await RefreshItem(item, false);
            var edit = new FlatButton(ButtonKind.Chip, "Edit") { Enabled = !pending };
            edit.Click += (_, _) => Edit(item);
            var sellers = new FlatButton(ButtonKind.Chip);
            AddSellers(sellers, status => RefreshItem(item, false, status));
            SelectSeller(sellers, item);
            line.Add(Pair(sellers, Ui.Row(refresh, edit)));
            rows.Add(line);
        }
        if (items.Count > 0) rows.Add(Detail("Auto-refresh · About every 5 min · Selected league"));
        FitLabels(watchCard);
        rows.ResumeLayout();
        ImagesChanged();
    }

    private void Open(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            uri.Host is not ("www.pathofexile.com" or "pathofexile2.com")) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { message.Text = "Could not open the trade site."; }
    }

    private async Task<WatchItem?> Lookup(WatchItem item, bool background)
    {
        var scope = items;
        pending = true;
        if (!background) message.Text = "Checking listings…";
        try
        {
            var reply = await worker.SendAsync<WatchReply>(new { action = "watch", game, preferred = league, watch = item, background });
            if (IsDisposed || items != scope) return null;
            if (reply.Delay > 0) { next = Now + reply.Delay; return null; }
            message.Text = "";
            attempts.Remove(item.Url);
            return reply.Item;
        }
        catch (Exception ex)
        {
            var retry = (ex as TradeException)?.RetryAfterMs ?? 0;
            next = Now + (long)Math.Max(60000, retry);
            if (background) attempts[item.Url] = Now;
            if (!IsDisposed && items == scope) message.Text = background
                ? $"Could not update {item.Name}. Showing the last price." : ex.Message;
            return null;
        }
        finally
        {
            pending = false;
            next = Math.Max(next, Now + 30000);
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

    private void Store(WatchItem item)
    {
        int index = items.FindIndex(i => i.Url == item.Url);
        var old = index < 0 ? null : items[index];
        bool sent = old?.Alerted == true && old.SellerStatus == item.SellerStatus && old.Target == item.Target && old.TargetCurrency == item.TargetCurrency;
        bool fresh = Now - item.Checked < 60000;
        if (item.Hit && fresh && !sent)
            notify(item.Name + " reached your target", $"{league} · {item.Price} {item.Currency} (target {item.Target})");
        item = item with { Alerted = item.Hit && (sent || fresh) };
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

    private TextBox Field(TableLayoutPanel body, string title, string value)
    {
        body.Add(Detail(title));
        return body.Add(new TextBox { Text = value, AccessibleName = title, Width = this.Px(360), MaxLength = 17000,
            ForeColor = WindowTheme.Foreground, BackColor = WindowTheme.Raised, Margin = new Padding(0, 0, 0, 12) });
    }

    private static bool Amount(string text, out decimal value) =>
        decimal.TryParse(text.Trim().Replace(',', '.'), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out value)
        && value <= 1_000_000_000_000 && Math.Round(value, 4) == value;

    private void Profit()
    {
        var day = data.Today(game);
        var body = Ui.Stack(18);
        using var form = Dialog("Daily profit · Divine Orbs", body);
        body.Add(Detail("Enter today’s totals in divine. Marking a trade Done does not confirm a sale."));
        var sales = Field(body, "Sales", day.Sales.ToString());
        var basis = Field(body, "Cost of items sold", day.Basis.ToString());
        var expenses = Field(body, "Other expenses", day.Expenses.ToString());
        var error = body.Add(Detail(""));
        var save = body.Add(new FlatButton(ButtonKind.Primary, "Save"));
        save.Click += (_, _) =>
        {
            if (!Amount(sales.Text, out var a) || !Amount(basis.Text, out var b) || !Amount(expenses.Text, out var c))
            { error.Text = "Enter positive amounts or zero, with up to four decimals."; return; }
            if (day.Day != DateTime.Today) { error.Text = "A new day started. Reopen the breakdown."; return; }
            (day.Sales, day.Basis, day.Expenses) = (a, b, c);
            Save();
            UpdateStats();
            form.Close();
        };
        form.ShowDialog(this);
    }

    public void Edit(WatchItem? draft)
    {
        if (pending || editing || league == null) return;
        editing = true;
        try
        {
            var body = Ui.Stack(18);
            using var form = Dialog("Watchlist · " + league, body);
            var link = Field(body, "Full trade search URL · Ctrl+V", draft?.Url ?? "");
            var price = body.Add(Detail(""));
            var details = body.Add(Ui.Stack());
            var sellers = details.Add(new FlatButton(ButtonKind.Chip));
            var name = Field(details, "Search name", "");
            var target = Field(details, "Optional buy target · leave blank for prices only", "");
            var error = body.Add(Detail(""));
            var save = new FlatButton(ButtonKind.Primary, "Check price");
            var remove = new FlatButton(ButtonKind.Ghost, "Remove");
            var cancel = new FlatButton(ButtonKind.Secondary, "Cancel") { DialogResult = DialogResult.Cancel };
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
            void ShowPrice(WatchItem value)
            {
                current = value;
                SelectSeller(sellers, value);
                var quote = value.Price == null ? "No listings" : $"Lowest listed · {value.Price} {value.Currency}";
                var currency = items.Find(i => i.Url == value.Url)?.TargetCurrency ?? value.Currency;
                price.Text = $"{quote}    Target currency · {currency}";
            }
            void Display(WatchItem? value)
            {
                current = value;
                details.Visible = link.ReadOnly = value != null;
                remove.Visible = false;
                if (value == null) return;
                var old = items.Find(i => i.Url == value.Url);
                remove.Visible = old != null;
                name.Text = old?.Name ?? value.Name;
                target.Text = old?.Target?.ToString() ?? "";
                ShowPrice(value);
                save.AccessibleName = save.Text = "Save";
            }
            AddSellers(sellers, ChangeSeller);
            Display(draft);
            save.Click += async (_, _) =>
            {
                if (current == null)
                {
                    save.Enabled = link.Enabled = false;
                    var result = await Lookup(new WatchItem(link.Text.Trim(), "", "divine"), false);
                    if (form.IsDisposed || !form.Visible) return;
                    save.Enabled = link.Enabled = true;
                    error.Text = result == null ? message.Text : "";
                    Display(result);
                    return;
                }
                double? limit = null;
                if (!string.IsNullOrWhiteSpace(target.Text))
                {
                    if (!Amount(target.Text, out var amount) || amount <= 0)
                    { error.Text = "Enter a positive target or leave it blank."; return; }
                    limit = (double)amount;
                }
                var old = items.Find(i => i.Url == current.Url);
                Store(current with { Name = name.Text.Trim().Length == 0 ? current.Name : name.Text.Trim(),
                    Target = limit, TargetCurrency = limit == null ? null : old?.TargetCurrency ?? current.Currency });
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
            CurrencyIcons.Changed -= ImagesChanged;
            if (dirty) Save();
        }
        base.Dispose(disposing);
    }
}
