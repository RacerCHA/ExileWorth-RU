using System.Drawing.Drawing2D;
using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

/// <summary>
/// A rounded surface. Its BackColor is the fill, so child controls inherit it
/// and blend in without any transparency tricks.
/// </summary>
internal class Card : Panel
{
    public int Radius { get; set; } = 10;
    public Color Edge { get; set; } = WindowTheme.Border;
    public bool RimLight { get; set; } = true;

    public Card()
    {
        DoubleBuffered = true;
        ResizeRedraw = true;
        BackColor = WindowTheme.Card;
        Padding = new Padding(16);
        Margin = new Padding(0, 0, 0, 12);
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        e.Graphics.Clear(Parent?.BackColor ?? WindowTheme.Background);
        var bounds = new Rectangle(0, 0, Width - 1, Height - 1);
        int radius = this.Px(Radius);
        WindowTheme.FillRounded(e.Graphics, bounds, radius, BackColor, Edge);
        if (!RimLight || bounds.Width < radius * 2) return;
        // The top rim light that makes a surface read as glass on macOS.
        using var rim = new Pen(WindowTheme.RimLight);
        e.Graphics.DrawLine(rim, bounds.Left + radius, bounds.Top, bounds.Right - radius, bounds.Top);
    }

    public override Size GetPreferredSize(Size proposedSize)
    {
        if (!AutoSize || Controls.Count == 0) return base.GetPreferredSize(proposedSize);
        Size content = Controls[0].GetPreferredSize(new Size(Math.Max(0, proposedSize.Width - Padding.Horizontal), 0));
        return new Size(proposedSize.Width > 0 ? proposedSize.Width : content.Width + Padding.Horizontal,
            content.Height + Padding.Vertical);
    }
}

internal enum ButtonKind { Primary, Secondary, Ghost, Nav, Tab, Chip, Icon, Accent, Launcher }

/// <summary>One owner-drawn button for every role, so states look the same everywhere.</summary>
internal sealed class FlatButton : Button
{
    private bool hovered, pressed;
    private bool selected;
    private Image? image;
    private string? badge;

    public ButtonKind Kind { get; }
    public string? Glyph { get; init; }
    public string? Hint { get; set; }

    public bool Selected
    {
        get => selected;
        set { selected = value; AccessibleDescription = value ? "Выбрано" : null; Invalidate(); }
    }

    public bool IconOnRight { get; set; }
    public Image? Icon
    {
        get => image;
        set { image = value; if (AutoSize) PerformLayout(); Invalidate(); }
    }

    public string? Badge
    {
        get => badge;
        set { badge = value; Invalidate(); }
    }

    public FlatButton(ButtonKind kind, string text = "")
    {
        Kind = kind;
        Text = text;
        AccessibleName = text;
        FlatStyle = FlatStyle.Flat;
        FlatAppearance.BorderSize = 0;
        UseVisualStyleBackColor = false;
        DoubleBuffered = true;
        Cursor = Cursors.Hand;
        AutoSize = kind != ButtonKind.Nav;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        Margin = kind switch
        {
            ButtonKind.Nav => new Padding(0, 0, 0, 3),
            ButtonKind.Tab or ButtonKind.Chip or ButtonKind.Icon or ButtonKind.Accent => new Padding(0, 0, 4, 0),
            _ => new Padding(0, 0, 8, 0),
        };
        Font = kind switch
        {
            ButtonKind.Primary or ButtonKind.Tab or ButtonKind.Launcher => WindowTheme.Sans(9.5f, FontStyle.Bold),
            ButtonKind.Accent => WindowTheme.Sans(8.5f, FontStyle.Bold),
            ButtonKind.Chip => WindowTheme.Sans(8.5f),
            ButtonKind.Icon => WindowTheme.Sans(10f),
            _ => WindowTheme.Sans(9.5f),
        };
    }

    public override Size GetPreferredSize(Size proposedSize)
    {
        Size text = string.IsNullOrEmpty(Text) ? Size.Empty
            : TextRenderer.MeasureText(Text, Font, Size.Empty, TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
        int icon = image is null ? 0 : this.Px(Kind == ButtonKind.Chip ? 16 : 18);
        int gap = icon > 0 && text.Width > 0 ? this.Px(5) : 0;
        (int padX, int height) = Kind switch
        {
            ButtonKind.Primary or ButtonKind.Secondary or ButtonKind.Ghost => (16, 34),
            ButtonKind.Tab => (12, 26),
            ButtonKind.Chip => (icon > 0 && text.Width == 0 ? 5 : 8, 24),
            ButtonKind.Accent => (12, 24),
            ButtonKind.Icon => (0, 26),
            _ => (12, 38),
        };
        if (Kind == ButtonKind.Icon) return new Size(this.Px(26), this.Px(26));
        int badgeWidth = badge is null ? 0 : this.Px(22);
        return new Size(text.Width + icon + gap + badgeWidth + this.Px(padX) * 2, this.Px(height));
    }

    protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hovered = true; Invalidate(); }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hovered = pressed = false; Invalidate(); }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); pressed = true; Invalidate(); }
    protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); pressed = false; Invalidate(); }
    protected override void OnEnabledChanged(EventArgs e) { base.OnEnabledChanged(e); Invalidate(); }
    protected override void OnTextChanged(EventArgs e) { base.OnTextChanged(e); AccessibleName ??= Text; Invalidate(); }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(Parent?.BackColor ?? WindowTheme.Background);
        var bounds = new Rectangle(0, 0, Width - 1, Height - 1);
        if (bounds.Width < 2 || bounds.Height < 2) return;
        if (Kind == ButtonKind.Launcher)
        {
            DrawLauncher(g, bounds);
            return;
        }
        if (Kind == ButtonKind.Nav)
        {
            NavRow.Paint(g, bounds, Text, Glyph, Hint, selected, hovered, Focused && ShowFocusCues,
                Parent?.BackColor ?? WindowTheme.Rail, DeviceDpi / 96f, 1f);
            return;
        }

        (Color? fill, Color? edge, Color text) = Kind switch
        {
            ButtonKind.Primary or ButtonKind.Accent => (
                (Color?)(!Enabled ? WindowTheme.AccentFill : hovered ? WindowTheme.ActionHover : WindowTheme.Action),
                (Color?)(Enabled ? WindowTheme.ActionEdge : WindowTheme.AccentBorder),
                Enabled ? WindowTheme.ActionText : WindowTheme.Muted),
            ButtonKind.Secondary => (
                hovered && Enabled ? WindowTheme.Hover : WindowTheme.Raised,
                selected ? WindowTheme.AccentBorder : WindowTheme.BorderStrong,
                Enabled ? WindowTheme.Body : WindowTheme.Faint),
            ButtonKind.Ghost => (
                hovered && Enabled ? WindowTheme.Hover : null,
                null,
                Enabled ? WindowTheme.Secondary : WindowTheme.Faint),
            ButtonKind.Nav or ButtonKind.Tab => (
                selected ? (hovered ? WindowTheme.AccentFillHover : WindowTheme.AccentFill) : hovered ? WindowTheme.Hover : null,
                selected ? WindowTheme.AccentBorder : null,
                selected ? WindowTheme.AccentSoftText : hovered ? WindowTheme.Body : WindowTheme.Muted),
            ButtonKind.Chip or ButtonKind.Icon when selected || Kind == ButtonKind.Chip => (
                selected ? WindowTheme.AccentFill : hovered && Enabled ? WindowTheme.Hover : WindowTheme.Chip,
                selected ? WindowTheme.AccentBorder : WindowTheme.Border,
                selected ? WindowTheme.AccentSoftText : Enabled ? WindowTheme.Secondary : WindowTheme.Faint),
            _ => (
                hovered && Enabled ? WindowTheme.Hover : null,
                null,
                Enabled ? (hovered ? WindowTheme.Foreground : WindowTheme.Muted) : WindowTheme.Faint),
        };
        if (pressed && Enabled && fill is { } pressedFill)
            fill = ControlPaint.Dark(pressedFill, 0.02f);
        if (Focused && ShowFocusCues) edge = WindowTheme.AccentText;

        int radius = this.Px(Kind switch { ButtonKind.Nav => 9, ButtonKind.Chip or ButtonKind.Tab or ButtonKind.Icon or ButtonKind.Accent => 6, _ => 8 });
        if (fill is { } solid) WindowTheme.FillRounded(g, bounds, radius, solid, edge);
        else if (edge is { } line) WindowTheme.FillRounded(g, bounds, radius, Parent?.BackColor ?? WindowTheme.Background, line);

        var content = bounds;
        Size measured = string.IsNullOrEmpty(Text) ? Size.Empty
            : TextRenderer.MeasureText(Text, Font, Size.Empty, TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
        int iconSize = image is null ? 0 : this.Px(Kind == ButtonKind.Chip ? 16 : 18);
        int gap = iconSize > 0 && measured.Width > 0 ? this.Px(5) : 0;
        int badgeWidth = badge is null ? 0 : this.Px(22);
        int total = iconSize + gap + measured.Width + badgeWidth;
        int x = bounds.Left + (bounds.Width - total) / 2;
        if (image is not null)
        {
            var target = new Rectangle(x, bounds.Top + (bounds.Height - iconSize) / 2, iconSize, iconSize);
            // DrawImageDisabled uses the PNG's native dimensions and clips large CDN icons.
            PriceArt.DrawFitted(g, image, target);
            x += iconSize + gap;
        }
        if (measured.Width > 0)
        {
            WindowTheme.Text(g, Text, Font, new Rectangle(x, bounds.Top, measured.Width + 2, bounds.Height + 1), text);
            x += measured.Width;
        }
        if (badge is not null) DrawBadge(g, new Rectangle(x, bounds.Top, badgeWidth, bounds.Height));
    }

    private void DrawLauncher(Graphics g, Rectangle bounds)
    {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var shape = WindowTheme.Rounded(bounds, this.Px(8));
        var top = pressed ? WindowTheme.AccentFill : hovered ? WindowTheme.AccentFillHover : WindowTheme.Raised;
        using var fill = new LinearGradientBrush(bounds, top, WindowTheme.Sunken, 90f);
        using var rim = new Pen(hovered ? WindowTheme.AccentText : WindowTheme.AccentBorder,
            Math.Max(1f, DeviceDpi / 96f));
        g.FillPath(fill, shape);
        g.DrawPath(rim, shape);

        // Reserve the same square at the anchor on either side of the label.
        int side = Height;
        int left = IconOnRight ? Width - side : 0;
        int inset = this.Px(3);
        BrandMark.Draw(g, new Rectangle(left + inset, inset, side - 2 * inset, side - 2 * inset));
        if (Width <= side || Text.Length == 0) return;
        var label = new Rectangle(IconOnRight ? 0 : side, 0, Width - side, Height);
        WindowTheme.Text(g, Text, Font, label, WindowTheme.Foreground,
            TextFormatFlags.VerticalCenter | TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPadding);
    }

    private void DrawBadge(Graphics g, Rectangle area)
    {
        if (badge is null) return;
        int height = this.Px(15);
        int width = Math.Max(height, TextRenderer.MeasureText(badge, WindowTheme.Mono(7f, FontStyle.Bold)).Width + this.Px(4));
        var pill = new Rectangle(area.Right - width, area.Top + (area.Height - height) / 2, width, height);
        WindowTheme.FillRounded(g, pill, height / 2, WindowTheme.AccentText);
        WindowTheme.Text(g, badge, WindowTheme.Mono(7f, FontStyle.Bold), pill, WindowTheme.Sunken,
            TextFormatFlags.VerticalCenter | TextFormatFlags.HorizontalCenter);
    }
}

