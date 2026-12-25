using System.Drawing.Drawing2D;

namespace ExileWorth.Windows;

// The game retains the mouse, including at the centre of each price badge.
internal sealed class InventoryLayer : Form
{
    internal IReadOnlyList<InventoryCheck> Items { get; set; } = [];
    internal int Threshold { get; set; }
    internal InventoryLayer()
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        DoubleBuffered = true;
        AutoScaleMode = AutoScaleMode.None;
        BackColor = TransparencyKey = Color.FromArgb(1, 2, 3);
    }
    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= 0x08000000 | 0x80 | 0x80000 | 0x20; // NOACTIVATE | TOOLWINDOW | LAYERED | TRANSPARENT
            return cp;
        }
    }

    private Rectangle bag;
    private Rectangle footer;
    private bool controller;

    internal void Place(Rectangle grid, Rectangle client, bool padMode)
    {
        controller = padMode;
        var strip = Strip(grid, client);
        var bounds = Rectangle.Union(grid, strip);
        bag = new(0, grid.Top - bounds.Top, grid.Width, grid.Height);
        footer = new(0, strip.Top - bounds.Top, strip.Width, strip.Height);
        Bounds = bounds;
    }

    internal static Rectangle Strip(Rectangle grid, Rectangle client)
    {
        int height = Math.Clamp(grid.Width / 13, 22, 70);
        int y = grid.Bottom + height <= client.Bottom ? grid.Bottom : Math.Max(client.Top, grid.Top - height);
        return new(grid.Left, y, grid.Width, Math.Min(height, y >= grid.Bottom ? height : grid.Top - y));
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        Draw(e.Graphics, bag, Items, Threshold);
        DrawTotal(e.Graphics, footer, controller, InventoryTotal.Calculate(Items));
    }

    // Mouse UI puts coins on the left. Controller UI puts them in the middle.
    // Keep that portion of the game visible and let clicks through both strips.
    internal static void DrawTotal(Graphics g, Rectangle strip, bool pad, InventoryTotal sum)
    {
        if (strip.Height < 16 || strip.Width < 180) return;
        var state = g.Save();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        int cell = strip.Width / 12;
        int h = Math.Clamp((int)(strip.Height * .78), 16, 43);
        var back = Color.FromArgb(8, 24, 42);
        var accent = Color.FromArgb(129, 210, 255);
        const TextFormatFlags flags = TextFormatFlags.NoPadding | TextFormatFlags.SingleLine |
            TextFormatFlags.VerticalCenter | TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPrefix;

        void Pill(int x, int w, string text, bool money)
        {
            int icon = money && sum.Priced > 0 ? h * 3 / 4 : 0;
            var art = icon > 0 ? CurrencyIcons.Get("exalted") : null;
            if (icon > 0 && art == null) { icon = 0; text += " экз."; }
            using var font = new Font("Segoe UI", Math.Clamp(h * .5f, 10f, 20f), FontStyle.Bold, GraphicsUnit.Pixel);
            int tw = TextRenderer.MeasureText(g, text, font, Size.Empty, flags).Width;
            int available = w - icon - 8;
            using var small = new Font(font.FontFamily, font.Size * Math.Min(1f, (float)available / Math.Max(1, tw)),
                font.Style, GraphicsUnit.Pixel);
            if (TextRenderer.MeasureText(g, text, small, Size.Empty, flags).Width > available)
                text = money ? sum.Label + (sum.Priced > 0 && art == null ? " экз." : "") : $"{sum.Priced}/{sum.Checked}";
            tw = Math.Min(available, TextRenderer.MeasureText(g, text, small, Size.Empty, flags).Width);
            int width = Math.Min(w, tw + icon + h * 2 / 3);
            var pill = new Rectangle(strip.X + x + (w - width) / 2, strip.Y + (strip.Height - h) / 2, width, h);
            WindowTheme.FillRounded(g, pill, h / 4, back);
            var label = new Rectangle(pill.Left + (width - tw - icon) / 2, pill.Y, tw, h);
            TextRenderer.DrawText(g, text, small, label, money ? Color.White : accent, flags);
            if (art != null) g.DrawImage(art, label.Right + 2, pill.Top + (h - icon) / 2, icon, icon);
        }
        string count = $"{sum.Priced}/{sum.Checked}";
        if (pad)
        {
            int wing = cell * 39 / 10;
            Pill(0, wing, "Сумка  " + count, false);
            Pill(strip.Width - wing, wing, sum.Label, true);
        }
        else Pill(cell * 31 / 10, cell * 59 / 10, "Сумка  " + count + "   " + sum.Label, true);
        g.Restore(state);
    }

    internal static void Draw(Graphics g, Rectangle grid, IReadOnlyList<InventoryCheck> items, int threshold)
    {
        var state = g.Save();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        int cell = grid.Width / 12;
        int stroke = Math.Clamp(cell / 19, 2, 5);
        var dark = Color.FromArgb(7, 17, 29);
        foreach (var check in items)
        {
            if (!check.Located || check.Preview is null) continue;
            var price = check.Quote;
            var rect = InventoryVision.Pixels(grid, check.Slots);
            rect.Inflate(-stroke, -stroke);
            if (rect.Width < 12 || rect.Height < 12) continue;
            var (_, color) = InventoryPrice.Badge(price?.Decide(threshold) ?? InventoryDecision.Review);
            using var shade = new Pen(dark, stroke + 2);
            using var line = new Pen(color, stroke);
            g.DrawRectangle(shade, rect);
            g.DrawRectangle(line, rect);
            string number = price?.Number ?? "?";
            Image? art = price != null ? CurrencyIcons.Get(price.Currency) : null;
            if (price != null && art == null) number += " " + CurrencyText.Short(price.Currency);
            int size = Math.Clamp(cell / 3, 10, 25);
            int icon = art == null ? 0 : size + 2;
            using var font = new Font("Segoe UI", Math.Clamp(size * .82f, 9f, 21f), FontStyle.Bold, GraphicsUnit.Pixel);
            const TextFormatFlags flags = TextFormatFlags.NoPadding | TextFormatFlags.SingleLine |
                TextFormatFlags.VerticalCenter | TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPrefix;
            int width = TextRenderer.MeasureText(g, number, font, Size.Empty, flags).Width;
            bool stacked = icon + width + 6 > rect.Width;
            int bw = Math.Min(rect.Width, (stacked ? Math.Max(icon, width) : icon + width) + 7);
            int bh = Math.Min(rect.Height, size + 6 + (stacked ? icon : 0));
            Rectangle badge = new(rect.X + (rect.Width - bw) / 2, rect.Y + (rect.Height - bh) / 2, bw, bh);
            WindowTheme.FillRounded(g, badge, 4, dark);
            if (art != null)
            {
                int x = stacked ? badge.Left + (bw - size) / 2 : badge.Left + 2;
                int y = stacked ? badge.Top + 1 : badge.Top + (bh - size) / 2;
                g.DrawImage(art, x, y, size, size);
            }
            var label = stacked ? Rectangle.FromLTRB(badge.Left, badge.Top + icon, badge.Right, badge.Bottom)
                : Rectangle.FromLTRB(badge.Left + icon, badge.Top, badge.Right, badge.Bottom);
            if (width > label.Width)
            {
                using var small = new Font("Segoe UI", Math.Max(7f, font.Size * label.Width / width), FontStyle.Bold, GraphicsUnit.Pixel);
                // Never truncate an amount to a different price.
                if (TextRenderer.MeasureText(g, number, small, Size.Empty, flags).Width > label.Width) number = "?";
                TextRenderer.DrawText(g, number, small, label, Color.White, flags);
            }
            else TextRenderer.DrawText(g, number, font, label, Color.White, flags);
        }
        g.Restore(state);
    }
}

