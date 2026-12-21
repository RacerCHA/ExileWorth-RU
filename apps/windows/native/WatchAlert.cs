namespace ExileWorth.Windows;

/// <summary>Non-activating price alert. Only an explicit click opens the matching search.</summary>
internal sealed class WatchAlert : Form
{
    private readonly System.Windows.Forms.Timer expiry = new() { Interval = 15_000 };
    private readonly PictureBox art = new() { SizeMode = PictureBoxSizeMode.Zoom };
    private readonly string? icon;
    private readonly string itemName;
    private readonly string currency;
    private readonly PictureBox priceIcon = new() { SizeMode = PictureBoxSizeMode.Zoom };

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

    public WatchAlert(WatchItem item, string league, Action open)
    {
        Text = "Уведомление о цене CHApoe Overlay";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = WindowTheme.Card;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        SuspendLayout();
        ClientSize = new Size(380, 146);
        void Line(string text, int x, int y, int width, Color color, float size = 9, bool bold = false)
        {
            var label = Ui.Label(text, WindowTheme.Sans(size, bold ? FontStyle.Bold : FontStyle.Regular), color);
            label.AutoSize = false;
            label.AutoEllipsis = true;
            label.SetBounds(x, y, width, 23);
            label.TextAlign = ContentAlignment.MiddleLeft;
            Controls.Add(label);
        }
        Line("Цена найдена", 15, 10, 112, WindowTheme.UpText, 10, true);
        Line(league, 134, 10, 192, WindowTheme.Secondary);
        icon = item.Icon;
        itemName = CurrencyText.Name(item.Name);
        art.SetBounds(15, 41, 48, 48);
        art.BackColor = WindowTheme.Sunken;
        Controls.Add(art);
        Line(itemName, 75, 41, 288, WindowTheme.Foreground, 11, true);
        Line(string.IsNullOrWhiteSpace(item.Seller) ? "Продавец неизвестен" : item.Seller, 75, 65, 288, WindowTheme.Secondary);
        currency = item.Currency;
        priceIcon.SetBounds(15, 96, 20, 20);
        priceIcon.AccessibleName = CurrencyText.Name(currency);
        Controls.Add(priceIcon);
        Line($"{item.Price} {WindowTheme.ShortCurrency(item.Currency)}", 40, 95, 181, WindowTheme.Foreground, 11, true);
        Line($"Цель {item.Target} {WindowTheme.ShortCurrency(item.Currency)}", 15, 116, 206, WindowTheme.Secondary);
        var dismiss = new FlatButton(ButtonKind.Chip, "×") { Location = new Point(336, 9), AccessibleName = "Закрыть уведомление" };
        dismiss.Click += (_, _) => Close();
        var trade = new FlatButton(ButtonKind.Primary, "⌂ Торговля ↗") { Location = new Point(227, 99) };
        trade.Click += (_, _) => { Close(); open(); };
        Controls.AddRange([dismiss, trade]);
        ResumeLayout(true);
        CurrencyIcons.Changed += LoadArt;
        LoadArt();
        expiry.Tick += (_, _) => Close();
        Shown += (_, _) => expiry.Start();
    }

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Location = new Point(area.Right - Width - this.Px(18), area.Top + this.Px(18));
    }

    private void LoadArt()
    {
        art.Image = CurrencyIcons.GetUrl(icon) ?? CurrencyIcons.Get(itemName);
        priceIcon.Image = CurrencyIcons.Get(currency);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            CurrencyIcons.Changed -= LoadArt;
            expiry.Dispose();
        }
        base.Dispose(disposing);
    }
}