/// <summary>
/// One sidebar row. Shared by the live control and the --render-sidebar
/// diagnostic, so the diagnostic shows exactly what users get at each scale.
/// </summary>
internal static class NavRow
{
    /// <param name="scale">Pixel scale (DPI / 96).</param>
    /// <param name="fontScale">1 for a live control, whose fonts already follow its DPI;
    /// equal to <paramref name="scale"/> when emulating a scale on a 96-DPI bitmap.</param>
    public static Layout Paint(Graphics g, Rectangle bounds, string text, string? glyph, string? hint,
        bool selected, bool hovered, bool focused, Color back, float scale, float fontScale)
    {
        int Px(float value) => (int)Math.Round(value * scale);
        Color? fill = selected ? (hovered ? WindowTheme.AccentFillHover : WindowTheme.AccentFill) : hovered ? WindowTheme.Hover : null;
        Color? edge = focused ? WindowTheme.AccentText : selected ? WindowTheme.AccentBorder : null;
        if (fill is { } solid) WindowTheme.FillRounded(g, bounds, Px(9), solid, edge);
        else if (edge is { } line) WindowTheme.FillRounded(g, bounds, Px(9), back, line);

        var content = Rectangle.FromLTRB(bounds.Left + Px(12), bounds.Top, bounds.Right - Px(10), bounds.Bottom);
        var layout = new Layout();
        if (glyph is not null)
        {
            int size = Px(16);
            var iconBox = new Rectangle(content.Left, content.Top + (content.Height - size) / 2, size, size);
            LineIcons.Draw(g, glyph, iconBox, selected ? WindowTheme.AccentSoftText : hovered ? WindowTheme.Body : WindowTheme.Dim,
                (int)Math.Round(96 * scale));
            content = Rectangle.FromLTRB(iconBox.Right + Px(12), content.Top, content.Right, content.Bottom);
        }

        // Reserve the hint's width first, so the label and hint can never overlap.
        int labelRight = content.Right;
        if (hint is not null && (selected || hovered || hint == "НОВОЕ"))
        {
            var hintFont = WindowTheme.Mono(7.5f * fontScale);
            int hintWidth = TextRenderer.MeasureText(g, hint, hintFont, Size.Empty, TextFormatFlags.NoPadding).Width;
            var hintBox = Rectangle.FromLTRB(content.Right - hintWidth, content.Top, content.Right, content.Bottom);
            TextRenderer.DrawText(g, hint, hintFont, hintBox, selected ? WindowTheme.AccentSoftText : WindowTheme.Faint,
                TextFormatFlags.VerticalCenter | TextFormatFlags.Right | TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
            labelRight = hintBox.Left - Px(8);
            layout.HintWidth = hintWidth;
        }
        var labelFont = selected ? WindowTheme.Sans(9.5f * fontScale, FontStyle.Bold) : WindowTheme.Sans(9.5f * fontScale);
        layout.LabelWidth = TextRenderer.MeasureText(g, text, labelFont, Size.Empty, TextFormatFlags.NoPadding).Width;
        layout.LabelSpace = labelRight - content.Left;
        TextRenderer.DrawText(g, text, labelFont, Rectangle.FromLTRB(content.Left, content.Top, labelRight, content.Bottom),
            selected ? WindowTheme.AccentSoftText : hovered ? WindowTheme.Body : WindowTheme.Muted,
            TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
        return layout;
    }

    /// <summary>Measured widths, so the diagnostic can prove nothing is clipped.</summary>
    internal sealed class Layout
    {
        public int LabelWidth, LabelSpace, HintWidth;
        public bool Fits => LabelWidth <= LabelSpace;
    }
}

/// <summary>Small outline icons for the sidebar, drawn as vectors so they never clip.</summary>
internal static class LineIcons
{
    public static void Draw(Graphics g, string name, Rectangle box, Color color, int dpi)
    {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var pen = new Pen(color, 1.6f * dpi / 96) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };
        float x = box.Left, y = box.Top, w = box.Width;
        PointF P(float px, float py) => new(x + px * w, y + py * w);
        RectangleF R(float left, float top, float right, float bottom) =>
            RectangleF.FromLTRB(x + left * w, y + top * w, x + right * w, y + bottom * w);
        switch (name)
        {
            case "sparkle":
                g.DrawPolygon(pen, new PointF[] { P(.42f,.08f), P(.55f,.42f), P(.85f,.54f), P(.55f,.66f),
                    P(.42f,.98f), P(.30f,.66f), P(.01f,.54f), P(.30f,.42f) });
                g.DrawLine(pen,P(.82f,.02f),P(.82f,.28f));
                g.DrawLine(pen,P(.69f,.15f),P(.95f,.15f));
                break;
            case "home":
                g.DrawLines(pen, [P(.04f,.46f), P(.5f,.07f), P(.96f,.46f)]);
                g.DrawLines(pen, [P(.18f,.36f), P(.18f,.92f), P(.82f,.92f), P(.82f,.36f)]);
                break;
            case "search":
                g.DrawEllipse(pen, R(0.08f, 0.08f, 0.68f, 0.68f));
                g.DrawLine(pen, P(0.6f, 0.6f), P(0.92f, 0.92f));
                break;
            case "trades":
                g.DrawLine(pen, P(0.08f, 0.32f), P(0.88f, 0.32f));
                g.DrawLines(pen, [P(0.68f, 0.12f), P(0.88f, 0.32f), P(0.68f, 0.52f)]);
                g.DrawLine(pen, P(0.92f, 0.7f), P(0.12f, 0.7f));
                g.DrawLines(pen, [P(0.32f, 0.5f), P(0.12f, 0.7f), P(0.32f, 0.9f)]);
                break;
            case "currency":
                g.DrawEllipse(pen, R(0.06f, 0.06f, 0.94f, 0.94f));
                g.DrawEllipse(pen, R(0.3f, 0.3f, 0.7f, 0.7f));
                break;
            case "settings":
                g.DrawEllipse(pen, R(0.36f, 0.36f, 0.64f, 0.64f));
                for (int tooth = 0; tooth < 8; tooth++)
                {
                    double angle = tooth * Math.PI / 4;
                    float cos = (float)Math.Cos(angle), sin = (float)Math.Sin(angle);
                    g.DrawLine(pen, P(0.5f + cos * 0.3f, 0.5f + sin * 0.3f), P(0.5f + cos * 0.44f, 0.5f + sin * 0.44f));
                }
                g.DrawEllipse(pen, R(0.2f, 0.2f, 0.8f, 0.8f));
                break;
            case "about":
                g.DrawEllipse(pen, R(0.06f, 0.06f, 0.94f, 0.94f));
                g.DrawLine(pen, P(0.5f, 0.46f), P(0.5f, 0.72f));
                using (var dot = new SolidBrush(color))
                {
                    float r = 0.07f * w;
                    g.FillEllipse(dot, x + 0.5f * w - r, y + 0.3f * w - r, r * 2, r * 2);
                }
                break;
        }
    }
}

/// <summary>A macOS-style switch.</summary>
internal sealed class Toggle : CheckBox
{
    public Toggle()
    {
        AutoSize = false;
        Cursor = Cursors.Hand;
        DoubleBuffered = true;
        Size = new Size(40, 22);
        Margin = new Padding(0);
    }

    protected override void OnCreateControl()
    {
        base.OnCreateControl();
        Size = new Size(this.Px(40), this.Px(22));
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(Parent?.BackColor ?? WindowTheme.Card);
        var track = new Rectangle(0, 0, Width - 1, Height - 1);
        WindowTheme.FillRounded(g, track, track.Height / 2,
            Checked ? WindowTheme.Action : WindowTheme.Sunken,
            Checked ? WindowTheme.ActionEdge : (Focused && ShowFocusCues ? WindowTheme.AccentText : WindowTheme.BorderStrong));
        int knob = Height - this.Px(6);
        int x = Checked ? Width - knob - this.Px(3) : this.Px(3);
        using var brush = new SolidBrush(Checked ? WindowTheme.ActionText : WindowTheme.Muted);
        g.FillEllipse(brush, x, this.Px(3), knob - 1, knob - 1);
    }
}

/// <summary>A single-line input with a rounded, sunken frame.</summary>
internal sealed class TextField : Panel
{
    public TextBox Input { get; } = new()
    {
        BorderStyle = BorderStyle.None,
        BackColor = WindowTheme.Sunken,
        ForeColor = WindowTheme.Foreground,
        Dock = DockStyle.Fill,
    };

