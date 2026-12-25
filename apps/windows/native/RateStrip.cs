namespace ExileWorth.Windows;

internal sealed record TickerResult(RateSnapshot? Ticker);
internal sealed record RateSnapshot(string League, long At, double ExPerDiv, double ExPerChaos, double ChaosPerDiv);

/// <summary>Three equivalents from one completed exchange hour, shared by both PC views.</summary>
internal sealed class RateStrip : Control
{
    private readonly ToolTip hint = new();
    private readonly bool sidebar;
    private RateSnapshot? snapshot;
    private readonly (string Base, string Unit)[] pairs =
        [("divine", "exalted"), ("chaos", "exalted"), ("divine", "chaos")];
    private int RowHeight => this.Px(28);

    internal RateStrip(bool sidebar)
    {
        this.sidebar = sidebar;
        DoubleBuffered = true;
        TabStop = false;
        Margin = Padding.Empty;
        Height = RowHeight * (sidebar ? 3 : 1);
        AccessibleName = "Курсы биржи PoE 2";
        CurrencyIcons.Changed += RefreshImages;
        ShowRates(null);
    }

    private void RefreshImages() => Invalidate();
    public override Size GetPreferredSize(Size proposedSize) => new(this.Px(sidebar ? 132 : 360), RowHeight * (sidebar ? 3 : 1));

    private string Value(int row)
    {
        if (snapshot == null) return "—";
        double number = row switch { 0 => snapshot.ExPerDiv, 1 => snapshot.ExPerChaos, _ => snapshot.ChaosPerDiv };
        return number.ToString(number >= 100 ? "0.#" : number >= 1 ? "0.##" : "0.####", WindowTheme.Russian);
    }

    internal void ShowRates(RateSnapshot? data)
    {
        snapshot = data;
        string time = data == null ? "Нет свежих данных для этой лиги."
            : $"{data.League} · биржа GGG · {DateTimeOffset.FromUnixTimeMilliseconds(data.At).ToLocalTime():dd.MM HH:mm}";
        string text = time + "\n" + string.Join("\n", pairs.Select((pair, i) =>
            $"1 {CurrencyText.Counted(pair.Base, "1")} ≈ {Value(i)} {CurrencyText.Counted(pair.Unit, Value(i))}"));
        AccessibleDescription = text;
        hint.SetToolTip(this, text);
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(sidebar ? WindowTheme.Card : WindowTheme.Raised);
        var font = WindowTheme.Sans(8.7f, FontStyle.Bold);
        var small = WindowTheme.Sans(8f);
        using var edge = new Pen(WindowTheme.BorderStrong);
        const TextFormatFlags flags = TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix |
            TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine;
        int cell = sidebar ? Width : Width / 3;
        for (int i = 0; i < pairs.Length; i++)
        {
            int y = sidebar ? i * RowHeight : 0;
            int x = sidebar ? 0 : i * cell;
            if (i != 0 && !sidebar) g.DrawLine(edge, x, this.Px(5), x, Height - this.Px(5));
            int icon = this.Px(20), gap = this.Px(4);
            var (basis, unit) = pairs[i];
            var left = CurrencyIcons.Get(basis);
            var right = CurrencyIcons.Get(unit);
            string value = Value(i);
            int W(string s, Font f) => TextRenderer.MeasureText(g, s, f, Size.Empty, flags).Width;
            int A(Image? image, string id) => image != null ? icon : W(CurrencyText.Short(id), small);
            int total = W("1",font) + A(left,basis) + W("≈",small) + W(value,font) + A(right,unit) + gap * 4;
            int start = x + Math.Max(0, (cell - total) / 2);
            void Label(string s, Font f, Color color)
            {
                int width = W(s,f);
                TextRenderer.DrawText(g, s, f, new Rectangle(start, y, width, RowHeight), color, flags);
                start += width + gap;
            }
            void Art(Image? image, string id)
            {
                if (image == null) { Label(CurrencyText.Short(id), small, WindowTheme.Body); return; }
                g.DrawImage(image, start, y + (RowHeight - icon) / 2, icon, icon);
                start += icon + gap;
            }
            Label("1", font, WindowTheme.Body);
            Art(left, basis);
            Label("≈", small, WindowTheme.Muted);
            Label(value, font, WindowTheme.AccentSoftText);
            Art(right, unit);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { CurrencyIcons.Changed -= RefreshImages; hint.Dispose(); }
        base.Dispose(disposing);
    }
}
