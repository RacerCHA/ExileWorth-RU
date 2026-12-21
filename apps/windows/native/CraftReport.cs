namespace ExileWorth.Windows;

/// <summary>A read-only report. Shares scrolling with the listings and never takes focus from the game.</summary>
internal sealed class CraftReport : ScrollList
{
    private const TextFormatFlags Wrap = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.TextBoxControl;
    private readonly List<(string Text, bool Heading, int Height)> rows = [];
    private string? summary;
    private int measuredWidth;

    public CraftReport()
    {
        AccessibleName = "План крафта";
        AccessibleRole = AccessibleRole.Document;
        Dock = DockStyle.Fill;
        BackColor = WindowTheme.Overlay;
        Font = WindowTheme.Sans(10f);
    }

    protected override int Count => rows.Count;
    protected override int RowHeight => this.Px(23);
    protected override int HeightOf(int index) => rows[index].Height;
    private Font HeadingFont => WindowTheme.Sans(10f, FontStyle.Bold);

    public void ShowSummary(string? value, string placeholder)
    {
        if (Placeholder != placeholder) Placeholder = placeholder;
        if (summary == value) return;
        summary = value;
        AccessibleDescription = value;
        MeasureRows();
        Reset();
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (measuredWidth != Width) MeasureRows();
    }

    private void MeasureRows()
    {
        measuredWidth = Width;
        rows.Clear();
        if (summary is null || Width < this.Px(30)) return;
        var available = new Size(Width - this.Px(8), int.MaxValue);
        foreach (var line in summary.AsSpan().EnumerateLines())
        {
            bool heading = line.StartsWith("## ");
            string text = (heading ? line[3..] : line).Trim().ToString();
            int height = text.Length == 0 ? this.Px(9)
                : TextRenderer.MeasureText(text, heading ? HeadingFont : Font, available, Wrap).Height + this.Px(7);
            rows.Add((text, heading, height));
        }
    }

    protected override void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered)
    {
        var row = rows[index];
        if (row.Text.Length == 0) return;
        bounds.Y += this.Px(3);
        TextRenderer.DrawText(g, row.Text, row.Heading ? HeadingFont : Font, bounds,
            row.Heading ? WindowTheme.AccentSoftText : WindowTheme.Body, Wrap);
    }
}