    public TextField(string? placeholder = null)
    {
        DoubleBuffered = true;
        ResizeRedraw = true;
        BackColor = WindowTheme.Sunken;
        Padding = new Padding(10, 8, 10, 6);
        Height = 34;
        Input.Font = WindowTheme.Sans(10f);
        if (placeholder is not null) Input.PlaceholderText = placeholder;
        Input.GotFocus += (_, _) => Invalidate();
        Input.LostFocus += (_, _) => Invalidate();
        Controls.Add(Input);
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        e.Graphics.Clear(Parent?.BackColor ?? WindowTheme.Card);
        WindowTheme.FillRounded(e.Graphics, new Rectangle(0, 0, Width - 1, Height - 1), this.Px(7),
            WindowTheme.Sunken, Input.Focused ? WindowTheme.AccentBorder : WindowTheme.BorderStrong);
    }
}

/// <summary>Use the same faceted C as the tray, shortcuts and installer.</summary>
internal sealed class BrandMark : Control
{
    private static readonly Bitmap Mark = LoadMark();

    private static Bitmap LoadMark()
    {
        using var stream = typeof(BrandMark).Assembly.GetManifestResourceStream("Brand.Overlay.ico")
            ?? throw new InvalidDataException("Brand.Overlay.ico");
        using var icon = new Icon(stream, 96, 96);
        return icon.ToBitmap();
    }

    public BrandMark(int size)
    {
        DoubleBuffered = true;
        Size = new Size(size, size);
        Margin = Padding.Empty;
        AccessibleRole = AccessibleRole.Graphic;
        AccessibleName = "CHApoe Overlay";
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.Clear(Parent?.BackColor ?? WindowTheme.Background);
        Draw(e.Graphics, ClientRectangle);
    }

    public static void Draw(Graphics g, Rectangle bounds)
    {
        var state = g.Save();
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        g.DrawImage(Mark, bounds);
        g.Restore(state);
    }
}

/// <summary>
/// A painted, scrolling list. One control instead of dozens of children keeps
/// the overlay cheap to redraw and free of focusable widgets.
/// </summary>
internal abstract class ScrollList : Control
{
    private int offset, hover = -1;
    private bool dragging;
    private int dragStart, dragOffset;
    private string placeholder = "";

    protected ScrollList()
    {
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer |
            ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true);
        BackColor = WindowTheme.Card;
        TabStop = false;
    }

    public event Action<int, Point>? RowClicked;

    public string Placeholder
    {
        get => placeholder;
        set { placeholder = value; Invalidate(); }
    }

    protected abstract int Count { get; }
    protected abstract int RowHeight { get; }
    /// <summary>Rows may grow, for example to show a whisper's prepared replies.</summary>
    protected virtual int HeightOf(int index) => RowHeight;
    protected virtual int HeaderHeight => 0;
    protected int HoverIndex => hover;
    protected abstract void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered);
    protected virtual void DrawHeader(Graphics g, Rectangle bounds) { }

    /// <summary>Total height of every row, used to size compact lists to their content.</summary>
    public int ContentHeight
    {
        get
        {
            int total = 0;
            for (int index = 0; index < Count; index++) total += HeightOf(index);
            return total;
        }
    }

    private int ViewHeight => Math.Max(0, Height - HeaderHeight);
    private int MaxOffset => Math.Max(0, ContentHeight - ViewHeight);

    protected int TopOf(int index)
    {
        int top = 0;
        for (int row = 0; row < index; row++) top += HeightOf(row);
        return HeaderHeight + top - offset;
    }

    protected void Reset()
    {
        offset = 0;
        hover = -1;
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(BackColor);
        int header = HeaderHeight;
        if (header > 0) DrawHeader(g, new Rectangle(0, 0, Width, header));
        if (Count == 0)
        {
            if (placeholder.Length > 0)
                TextRenderer.DrawText(g, placeholder, WindowTheme.Sans(9.5f),
                    Rectangle.FromLTRB(this.Px(8), header, Width - this.Px(8), Height), WindowTheme.Dim,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix);
            return;
        }
        offset = Math.Clamp(offset, 0, MaxOffset);
        g.SetClip(new Rectangle(0, header, Width, ViewHeight));
        int top = header - offset;
        for (int index = 0; index < Count && top <= Height; index++)
        {
            int height = HeightOf(index);
            if (top + height >= header)
                DrawRow(g, index, new Rectangle(0, top, Width - this.Px(8), height), index == hover);
            top += height;
        }
        g.ResetClip();
        if (MaxOffset > 0)
        {
            var thumb = Thumb();
            WindowTheme.FillRounded(g, thumb, thumb.Width / 2, dragging ? WindowTheme.Foreground : WindowTheme.Muted);
        }
    }

    private Rectangle Thumb()
    {
        int track = ViewHeight;
        int length = Math.Max(this.Px(24), track * track / Math.Max(1, ContentHeight));
        int top = HeaderHeight + (track - length) * offset / Math.Max(1, MaxOffset);
        return new Rectangle(Width - this.Px(5), top, this.Px(4), length);
    }

    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        ScrollWheel(e.Delta);
        // Keep the wheel over this list, even when the game retains keyboard focus.
        if (e is HandledMouseEventArgs handled) handled.Handled = true;
    }

    internal void ScrollWheel(int delta) => Scroll(-delta * RowHeight * 2 / 120);

    protected void Scroll(int by)
    {
        int next = Math.Clamp(offset + by, 0, MaxOffset);
        if (next == offset) return;
        offset = next;
        Invalidate();
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (MaxOffset > 0 && e.X >= Width - this.Px(10))
        {
            dragging = true;
            dragStart = e.Y;
            dragOffset = offset;
            Capture = true;
        }
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (dragging)
        {
            dragging = false;
            Capture = false;
            Invalidate();
            return;
        }
        int index = IndexAt(e.Location);
        if (e.Button == MouseButtons.Left && index >= 0)
            ClickRow(index, new Point(e.X, e.Y - TopOf(index)));
    }

    protected virtual void ClickRow(int index, Point local) => RowClicked?.Invoke(index, local);

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (dragging)
        {
            int track = ViewHeight - Thumb().Height;
            if (track > 0) { offset = Math.Clamp(dragOffset + (e.Y - dragStart) * MaxOffset / track, 0, MaxOffset); Invalidate(); }
            return;
        }
        int index = IndexAt(e.Location);
        if (index != hover) { hover = index; Invalidate(); }
        Cursor = index >= 0 && IsClickable(index, new Point(e.X, e.Y - TopOf(index))) ? Cursors.Hand : Cursors.Default;
    }

    protected virtual bool IsClickable(int index, Point local) => false;

    protected override void OnMouseLeave(EventArgs e)
    {
        base.OnMouseLeave(e);
        if (hover != -1) { hover = -1; Invalidate(); }
    }

    protected int IndexAt(Point point)
    {
        if (!ClientRectangle.Contains(point) || point.Y < HeaderHeight || point.X >= Width - this.Px(8)) return -1;
        int top = HeaderHeight - offset;
        for (int index = 0; index < Count; index++)
        {
            int height = HeightOf(index);
            if (point.Y < top + height) return point.Y >= top ? index : -1;
            top += height;
        }
        return -1;
    }
}

internal static class PriceArt
{
    // Match the complete reward name before translating the price suffix.
    // "Perfect Chaos Orb" must not be reduced to the ordinary orb.
    private static readonly Regex Reward = new(
        @"^(?<prefix>(?:★ ЛУЧШЕЕ(?: ИЗ ВИДИМЫХ)? +|Возможно, +)?(?:\d+× +)?)(?<item>[^·\r\n]+?)(?<price> +·[^\r\n]*)",
        RegexOptions.Multiline | RegexOptions.CultureInvariant);

    public static string RewardText(string text) => Reward.Replace(text, match =>
        match.Groups["prefix"].Value + CurrencyText.Name(match.Groups["item"].Value) +
        CurrencyText.Localize(match.Groups["price"].Value));

    public static IEnumerable<(int Index, string Item)> RewardIcons(string text)
    {
        foreach (Match match in Reward.Matches(text))
            yield return (match.Index, match.Groups["item"].Value);
    }

    // Use the Russian name whenever the measured line allows it without
    // shrinking or clipping the actual amount.
    public static string Unit(Graphics g, string id, Font font, int width, string? amount = null)
    {
        string name = amount == null ? CurrencyText.Name(id) : CurrencyText.Counted(id, amount);
        return TextRenderer.MeasureText(g, name, font, Size.Empty, TextFormatFlags.NoPadding).Width <= width
            ? name : CurrencyText.Short(id);
    }

    // The trade site serves both square currency and tall or wide equipment art.
    public static void DrawFitted(Graphics g, Image image, Rectangle box)
    {
        if (box.Width <= 0 || box.Height <= 0) return;
        double scale = Math.Min((double)box.Width / image.Width, (double)box.Height / image.Height);
        int width = Math.Max(1, (int)Math.Round(image.Width * scale));
        int height = Math.Max(1, (int)Math.Round(image.Height * scale));
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(image, box.Left + (box.Width - width) / 2, box.Top + (box.Height - height) / 2, width, height);
    }

    public static Rectangle WithIcon(Control control, Graphics g, string? id, Rectangle box, int size = 18, string? matchedUrl = null)
    {
        int side = Math.Min(control.Px(size), box.Height);
        int space = side + control.Px(5);
        if (side <= 0 || box.Width <= space || id is null) return box;
        var image = matchedUrl == null ? CurrencyIcons.Get(id) : CurrencyIcons.GetUrl(matchedUrl);
        if (image == null) return box;
        DrawFitted(g, image, new Rectangle(box.Left, box.Top + (box.Height - side) / 2, side, side));
        return Rectangle.FromLTRB(box.Left + space, box.Top, box.Right, box.Bottom);
    }
}

/// <summary>Local assessment, exchange rates and live offers share one scroll position.</summary>
internal sealed class ListingView : ScrollList
{
    private IReadOnlyList<Listing> listings = [];
    private readonly bool compact;

    public ListingView(bool compact)
    {
        this.compact = compact;
        AccessibleName = "Объявления";
        AccessibleRole = AccessibleRole.Table;
        CurrencyIcons.Changed += Invalidate;
    }