internal sealed class InventoryList : Control
{
    internal IReadOnlyList<InventoryCheck> Entries { get; private set; } = [];
    private int threshold;
    private int Heading => Entries.Count == 0 ? 0 : this.Px(70);
    private int RowHeight => this.Px(63);
    internal InventoryList() { DoubleBuffered = true; Dock = DockStyle.Top; Margin = Padding.Empty; }
    internal void UpdateRows(IEnumerable<InventoryCheck> entries, int limit)
    {
        Entries = entries.Where(x => x.Located).OrderBy(x => x.Slots.Top).ThenBy(x => x.Slots.Left).ToList();
        threshold = limit;
        Height = Heading + RowHeight * Entries.Count;
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        int S(int v) => this.Px(v);
        int right = Width - S(10);
        void TextAt(string value, Font font, Color ink, int x, int y, int width, bool align = false)
        {
            var flags = TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix |
                TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding;
            TextRenderer.DrawText(g, value, font, new Rectangle(x, y, Math.Max(1, width), S(23)), ink,
                align ? flags | TextFormatFlags.Right : flags);
        }
        if (Entries.Count == 0) return;
        var sum = InventoryTotal.Calculate(Entries);
        WindowTheme.FillRounded(g, new Rectangle(0, 0, Width - 1, Heading - S(6)), S(7), Color.FromArgb(20, 51, 82));
        var strong = WindowTheme.Sans(11f, FontStyle.Bold);
        var blue = Color.FromArgb(151, 221, 255);
        int left = S(13);
        void Value(string text, string currency, Color ink)
        {
            var image = currency.Length == 0 ? null : CurrencyIcons.Get(currency);
            if (currency.Length != 0 && image == null) text += " " + CurrencyText.Short(currency);
            int width = TextRenderer.MeasureText(g, text, strong).Width;
            if (left + width + (image != null ? S(22) : 0) > right && currency == "divine") return;
            TextAt(text, strong, ink, left, S(7), width);
            left += width;
            if (image != null) { g.DrawImage(image, left, S(7), S(22), S(22)); left += S(28); }
        }
        Value("Сумка  " + sum.Label, sum.Priced > 0 ? "exalted" : "", Color.White);
        if (sum.Divines is string div) Value("  ≈ " + div, "divine", blue);
        string sub = sum.Priced == 0 ? "Нужна цена в сферах возвышения"
            : $"Биржа   {InventoryTotal.Amount(sum.Exchange)} экз.     ·     Остальное   {InventoryTotal.Amount(sum.Exalted - sum.Exchange)} экз.";
        TextAt(sub, WindowTheme.Sans(9f), blue, S(13), S(33), right - S(13));
        for (int i = 0; i < Entries.Count; i++)
        {
            var entry = Entries[i];
            var price = entry.Quote;
            int y = Heading + i * RowHeight;
            var (action, accent) = InventoryPrice.Badge(price?.Decide(threshold) ?? InventoryDecision.Review);
            var card = new Rectangle(0, y, Width - 1, RowHeight - S(5));
            WindowTheme.FillRounded(g, card, S(7), Color.FromArgb(19, 34, 52));
            using var color = new SolidBrush(accent);
            g.FillRectangle(color, S(2), y + S(9), S(3), S(40));
            TextAt(CurrencyText.Name(entry.Preview?.ItemName ?? ""), WindowTheme.Sans(10f, FontStyle.Bold), Color.White,
                S(14), y + S(5), Width - S(146));
            var pos = $"{(char)('A' + entry.Slots.X)}{entry.Slots.Y + 1}";
            TextAt(pos + "   ·   " + (price?.Source ?? "Цена неизвестна"), WindowTheme.Sans(9f),
                Color.FromArgb(169, 195, 223), S(14), y + S(29), Width - S(205));
            TextAt(action, WindowTheme.Sans(9f, FontStyle.Bold), accent, right - S(114), y + S(5), S(114), true);
            if (price == null) continue;
            string amount = (price.Provisional ? "≈ " : "") + price.Number + " " + CurrencyText.Short(price.Currency);
            var font = WindowTheme.Sans(9f, FontStyle.Bold);
            int space = Math.Min(S(162), TextRenderer.MeasureText(g, amount, font).Width);
            if (CurrencyIcons.Get(price.Currency) is { } icon) g.DrawImage(icon, right - space - S(21), y + S(30), S(20), S(20));
            TextAt(amount, font, Color.White, right - space, y + S(29), space, true);
        }
    }
}