    // A single set of rows drives painting, scrolling and hit testing. Only
    // Offer rows can emit RowClicked, with their index in the original result.
    private enum Kind { Factors, Factor, Market, Offer, Facts, Fact, Hint }
    private readonly List<(Kind Kind, int Index)> rows = [];
    private GearFactor[] factors = [];
    private (string Caption, string Value, string? Currency)[] facts = [];
    private int maxPoints = 1, pressedRow = -1;
    private QuickEstimate? previewValue;
    public QuickEstimate? Preview
    {
        get => previewValue;
        set
        {
            if (ReferenceEquals(value, previewValue)) return;
            previewValue = value;
            AccessibleDescription = value?.Describe();
            factors = value?.Factors?.OrderByDescending(f => f.Kind == "build")
                .ThenByDescending(f => f.Points).ToArray() ?? [];
            maxPoints = Math.Max(1, factors.Select(f => Math.Abs(f.Points)).DefaultIfEmpty().Max());
            facts = value?.Facts() ?? [];
            Rebuild();
        }
    }

    public bool ShowLevel { get; init; } = true;
    public bool Exchange { get; set; }
    /// <summary>The currency exchange rows are priced in: chaos on PoE 1, exalted on PoE 2.</summary>
    public string ExchangeUnit { get; set; } = "chaos";

    public IReadOnlyList<Listing> Listings
    {
        get => listings;
        set
        {
            if (ReferenceEquals(value, listings)) return;
            listings = value;
            Rebuild();
        }
    }

    private void Rebuild()
    {
        rows.Clear();
        pressedRow = -1;
        if (factors.Length > 0) rows.Add((Kind.Factors, 0));
        for (int i = 0; i < factors.Length; i++) rows.Add((Kind.Factor, i));
        // For equipment put GGG prices directly after the breakdown. For
        // currencies the stack conversions and bulk quotes come first.
        if (factors.Length == 0) AddFacts();
        if (Preview is not null && listings.Count > 0) rows.Add((Kind.Market, 0));
        for (int i = 0; i < listings.Count; i++) rows.Add((Kind.Offer, i));
        if (factors.Length > 0) AddFacts();
        if (Preview is not null && listings.Count == 0) rows.Add((Kind.Hint, 0));
        Reset();
    }

    private void AddFacts()
    {
        if (facts.Length > 0) rows.Add((Kind.Facts, 0));
        for (int i = 0; i < facts.Length; i++) rows.Add((Kind.Fact, i));
    }

    protected override int Count => rows.Count;
    protected override int RowHeight => this.Px(compact ? 24 : 30);
    protected override int HeaderHeight => Preview is null ? this.Px(compact ? 24 : 28) : 0;
    protected override int HeightOf(int index) => rows[index].Kind switch
    {
        Kind.Factor => this.Px(23),
        Kind.Offer => RowHeight,
        Kind.Fact => this.Px(34),
        Kind.Hint => this.Px(72),
        _ => this.Px(30)
    };

    protected override void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered)
    {
        var (kind, position) = rows[index];
        int pad = this.Px(8);
        var text = Rectangle.Inflate(bounds, -pad, 0);
        if (text.Width <= 0) return;
        switch (kind)
        {
            case Kind.Market:
                DrawHeader(g, bounds);
                break;
            case Kind.Offer:
                DrawOffer(g, position, bounds, hovered);
                break;
            case Kind.Factors:
                string date = Preview?.BuildDate is { } d ? "    ·    БИЛДЫ " + d : "";
                WindowTheme.Text(g, "ВКЛАД В ЦЕННОСТЬ" + date, WindowTheme.Sans(8, FontStyle.Bold), text, WindowTheme.AccentSoftText);
                break;
            case Kind.Factor:
                DrawFactor(g, factors[position], text);
                break;
            case Kind.Facts:
                string heading = Preview?.Bulk is { Length: > 0 } ? "ПАРТИИ И КУРС БИРЖИ"
                    : Preview?.DivineRate is > 0 || Preview?.ChaosRate is > 0
                        ? listings.Count > 0 ? "ОРИЕНТИР ПО КУРСУ БИРЖИ" : "ПО КУРСУ БИРЖИ"
                        : "ПОПУЛЯРНОСТЬ БИЛДА";
                WindowTheme.Text(g, heading, WindowTheme.Sans(8, FontStyle.Bold), text, WindowTheme.AccentSoftText);
                break;
            case Kind.Fact:
                WindowTheme.FillRounded(g, Rectangle.Inflate(bounds, 0, -this.Px(2)), this.Px(6), WindowTheme.Raised);
                var (caption, value, currency) = facts[position];
                var number = WindowTheme.Sans(9f, FontStyle.Bold);
                text = PriceArt.WithIcon(this, g, currency, text);
                int right = Math.Min(text.Width * 3 / 5,
                    TextRenderer.MeasureText(g, value, number, Size.Empty, TextFormatFlags.NoPadding).Width + pad);
                WindowTheme.Text(g, caption, WindowTheme.Sans(9f),
                    Rectangle.FromLTRB(text.Left, text.Top, text.Right - right - pad, text.Bottom), WindowTheme.Secondary);
                WindowTheme.Text(g, value, number, Rectangle.FromLTRB(text.Right - right, text.Top, text.Right, text.Bottom),
                    WindowTheme.Foreground, TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                break;
            case Kind.Hint:
                string hint = string.IsNullOrEmpty(Placeholder) ? Preview!.Hint : Placeholder;
                TextRenderer.DrawText(g, CurrencyText.Localize(hint), WindowTheme.Sans(9.5f),
                    Rectangle.Inflate(text, 0, -pad), WindowTheme.Secondary,
                    TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
                break;
        }
    }

    private void DrawFactor(Graphics g, GearFactor factor, Rectangle text)
    {
        int bar = text.Width / 4, right = this.Px(43), bx = text.Right - right - bar;
        var fill = factor.Kind == "build" ? WindowTheme.UpText : factor.Kind == "combo" ? WindowTheme.Gold : WindowTheme.Accent;
        WindowTheme.Text(g, factor.Label, WindowTheme.Sans(9f),
            Rectangle.FromLTRB(text.Left, text.Top, bx - this.Px(6), text.Bottom), WindowTheme.Body, TextFormatFlags.NoPadding | TextFormatFlags.VerticalCenter);
        if (bar > 0)
        {
            var meter = new Rectangle(bx, text.Top + text.Height / 2 - this.Px(2), bar, this.Px(4));
            WindowTheme.FillRounded(g, meter, this.Px(2), WindowTheme.BorderStrong);
            if (factor.Points != 0)
            {
                meter.Width = Math.Clamp(bar * Math.Abs(factor.Points) / maxPoints, 1, bar);
                WindowTheme.FillRounded(g, meter, this.Px(2), fill);
            }
        }
        WindowTheme.Text(g, factor.Points.ToString("+0;-0;0"), WindowTheme.Mono(9f, FontStyle.Bold),
            new Rectangle(text.Right - right, text.Y, right, text.Height), WindowTheme.Foreground,
            TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
    }

    private (Rectangle price, Rectangle level, Rectangle account, Rectangle age) Columns(Rectangle row)
    {
        int pad = this.Px(compact ? 4 : 10);
        int priceWidth = Math.Clamp(row.Width * 39 / 100, this.Px(106), this.Px(184));
        int levelWidth = ShowLevel && !Exchange ? this.Px(42) : 0;
        int ageWidth = this.Px(58);
        var price = new Rectangle(row.Left + pad, row.Top, priceWidth, row.Height);
        var level = new Rectangle(price.Right, row.Top, levelWidth, row.Height);
        var age = new Rectangle(row.Right - pad - ageWidth, row.Top, ageWidth, row.Height);
        var account = Rectangle.FromLTRB(level.Right + this.Px(12), row.Top, age.Left - this.Px(6), row.Bottom);
        return (price, level, account, age);
    }

    protected override void DrawHeader(Graphics g, Rectangle bounds)
    {
        var (price, level, account, age) = Columns(new Rectangle(0, bounds.Top, Width - this.Px(8), bounds.Height));
        var font = WindowTheme.Mono(7f);
        var flags = TextFormatFlags.VerticalCenter;
        if (Exchange) price = PriceArt.WithIcon(this, g, ExchangeUnit, price, 16);
        string label = Exchange ? $"GGG · {CurrencyText.Short(ExchangeUnit).ToUpperInvariant()} / ШТ." : "ЦЕНЫ GGG";
        WindowTheme.Text(g, label, WindowTheme.Sans(8, FontStyle.Bold), price, WindowTheme.AccentSoftText, flags);
        if (ShowLevel && !Exchange) WindowTheme.Text(g, "УР.", font, level, WindowTheme.Faint, flags | TextFormatFlags.Right);
        WindowTheme.Text(g, "АККАУНТ", font, Rectangle.FromLTRB(account.Left + this.Px(11), account.Top, account.Right, account.Bottom), WindowTheme.Faint, flags);
        WindowTheme.Text(g, Exchange ? "ЗАПАС" : "ДАВНОСТЬ", font, age, WindowTheme.Faint, flags | TextFormatFlags.Right);
        using var line = new Pen(WindowTheme.Hairline);
        g.DrawLine(line, 0, bounds.Bottom - 1, Width - this.Px(8), bounds.Bottom - 1);
    }

    private void DrawOffer(Graphics g, int index, Rectangle bounds, bool hovered)
    {
        var listing = listings[index];
        if (hovered && listing.Whisper is not null)
            WindowTheme.FillRounded(g, Rectangle.Inflate(bounds, 0, -1), this.Px(5), WindowTheme.Hover);
        var (price, level, account, age) = Columns(bounds);

        price = PriceArt.WithIcon(this, g, listing.Currency, price, compact ? 17 : 19);
        string amount = Exchange ? WindowTheme.ExchangeAmount(listing.Amount) : WindowTheme.Amount(listing.Amount);
        var amountFont = WindowTheme.Mono(compact ? 9f : 9.5f, FontStyle.Bold);
        var unitFont = WindowTheme.Sans(compact ? 8f : 8.5f);
        int amountWidth = TextRenderer.MeasureText(g, amount, amountFont, Size.Empty, TextFormatFlags.NoPadding).Width;
        const TextFormatFlags flags = TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.PreserveGraphicsClipping;
        WindowTheme.Text(g, amount, amountFont, price, WindowTheme.Foreground, flags);
        var unit = Rectangle.FromLTRB(price.Left + amountWidth + this.Px(4), bounds.Top, price.Right, bounds.Bottom);
        if (unit.Width > 0) WindowTheme.Text(g, PriceArt.Unit(g, listing.Currency, unitFont, unit.Width, amount),
            unitFont, unit, WindowTheme.Secondary, flags);

        if (ShowLevel && !Exchange)
            WindowTheme.Text(g, listing.Ilvl?.ToString() ?? "—", WindowTheme.Mono(8.5f), level, WindowTheme.Secondary,
                TextFormatFlags.VerticalCenter | TextFormatFlags.Right);

        int dot = this.Px(6);
        using (var presence = new SolidBrush(WindowTheme.PresenceColor(listing.Presence)))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.FillEllipse(presence, account.Left, bounds.Top + (bounds.Height - dot) / 2, dot, dot);
        }
        WindowTheme.Text(g, listing.AccountName, WindowTheme.Sans(compact ? 8.5f : 9f),
            Rectangle.FromLTRB(account.Left + this.Px(11), bounds.Top, account.Right, bounds.Bottom),
            listing.Presence == "offline" ? WindowTheme.Muted : WindowTheme.Body);
        WindowTheme.Text(g, Exchange ? listing.Stock?.ToString("0.##") ?? "—" : Age(listing.Indexed), WindowTheme.Mono(8f), age, WindowTheme.Dim,
            TextFormatFlags.VerticalCenter | TextFormatFlags.Right);

        if (!compact && index < listings.Count - 1)
        {
            using var line = new Pen(WindowTheme.Hairline);
            g.DrawLine(line, bounds.Left + this.Px(8), bounds.Bottom - 1, bounds.Right - this.Px(8), bounds.Bottom - 1);
        }
    }

    protected override bool IsClickable(int index, Point local) =>
        rows[index].Kind == Kind.Offer && listings[rows[index].Index].Whisper is not null;

    protected override void OnMouseDown(MouseEventArgs e)
    {
        pressedRow = e.Button == MouseButtons.Left ? IndexAt(e.Location) : -1;
        base.OnMouseDown(e);
    }

    protected override void ClickRow(int index, Point local)
    {
        // A live result may arrive between pressing a factor and releasing
        // the mouse over an offer. Rebuild invalidates the pressed row.
        if (index == pressedRow && IsClickable(index, local))
            base.ClickRow(rows[index].Index, local);
        pressedRow = -1;
    }

    public static string Age(string? indexed)
    {
        if (!DateTimeOffset.TryParse(indexed, out var then)) return "";
        double minutes = Math.Max(0, (DateTimeOffset.UtcNow - then).TotalMinutes);
        if (minutes < 60) return $"{Math.Round(minutes)} мин";
        double hours = Math.Round(minutes / 60);
        if (hours < 24) return $"{hours} ч";
        double days = Math.Round(hours / 24);
        if (days < 30) return $"{days} дн";
        double months = Math.Round(days / 30);
        return months < 12 ? $"{months} мес" : $"{Math.Round(months / 12)} г";
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) CurrencyIcons.Changed -= Invalidate;
        base.Dispose(disposing);
    }
}

/// <summary>Item modifiers as compact chips with a checkbox, like the macOS panel.</summary>
internal sealed class ModifierView : ScrollList
{
    private readonly List<(Modifier Modifier, bool Enabled)> items = [];
    private readonly bool compact;
    private readonly List<Modifier> sourceItems = [];
    private readonly ContextMenuStrip choiceMenu = WindowTheme.Menu();
    private readonly ToolTip modifierTip = new() { InitialDelay = 250, ShowAlways = true };
    private static bool IsProperty(Modifier item) => item.Key.StartsWith("base:", StringComparison.Ordinal);
    private static bool IsCombined(Modifier item) => item.Key.StartsWith("combined:", StringComparison.Ordinal);
    private static string? FilterTip(Modifier item)
    {
        if (!IsCombined(item)) return item.Tooltip;
        const string hint = "Сумма заменяет отдельные свойства. При её выборе их галочки снимаются.";
        return item.Tooltip is null ? hint : item.Tooltip + Environment.NewLine + hint;
    }
    public bool HasProperties => sourceItems.Any(IsProperty);
    public bool PropertiesOpen { get; private set; }
    public bool HasFilters => sourceItems.Count > 0;

    public void ToggleProperties()
    {
        if (!HasValidMinimums) return;
        Snapshot();
        PropertiesOpen = !PropertiesOpen;
        RebuildRows();
    }

    private void Snapshot()
    {
        foreach (var (modifier, enabled) in items)
        {
            int index = sourceItems.FindIndex(item => item.Key == modifier.Key);
            if (index >= 0) sourceItems[index] = modifier with { Enabled = enabled };
        }
    }

    private static bool CanScale(Modifier modifier) =>
        !modifier.Exact && !modifier.Key.StartsWith("base:", StringComparison.Ordinal) && modifier.Value is not null &&
        !(modifier.Value == 0 && modifier.Key.StartsWith("combined:", StringComparison.Ordinal));

    public void ApplyPreset(int percent)
    {
        foreach (var (row, field) in inputs)
        {
            var (modifier, enabled) = items[row];
            if (!enabled || !CanScale(modifier) || modifier.Value is not double value) continue;
            field.Input.Text = Math.Round(value - Math.Abs(value) * percent / 100, 2, MidpointRounding.AwayFromZero).ToString("0.########", Numbers);
        }
        Changed?.Invoke();
    }

    public bool MatchesPreset(int percent) => items.Any(item => item.Enabled && CanScale(item.Modifier)) &&
        items.Where(item => item.Enabled && CanScale(item.Modifier)).All(item =>
            Math.Abs((item.Modifier.Min ?? item.Modifier.Value!.Value) - Math.Round(item.Modifier.Value!.Value - Math.Abs(item.Modifier.Value.Value) * percent / 100, 2, MidpointRounding.AwayFromZero)) < 0.000001);

    private readonly List<(int Row, TextField Field)> inputs = [];
    private static readonly System.Globalization.CultureInfo Numbers = System.Globalization.CultureInfo.InvariantCulture;

    public ModifierView(bool compact = false)
    {
        this.compact = compact;
        AccessibleName = "Свойства предмета";
        AccessibleRole = AccessibleRole.List;
        RowClicked += (index, _) =>
        {
            var row = items[index].Modifier;
            if (row.Choices is { Length: > 0 } choices)
            {
                choiceMenu.Items.Clear();
                foreach (var option in choices)
                {
                    var entry = new ToolStripMenuItem(option.Label) { Checked = row.Choice == option.Id };
                    entry.Click += (_, _) => Choose(index, option.Id);
                    choiceMenu.Items.Add(entry);
                }
                choiceMenu.Show(this, new Point(Math.Max(0, Width - this.Px(145)), TopOf(index) + RowHeight));
                return;
            }
            SetEnabled(index, row, !items[index].Enabled);
            Invalidate();
            Changed?.Invoke();
        };
    }

    public event Action? Changed;
    private void SetEnabled(int index, Modifier row, bool enabled)
    {
        items[index] = (row, enabled);
        if (!enabled) return;
        for (int i = 0; i < items.Count; i++)
        {
            var other = items[i].Modifier;
            if (row.CombinedKeys?.Contains(other.Key) == true || other.CombinedKeys?.Contains(row.Key) == true)
                items[i] = (other, false);
        }
    }

    private void Choose(int index, string choice)
    {
        var row = items[index].Modifier;
        if (row.Choice == choice) return;
        for (int i = 0; i < items.Count; i++)
        {
            var current = items[i].Modifier;
            string? next = i == index ? choice : null;
            if (row.Key == "base:twice_corrupted" && choice == "true" && current.Key == "base:corrupted") next = "true";
            if (row.Key == "base:corrupted" && choice == "false" && current.Key == "base:twice_corrupted") next = "any";
            if (row.Key == "base:identified" && choice == "true" && current.Key == "base:unidentified_tier") items[i] = (current, false);
            if (next is not null) items[i] = (current with { Choice = next }, next != "any");
            else if ((row.Key == "base:rarity" || (row.Key == "base:identified" && choice == "false")) &&
                     !IsProperty(current) && !current.Key.StartsWith("property:", StringComparison.Ordinal))
                items[i] = (current, false);
        }
        Invalidate();
        Changed?.Invoke();
    }

    public event Action? EditingFinished;
    public event Action? EditingRequested;
    public bool Editing => inputs.Any(entry => entry.Field.ContainsFocus);
    public bool InputAtCursor => inputs.Any(entry => entry.Field.Visible &&
        entry.Field.RectangleToScreen(entry.Field.ClientRectangle).Contains(Cursor.Position));
    public bool HasValidMinimums => inputs.All(entry => TryMinimum(entry.Field.Input.Text, out _));
    private static bool TryMinimum(string text, out double value) =>
        double.TryParse(text.Replace(',', '.'), System.Globalization.NumberStyles.Float, Numbers, out value) && double.IsFinite(value);

    public void SetItems(IEnumerable<Modifier> modifiers)
    {
        choiceMenu.Close();
        sourceItems.Clear();
        sourceItems.AddRange(modifiers);
        if (!HasProperties) PropertiesOpen = false;
        RebuildRows();
    }

    private void RebuildRows()
    {
        foreach (var entry in inputs) entry.Field.Dispose();
        inputs.Clear();
        items.Clear();
        items.AddRange(sourceItems.Where(item => PropertiesOpen || !IsProperty(item))
            .OrderByDescending(IsProperty)
            // Summaries replace individual rolls. Keep them below the actual item checkboxes.
            .ThenBy(IsCombined)
            .Select(modifier => (modifier, modifier.Enabled)));
        for (int row = 0; row < items.Count; row++)
        {
            int index = row;
            var modifier = items[index].Modifier;
            if (modifier.Value is not double original) continue;
            var field = new TextField
            {
                Padding = new Padding(this.Px(6), this.Px(3), this.Px(6), 0),
                TabIndex = index,
            };
            var input = field.Input;
            input.Font = WindowTheme.Mono(compact ? 8.5f : 9f);
            input.TextAlign = HorizontalAlignment.Right;
            string bound = modifier.Exact ? "Точное значение" : modifier.Key.EndsWith("_max", StringComparison.Ordinal) ? "Максимум" : "Минимум";
            input.AccessibleName = $"{bound} {modifier.Label}";
            input.AccessibleDescription = modifier.Exact
                ? "Введите точное значение для поиска. Шаблоны его не меняют."
                : "Введите значение для поиска. Enter подтверждает, Esc возвращает исходное значение.";
            modifierTip.SetToolTip(input, FilterTip(modifier) ?? $"{bound} для «{modifier.Label}». На предмете {original:0.##}. Enter подтверждает, Esc сбрасывает.");
            input.Text = (modifier.Min ?? original).ToString("0.########", Numbers);
            input.Enter += (_, _) => input.SelectAll();
            input.MouseDown += (_, e) =>
            {
                if (e.Button != MouseButtons.Left) return;
                EditingRequested?.Invoke();
                input.Focus();
            };
            input.TextChanged += (_, _) =>
            {
                bool valid = TryMinimum(input.Text, out double minimum);
                input.ForeColor = valid ? WindowTheme.Foreground : WindowTheme.Down;
                if (valid) SetEnabled(index, items[index].Modifier with { Min = minimum }, true);
                Invalidate();
                Changed?.Invoke();
            };
            input.KeyDown += (_, e) =>
            {
                if (e.KeyCode is not (Keys.Enter or Keys.Escape)) return;
                e.SuppressKeyPress = true;
                if (e.KeyCode == Keys.Escape) input.Text = original.ToString("0.########", Numbers);
                if (HasValidMinimums)
                {
                    Parent?.Focus();
                    EditingFinished?.Invoke();
                }
            };
            inputs.Add((index, field));
            Controls.Add(field);
        }
        Reset();
        LayoutInputs();
    }

    private void LayoutInputs()
    {
        foreach (var (row, field) in inputs)
        {
            int top = TopOf(row) + (HeightOf(row) - RowHeight) / 2;
            field.Visible = top >= 0 && top + RowHeight <= Height;
            field.SetBounds(Width - this.Px(87), top + this.Px(2), this.Px(72), RowHeight - this.Px(4));
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        LayoutInputs();
    }

    // Collapsing the property editor must preserve both ticks and typed values.
    private IEnumerable<Modifier> SearchRows => items.Select(row => row.Modifier with { Enabled = row.Enabled })
        .Concat(sourceItems.Where(item => !PropertiesOpen && IsProperty(item)));
    public string[] Selected => SearchRows.Where(item => item.Enabled || item.Choices is not null)
        .Select(item => item.Choices is null ? item.Key : $"{item.Key}={item.Choice}").ToArray();
    public Dictionary<string, double> Minimums => SearchRows
        .Where(item => item.Value is not null)
        .ToDictionary(item => item.Key, item => item.Min ?? item.Value!.Value);
    public int ItemCount => items.Count;

    protected override int Count => items.Count;
    private static bool HasBreakdown(Modifier row) =>
        row.Key == "combined:elemental-resistance" && row.Tooltip != null;
    protected override int HeightOf(int index) =>
        RowHeight + (HasBreakdown(items[index].Modifier) ? this.Px(14) : 0);
    protected override int RowHeight => this.Px(compact ? 24 : 30);

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        var row = HoverIndex >= 0 ? items[HoverIndex].Modifier : null;
        string? tooltip = row is null ? null : FilterTip(row) ?? row.Label;
        if (modifierTip.GetToolTip(this) != tooltip) modifierTip.SetToolTip(this, tooltip);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { modifierTip.Dispose(); choiceMenu.Dispose(); }
        base.Dispose(disposing);
    }

    protected override bool IsClickable(int index, Point local) => true;

    protected override void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered)
    {
        var (modifier, enabled) = items[index];
        var chip = Rectangle.FromLTRB(bounds.Left, bounds.Top + this.Px(1), bounds.Right, bounds.Bottom - this.Px(1));
        WindowTheme.FillRounded(g, chip, this.Px(6), hovered ? WindowTheme.Hover : WindowTheme.Chip, WindowTheme.Hairline);
        if (modifier.Choices is { Length: > 0 } choices)
        {
            string value = choices.FirstOrDefault(option => option.Id == modifier.Choice)?.Label ?? "Любое";
            var font = WindowTheme.Sans(compact ? 8.5f : 9f);
            int choiceWidth = TextRenderer.MeasureText(g, value + "  ▾", font).Width + this.Px(16);
            int split = chip.Right - Math.Min(chip.Width / 2, Math.Max(this.Px(117), choiceWidth));
            WindowTheme.Text(g, modifier.Label, font,
                Rectangle.FromLTRB(chip.Left + this.Px(10), chip.Top, split, chip.Bottom), WindowTheme.Body);
            WindowTheme.Text(g, value + "  ▾", font,
                Rectangle.FromLTRB(split, chip.Top, chip.Right - this.Px(12), chip.Bottom),
                enabled ? WindowTheme.AccentSoftText : WindowTheme.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.Right);
            return;
        }
        int side = this.Px(compact ? 12 : 14);
        var box = new Rectangle(chip.Left + this.Px(10), chip.Top + (chip.Height - side) / 2, side, side);
        if (enabled)
        {
            WindowTheme.FillRounded(g, box, this.Px(4), WindowTheme.Action);
            using var tick = new Pen(WindowTheme.ActionText, 1.6f * DeviceDpi / 96);
            g.DrawLines(tick, [
                new Point(box.Left + side / 4, box.Top + side / 2),
                new Point(box.Left + side * 2 / 5, box.Top + side * 7 / 10),
                new Point(box.Left + side * 3 / 4, box.Top + side * 3 / 10),
            ]);
        }
        else WindowTheme.FillRounded(g, box, this.Px(4), WindowTheme.Sunken, WindowTheme.BorderStrong);
        if (HasBreakdown(modifier))
        {
            int left = box.Right + this.Px(10), right = chip.Right - this.Px(94);
            WindowTheme.Text(g, modifier.Label, WindowTheme.Sans(compact ? 8.5f : 9f),
                Rectangle.FromLTRB(left, chip.Top, right, chip.Top + RowHeight - this.Px(4)),
                enabled ? WindowTheme.Body : WindowTheme.Muted);
            WindowTheme.Text(g, modifier.Tooltip!, WindowTheme.Sans(8f),
                Rectangle.FromLTRB(left, chip.Top + RowHeight - this.Px(5), right, chip.Bottom), WindowTheme.Secondary);
            return;
        }
        WindowTheme.Text(g, modifier.Key.StartsWith("property:") ? $"{modifier.Label}: {modifier.Value:0.##}" : modifier.Label, WindowTheme.Sans(compact ? 8.5f : 9f),
            Rectangle.FromLTRB(box.Right + this.Px(10), chip.Top, chip.Right - this.Px(modifier.Value is null ? 8 : 94), chip.Bottom),
            enabled ? WindowTheme.Body : WindowTheme.Muted);

    }
}

/// <summary>
/// Recent trade whispers with the macOS actions. Every button is one game
/// command; Reply opens the prepared replies and Done only dims the row.
/// </summary>
internal sealed class TradeView : ScrollList
{
    private enum TradeAction { Invite, Trade, Thanks, Kick, Reply, Done }
    private static readonly (TradeAction Id, string Label)[] Actions =
    [
        (TradeAction.Invite, "Позвать"), (TradeAction.Trade, "Обмен"), (TradeAction.Thanks, "Спасибо"),
        (TradeAction.Kick, "Кикнуть"), (TradeAction.Reply, "Ответ"), (TradeAction.Done, "Готово"),
    ];

    private IReadOnlyList<TradeWhisper> trades = [];
    /// <summary>Every whisper read from the log; <see cref="trades"/> is what is shown.</summary>
    private IReadOnlyList<TradeWhisper> all = [];
    private readonly HashSet<string> done = [];
    private string? expanded;
    private readonly bool compact;

    public TradeView(bool compact)
    {
        this.compact = compact;
        AccessibleName = "Запросы на обмен";
        AccessibleRole = AccessibleRole.List;
        RowClicked += (index, local) => Activate(trades[index], local);
        CurrencyIcons.Changed += Invalidate;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) CurrencyIcons.Changed -= Invalidate;
        base.Dispose(disposing);
    }

    /// <summary>Raised with the whisper, the chat command, and a description of it.</summary>
    public event Action<TradeWhisper, string, string>? CommandChosen;

    /// <summary>Raised when the rows change height: new whispers, or replies opened or closed.</summary>
    public event Action? ContentChanged;

    /// <summary>Raised when Done finishes the last buy request that was still open.</summary>
    public event Action? AllDone;
    public event Action<string, bool, bool>? Handled;

    /// <summary>Whether a buy request is still waiting (not marked Done).</summary>
    public bool HasOpenRequests => Waiting(all).Count > 0;

    /// <summary>How long a buy request stays in the in-game panel without an answer.</summary>
    public static readonly TimeSpan WaitingFor = TimeSpan.FromMinutes(30);

    /// <summary>
    /// Keep the newest open request per player in each direction. The desktop keeps the full history.
    /// </summary>
    private List<TradeWhisper> Waiting(IReadOnlyList<TradeWhisper> list)
    {
        var cutoff = DateTimeOffset.UtcNow - WaitingFor;
        return list
            .Where(trade => !done.Contains(Key(trade)) &&
                (!DateTimeOffset.TryParse(trade.ReceivedAt, out var at) || at >= cutoff))
            .GroupBy(trade => $"{trade.Direction}|{trade.Character}", StringComparer.OrdinalIgnoreCase)
            .Select(group => group.First())
            .ToList();
    }

    private void Show(IReadOnlyList<TradeWhisper> list)
    {
        trades = compact ? Waiting(list) : list;
        if (expanded is not null && !trades.Any(trade => Key(trade) == expanded)) expanded = null;
        Reset();
        ContentChanged?.Invoke();
    }

    public IReadOnlyList<TradeWhisper> Trades
    {
        get => trades;
        set
        {
            all = value;
            Show(value);
        }
    }

    private static string Key(TradeWhisper trade) => $"{trade.Direction}|{trade.ReceivedAt}|{trade.Character}|{trade.Raw}";
    private bool IsExpanded(TradeWhisper trade) => expanded == Key(trade);

    protected override int Count => trades.Count;
    protected override int RowHeight => this.Px(compact ? 72 : 80);
    private int ReplyHeight => this.Px(compact ? 24 : 26);

    protected override int HeightOf(int index)
    {
        var trade = trades[index];
        return RowHeight + (IsExpanded(trade) ? (trade.Replies?.Length ?? 0) * ReplyHeight + this.Px(4) : 0);
    }

    private Rectangle ActionBounds(int action)
    {
        int pad = this.Px(10), gap = this.Px(4), height = this.Px(22);
        int available = Width - this.Px(8) - pad * 2 - gap * (Actions.Length - 1);
        int chip = Math.Min(this.Px(72), available / Actions.Length);
        return new Rectangle(pad + action * (chip + gap), RowHeight - height - this.Px(10), chip, height);
    }

    private Rectangle ReplyBounds(int reply) =>
        new(this.Px(10), RowHeight - this.Px(4) + reply * ReplyHeight, Width - this.Px(8) - this.Px(20), ReplyHeight - this.Px(3));

    private void Activate(TradeWhisper trade, Point local)
    {
        for (int action = 0; action < Actions.Length; action++)
        {
            if (!ActionBounds(action).Contains(local)) continue;
            switch (Actions[action].Id)
            {
                case TradeAction.Invite: CommandChosen?.Invoke(trade, trade.Invite, $"Пригласить {trade.Character}"); break;
                case TradeAction.Trade: CommandChosen?.Invoke(trade, trade.Trade, $"Обмен с {trade.Character}"); break;
                case TradeAction.Thanks: CommandChosen?.Invoke(trade, trade.Reply, $"Поблагодарить {trade.Character}"); break;
                case TradeAction.Kick: CommandChosen?.Invoke(trade, trade.Kick, $"Исключить {trade.Character}"); break;
                case TradeAction.Reply:
                    expanded = IsExpanded(trade) ? null : Key(trade);
                    Invalidate();
                    ContentChanged?.Invoke();
                    return;
                case TradeAction.Done:
                    bool finishing = done.Add(Key(trade));
                    if (!finishing) done.Remove(Key(trade));
                    Handled?.Invoke(Key(trade), trade.Direction == "incoming", finishing);
                    // In game a finished trade leaves the panel; the desktop page greys it out.
                    if (compact) Show(all); else Invalidate();
                    if (finishing && !HasOpenRequests) AllDone?.Invoke();
                    return;
            }
            Invalidate();
            return;
        }
        if (!IsExpanded(trade)) return;
        var replies = trade.Replies ?? [];
        for (int reply = 0; reply < replies.Length; reply++)
            if (ReplyBounds(reply).Contains(local))
                CommandChosen?.Invoke(trade, replies[reply], $"Ответить {trade.Character}");
    }

    protected override bool IsClickable(int index, Point local) =>
        Enumerable.Range(0, Actions.Length).Any(action => ActionBounds(action).Contains(local)) ||
        (IsExpanded(trades[index]) && Enumerable.Range(0, trades[index].Replies?.Length ?? 0).Any(reply => ReplyBounds(reply).Contains(local)));

    protected override void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered)
    {
        var trade = trades[index];
        bool finished = done.Contains(Key(trade));
        var card = Rectangle.FromLTRB(bounds.Left, bounds.Top + this.Px(3), bounds.Right, bounds.Bottom - this.Px(3));
        WindowTheme.FillRounded(g, card, this.Px(8), finished ? WindowTheme.Card : WindowTheme.Chip,
            hovered && !finished ? WindowTheme.BorderStrong : WindowTheme.Hairline);
        int pad = this.Px(10);
        var head = new Rectangle(card.Left + pad, card.Top + this.Px(5), card.Width - pad * 2, this.Px(18));
        bool incoming = trade.Direction == "incoming";
        string age = ListingView.Age(trade.ReceivedAt);
        WindowTheme.Text(g, (incoming ? "" : "Кому ") + trade.Character, WindowTheme.Sans(9.5f, FontStyle.Bold), head,
            finished ? WindowTheme.Faint : WindowTheme.Foreground);
        WindowTheme.Text(g, (finished ? "ГОТОВО · " : incoming ? "КУПЛЮ · " : "ОТПР. · ") + age, WindowTheme.Mono(7f), head,
            incoming && !finished ? WindowTheme.UpText : WindowTheme.Faint, TextFormatFlags.VerticalCenter | TextFormatFlags.Right);
        var summary = new Rectangle(head.Left, head.Bottom, head.Width, this.Px(17));
        summary = PriceArt.WithIcon(this, g, CurrencyText.Find(trade.Summary), summary, 16);
        WindowTheme.Text(g, CurrencyText.Localize(trade.Summary), WindowTheme.Sans(8.5f), summary,
            finished ? WindowTheme.Faint : WindowTheme.AccentText);

        var local = PointToClient(Cursor.Position);
        local.Offset(-bounds.Left, -bounds.Top);
        for (int action = 0; action < Actions.Length; action++)
        {
            var area = ActionBounds(action);
            var (id, caption) = Actions[action];
            bool active = id switch { TradeAction.Reply => IsExpanded(trade), TradeAction.Done => finished, _ => false };
            string label = id == TradeAction.Done && finished ? "Отмена" : caption;
            Chip(g, area, bounds, label, hovered && area.Contains(local), active, finished && !active);
        }
        if (!IsExpanded(trade)) return;
        var replies = trade.Replies ?? [];
        for (int reply = 0; reply < replies.Length; reply++)
        {
            var area = ReplyBounds(reply);
            string text = replies[reply];
            int space = text.IndexOf(' ');
            Chip(g, area, bounds, "↪  " + (space > 0 ? text[(space + 1)..] : text), hovered && area.Contains(local), false, false,
                TextFormatFlags.VerticalCenter | TextFormatFlags.Left);
        }
    }

    private void Chip(Graphics g, Rectangle area, Rectangle row, string label, bool over, bool active, bool dim,
        TextFormatFlags align = TextFormatFlags.VerticalCenter | TextFormatFlags.HorizontalCenter)
    {
        area.Offset(row.Left, row.Top);
        WindowTheme.FillRounded(g, area, this.Px(5),
            over || active ? WindowTheme.AccentFill : WindowTheme.Raised,
            over || active ? WindowTheme.AccentBorder : WindowTheme.Border);
        var text = align.HasFlag(TextFormatFlags.HorizontalCenter) ? area
            : Rectangle.FromLTRB(area.Left + this.Px(8), area.Top, area.Right - this.Px(6), area.Bottom);
        WindowTheme.Text(g, label, WindowTheme.Sans(8f), text,
            over || active ? WindowTheme.AccentSoftText : dim ? WindowTheme.Faint : WindowTheme.Body, align | TextFormatFlags.NoPadding);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (HoverIndex >= 0) Invalidate();
    }
}

/// <summary>
/// The overlay's currency dropdown, painted inside the overlay itself: a
/// separate popup window could take focus from the game.
/// </summary>
internal sealed class CurrencyPicker : Control
{
    private int hover = -1;
    private string? selected;

    public CurrencyPicker()
    {
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer |
            ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true);
        Visible = false;
        TabStop = false;
        AccessibleRole = AccessibleRole.MenuPopup;
        AccessibleName = "Валюта цены";
        CurrencyIcons.Changed += Invalidate;
    }

    public event Action<string?>? Chosen;

    private int RowHeight => this.Px(28);

    public void Toggle(Point at, string? current)
    {
        if (Visible) { Visible = false; return; }
        selected = current;
        int pad = this.Px(4);
        Bounds = new Rectangle(at, new Size(this.Px(204), GamePriceOverlay.CurrencyFilters.Length * RowHeight + pad * 2));
        Visible = true;
        BringToFront();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(Parent?.BackColor ?? WindowTheme.Overlay);
        WindowTheme.FillRounded(g, new Rectangle(0, 0, Width - 1, Height - 1), this.Px(8), WindowTheme.Raised, WindowTheme.BorderStrong);
        int pad = this.Px(4);
        for (int index = 0; index < GamePriceOverlay.CurrencyFilters.Length; index++)
        {
            var (label, id, _) = GamePriceOverlay.CurrencyFilters[index];
            var row = new Rectangle(pad, pad + index * RowHeight, Width - pad * 2, RowHeight);
            bool active = id == selected;
            if (index == hover || active)
                WindowTheme.FillRounded(g, row, this.Px(5), index == hover ? WindowTheme.AccentFill : WindowTheme.Hover);
            int icon = this.Px(18);
            var iconBox = new Rectangle(row.Left + this.Px(8), row.Top + (row.Height - icon) / 2, icon, icon);
            if (id is not null && CurrencyIcons.Get(id) is { } image)
                PriceArt.DrawFitted(g, image, iconBox);
            else if (id is null)
                WindowTheme.Text(g, "∗", WindowTheme.Sans(10f), iconBox, WindowTheme.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.HorizontalCenter);
            var text = Rectangle.FromLTRB(iconBox.Right + this.Px(8), row.Top, row.Right - this.Px(8), row.Bottom);
            WindowTheme.Text(g, label, WindowTheme.Sans(9f), text, active ? WindowTheme.AccentSoftText : WindowTheme.Body);
            if (active) WindowTheme.Text(g, "✓", WindowTheme.Sans(9f), text, WindowTheme.AccentText, TextFormatFlags.VerticalCenter | TextFormatFlags.Right);
        }
    }

    private int IndexAt(Point point)
    {
        int index = (point.Y - this.Px(4)) / RowHeight;
        return point.Y >= this.Px(4) && index < GamePriceOverlay.CurrencyFilters.Length ? index : -1;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        int index = IndexAt(e.Location);
        Cursor = index >= 0 ? Cursors.Hand : Cursors.Default;
        if (index != hover) { hover = index; Invalidate(); }
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        base.OnMouseLeave(e);
        hover = -1;
        Invalidate();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        int index = IndexAt(e.Location);
        if (index < 0) return;
        Visible = false;
        Chosen?.Invoke(GamePriceOverlay.CurrencyFilters[index].Id);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) CurrencyIcons.Changed -= Invalidate;
        base.Dispose(disposing);
    }
}

internal static class Ui
{
    public static Label Label(string text, Font font, Color color, bool wrap = false) => new()
    {
        Text = text,
        Font = font,
        ForeColor = color,
        AutoSize = true,
        MaximumSize = wrap ? new Size(560, 0) : Size.Empty,
        Margin = new Padding(0, 0, 0, 4),
        UseMnemonic = false,
    };

    /// <summary>Uppercase mono label, the section title style of the macOS app.</summary>
    public static Label Eyebrow(string text) => new()
    {
        Text = text.ToUpperInvariant(),
        Font = WindowTheme.Mono(7.5f),
        ForeColor = WindowTheme.Faint,
        AutoSize = true,
        Margin = new Padding(2, 6, 0, 8),
        UseMnemonic = false,
    };

    public static FlowLayoutPanel Row(params Control[] children)
    {
        var row = new FlowLayoutPanel
        {
            AutoSize = true,
            WrapContents = false,
            Margin = new Padding(0),
            Padding = new Padding(0),
        };
        row.Controls.AddRange(children);
        return row;
    }

    public static TableLayoutPanel Stack(int padding = 0)
    {
        var stack = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            ColumnCount = 1,
            AutoSize = true,
            Padding = new Padding(padding),
            Margin = new Padding(0),
        };
        stack.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        return stack;
    }

    public static T Add<T>(this TableLayoutPanel stack, T control, SizeType size = SizeType.AutoSize, float value = 0)
        where T : Control
    {
        stack.RowStyles.Add(new RowStyle(size, value));
        stack.Controls.Add(control, 0, stack.RowStyles.Count - 1);
        return control;
    }

    /// <summary>A card with a title, an optional hint, and a body.</summary>
    public static Card Section(string title, string? hint, params Control[] body)
    {
        var card = new Card { Dock = DockStyle.Top, AutoSize = true };
        var stack = Stack();
        stack.Dock = DockStyle.Top;
        stack.Add(Label(title, WindowTheme.Sans(10.5f, FontStyle.Bold), WindowTheme.Foreground));
        if (hint is not null)
        {
            var detail = Label(hint, WindowTheme.Sans(9f), WindowTheme.Muted, wrap: true);
            detail.Margin = new Padding(0, 0, 0, 12);
            stack.Add(detail);
        }
        foreach (var control in body) stack.Add(control);
        card.Controls.Add(stack);
        return card;
    }
}

/// <summary>
/// Item name on the left, the typical asking price on the right, with the
/// crimson bloom the macOS panel uses as its one piece of glow.
/// </summary>
internal sealed partial class PriceHeader : Control
{
    private string title = "CHApoe Overlay";
    private string? iconName, matchedIconUrl;
    private string meta = "";
    private TypicalPrice? typical;
    private int total;
    private bool exchange;
    private readonly bool compact;

    public PriceHeader(bool compact)
    {
        this.compact = compact;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer |
            ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true);
        AccessibleRole = AccessibleRole.StaticText;
        CurrencyIcons.Changed += Invalidate;
    }

    private Font PriceFont => WindowTheme.Mono(compact ? 14f : 20f, FontStyle.Bold);
    private Font DetailFont => WindowTheme.Mono(compact ? 7.5f : 8f);
    private Font TitleFont => compact ? WindowTheme.Display(12f) : WindowTheme.Display(17f);
    private Font MetaFont => WindowTheme.Sans(compact ? 8.5f : 9.5f);

    private static int Line(Font font) =>
        TextRenderer.MeasureText("Ag01", font, Size.Empty, TextFormatFlags.NoPadding).Height;

    /// <summary>
    /// The height both the title block and the price block need at this DPI.
    /// A fixed row height clipped the "typical · listings" line at 125–150 % scaling.
    /// </summary>
    public int MeasuredHeight
    {
        get
        {
            if (quick is not null) return QuickHeight;
            int top = this.Px(compact ? 8 : 6);
            int price = top + Line(PriceFont) + this.Px(4) + Line(DetailFont);
            int text = this.Px(compact ? 8 : 4) + Line(TitleFont) + this.Px(3) + Line(MetaFont);
            return Math.Max(price, text) + this.Px(compact ? 8 : 6);
        }
    }

    public void Show(string title, string meta, TypicalPrice? typical, int total, bool exchange = false, QuickEstimate? estimate = null,
        string? iconName = null, string? matchedIconUrl = null)
    {
        this.title = CurrencyText.Name(title);
        this.iconName = iconName ?? title;
        this.matchedIconUrl = matchedIconUrl;
        this.meta = CurrencyText.Localize(meta);
        this.typical = typical;
        this.total = total;
        this.exchange = exchange;
        quick = typical is null || estimate?.HasFactors == true ? estimate : null;
        AccessibleDescription = quick?.Describe();
        AccessibleName = typical is null ? this.title
            : $"{this.title}, {(exchange ? "курс за штуку" : "типичная цена")} {WindowTheme.Amount(typical.Amount)} {CurrencyText.Name(typical.Currency)}";
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(BackColor);
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        if (quick is not null) { DrawQuick(g, quick); return; }
        if (typical is not null)
        {
            // Keep the whole ellipse above the bottom edge so the bloom fades out
            // instead of being cut off into a visible box.
            int reach = Height * 8 / 10;
            var glow = new Rectangle(Width - this.Px(compact ? 190 : 260), -reach, this.Px(compact ? 240 : 320), reach * 2);
            using var path = new System.Drawing.Drawing2D.GraphicsPath();
            path.AddEllipse(glow);
            using var bloom = new System.Drawing.Drawing2D.PathGradientBrush(path)
            {
                CenterColor = Color.FromArgb(compact ? 64 : 52, WindowTheme.Glow),
                SurroundColors = [Color.FromArgb(0, BackColor)],
            };
            g.FillEllipse(bloom, glow);
        }

        int pad = this.Px(compact ? 12 : 4);
        int priceWidth = 0;
        if (typical is not null)
        {
            string amount = exchange ? WindowTheme.ExchangeAmount(typical.Amount) : WindowTheme.Amount(typical.Amount);
            var big = PriceFont;
            var unitFont = WindowTheme.Sans(compact ? 9f : 10.5f);
            Size amountSize = TextRenderer.MeasureText(g, amount, big, Size.Empty, TextFormatFlags.NoPadding);
            int icon = this.Px(compact ? 20 : 26);
            var image = CurrencyIcons.Get(typical.Currency);
            int iconSpace = image is null ? 0 : icon + this.Px(6);
            int room = (Width - 2 * pad) / 2 - iconSpace - amountSize.Width - this.Px(4);
            string unit = PriceArt.Unit(g, typical.Currency, unitFont, room, amount);
            Size unitSize = TextRenderer.MeasureText(g, unit, unitFont, Size.Empty, TextFormatFlags.NoPadding);
            priceWidth = iconSpace + amountSize.Width + this.Px(4) + unitSize.Width;
            int right = Width - pad;
            int top = this.Px(compact ? 8 : 6);
            int amountHeight = Line(big);
            int x = right - priceWidth;
            if (image is not null)
            {
                PriceArt.DrawFitted(g, image, new Rectangle(x, top + (amountSize.Height - icon) / 2, icon, icon));
                x += iconSpace;
            }
            TextRenderer.DrawText(g, amount, big, new Point(x, top), WindowTheme.Foreground, TextFormatFlags.NoPadding);
            TextRenderer.DrawText(g, unit, unitFont,
                new Point(x + amountSize.Width + this.Px(4), top + amountSize.Height - unitSize.Height - this.Px(1)),
                WindowTheme.Muted, TextFormatFlags.NoPadding);
            string detail = exchange ? "Оптовый обмен" : $"Объявлений · {total:N0}";
            string? detailCurrency = null;
            if (typical.Chaos is { } chaos && (chaos != typical.Amount || CurrencyText.Name(typical.Base ?? "chaos") != CurrencyText.Name(typical.Currency)))
            {
                detailCurrency = typical.Base ?? "chaos";
                detail = $"{WindowTheme.Amount(chaos)} {CurrencyText.Short(detailCurrency)} · " + detail;
            }
            Size detailSize = TextRenderer.MeasureText(g, detail, DetailFont, Size.Empty, TextFormatFlags.NoPadding);
            int detailWidth = detailSize.Width + (detailCurrency is null ? 0 : this.Px(18));
            var detailBox = new Rectangle(right - detailWidth, top + amountHeight + this.Px(4), detailWidth, detailSize.Height);
            detailBox = PriceArt.WithIcon(this, g, detailCurrency, detailBox, 13);
            WindowTheme.Text(g, detail, DetailFont, detailBox, WindowTheme.UpText, TextFormatFlags.NoPadding | TextFormatFlags.Right);
            priceWidth = Math.Max(priceWidth, detailWidth) + this.Px(16);
        }

        var titleFont = TitleFont;
        int titleTop = this.Px(compact ? 8 : 4);
        var titleBox = new Rectangle(pad, titleTop, Math.Max(0, Width - pad * 2 - priceWidth), Line(titleFont) + this.Px(2));
        WindowTheme.Text(g, title, titleFont, PriceArt.WithIcon(this, g, iconName, titleBox, compact ? 20 : 26, matchedIconUrl), WindowTheme.Foreground, TextFormatFlags.Top | TextFormatFlags.NoPadding);
        var metaBox = new Rectangle(pad, titleBox.Bottom + this.Px(1), titleBox.Width, Math.Max(0, Height - titleBox.Bottom - this.Px(1)));
        // The compact panel has room for one line; the desktop card may wrap to two.
        TextRenderer.DrawText(g, meta, MetaFont, metaBox, WindowTheme.Secondary,
            (compact ? TextFormatFlags.SingleLine : TextFormatFlags.WordBreak) |
            TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) CurrencyIcons.Changed -= Invalidate;
        base.Dispose(disposing);
    }
}
