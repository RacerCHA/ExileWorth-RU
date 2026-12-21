using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

/// <summary>Opaque WinForms surfaces for the desktop and game overlay.</summary>
internal static class WindowTheme
{
    public static bool IsLight { get; private set; }

    private static Color Rgb(int rgb) => Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
    private static Color Tone(int night, int day) => Rgb(IsLight ? day : night);

    public static Color Window => Tone(0x080E18, 0xE2EAF5);
    public static Color Rail => Tone(0x0C1524, 0xEAF0F9);
    public static Color Background => Tone(0x0A111D, 0xF2F6FB);
    public static Color Overlay => Tone(0x0D1522, 0xF6F9FE);
    public static Color Card => Tone(0x121E30, 0xFFFFFF);
    public static Color Raised => Tone(0x19283E, 0xF3F7FC);
    public static Color Sunken => Tone(0x080F1A, 0xE9EFF7);
    public static Color Chip => Tone(0x152338, 0xF7FAFF);
    public static Color Hover => Tone(0x213451, 0xE0EAF8);

    public static Color Hairline => Tone(0x1C2A3F, 0xDCE5F0);
    public static Color Border => Tone(0x243650, 0xCFDBEB);
    public static Color BorderStrong => Tone(0x354A67, 0xADBED5);
    public static Color RimLight => Tone(0x2F425D, 0xC4D3E5);

    public static Color Foreground => Tone(0xF1F7FF, 0x0C1C32);
    public static Color Body => Tone(0xD5E3F8, 0x203754);
    public static Color Secondary => Tone(0xB6C8E1, 0x364E6B);
    public static Color Muted => Tone(0xA3B5D0, 0x465F7B);
    public static Color Dim => Tone(0x8FA6C4, 0x4C6583);
    public static Color Faint => Tone(0x8199B8, 0x566D89);
    public static Color Disabled => Tone(0x596C89, 0x899AB2);

    // Price movement and presence are distinct from the blue action colour.
    public static Color Up => Tone(0x8FAE6A, 0x326F38);
    public static Color UpText => Tone(0xB3D197, 0x246435);
    public static Color Down => Tone(0xD99859, 0xA24F17);
    public static Color Gold => Tone(0xF2CF95, 0x855307);

    public static Color Accent { get; private set; }
    public static Color AccentText { get; private set; }
    public static Color Action { get; private set; }
    public static Color ActionText { get; private set; }
    public static Color ActionHover { get; private set; }
    public static Color ActionEdge { get; private set; }
    public static Color AccentFill { get; private set; }
    public static Color AccentFillHover { get; private set; }
    public static Color AccentBorder { get; private set; }
    public static Color AccentSoftText { get; private set; }
    public static Color Glow { get; private set; }
    public static string ThemeName { get; private set; } = "midnight";

    // Keep saved accent choices. An unset theme and the former red default
    // both resolve to the first blue palette.
    public static readonly (string Id, string Label, Color Accent, Color AccentText, Color Action, Color ActionText)[] Themes =
    [
        ("midnight", "Сапфир", Rgb(0x378AFE), Rgb(0x79BFFF), Rgb(0x1762D3), Color.White),
        ("dayBlue", "Светлая", Rgb(0x2273D9), Rgb(0x094FA4), Rgb(0x125DBF), Color.White),
        ("coldSteel", "Сталь", Rgb(0x8FB8D8), Rgb(0xA9CCE6), Rgb(0x568BC0), Rgb(0x091522)),
        ("emberGold", "Золото", Rgb(0xD9B25F), Rgb(0xE7C880), Rgb(0xE7B859), Rgb(0x211505)),
        ("verdantRot", "Зелень", Rgb(0x9EC872), Rgb(0xB6D992), Rgb(0x396C38), Color.White),
        ("vaalViolet", "Фиолетовый", Rgb(0xB48AD9), Rgb(0xC9A8E6), Rgb(0x7347A1), Color.White),
        ("boneAsh", "Пепел", Rgb(0xD8D3C8), Rgb(0xE6E2DA), Rgb(0xB9B2A6), Rgb(0x0F0F10)),
    ];

    public static event Action? ThemeChanged;
    static WindowTheme() => ApplyTheme(null, notify: false);

    // WinForms stores colours on already-created controls. Rebind the old
    // token values on a switch, including hidden pages, without replacing
    // controls or resetting the item, scroll position or edited minimums.
    private static Color[] Tokens() => [Window, Rail, Background, Overlay, Card, Raised, Sunken, Chip, Hover,
        Hairline, Border, BorderStrong, RimLight, Foreground, Body, Secondary, Muted, Dim, Faint, Disabled,
        Up, UpText, Down, Gold, AccentText, AccentFill, AccentBorder, AccentSoftText];
    private static readonly Dictionary<Color, Color> Replacement = [];

    public static void ApplyTheme(string? id, bool notify = true)
    {
        var theme = Themes.FirstOrDefault(entry => entry.Id == id);
        if (theme.Id is null) theme = Themes[0];
        var old = Tokens();
        ThemeName = theme.Id;
        IsLight = theme.Id == "dayBlue";
        Accent = theme.Accent;
        AccentText = theme.AccentText;
        Action = theme.Action;
        ActionText = theme.ActionText;
        ActionHover = Mix(Action, ActionText == Color.White ? Color.Black : Color.White, 0.1);
        ActionEdge = Mix(Action, IsLight ? Color.Black : Color.White, 0.24);
        AccentFill = Mix(Card, Accent, IsLight ? 0.13 : 0.23);
        AccentFillHover = Mix(Card, Accent, IsLight ? 0.19 : 0.31);
        AccentBorder = Mix(Card, Accent, IsLight ? 0.68 : 0.58);
        AccentSoftText = Mix(AccentText, Foreground, IsLight ? 0.1 : 0.64);
        Glow = Accent;
        if (!notify) return;
        Replacement.Clear();
        var current = Tokens();
        for (int i = 0; i < old.Length; i++)
            if (old[i] != current[i]) Replacement[old[i]] = current[i];
        try { ThemeChanged?.Invoke(); }
        finally { Replacement.Clear(); }
    }

    public static Color Mix(Color from, Color to, double amount) => Color.FromArgb(
        (int)Math.Round(from.R + (to.R - from.R) * amount),
        (int)Math.Round(from.G + (to.G - from.G) * amount),
        (int)Math.Round(from.B + (to.B - from.B) * amount));

    /// <summary>A round swatch for theme pickers.</summary>
    public static Bitmap Swatch(Color color, int size)
    {
        var bitmap = new Bitmap(size, size);
        using var g = Graphics.FromImage(bitmap);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var brush = new SolidBrush(color);
        g.FillEllipse(brush, 1, 1, size - 3, size - 3);
        return bitmap;
    }

    /// <summary>Repaints a window and everything in it after a theme change.</summary>
    public static void Repaint(Control root)
    {
        if (Replacement.TryGetValue(root.BackColor, out var surface)) root.BackColor = surface;
        if (Replacement.TryGetValue(root.ForeColor, out var text)) root.ForeColor = text;
        if (root is Card card && Replacement.TryGetValue(card.Edge, out var edge)) card.Edge = edge;
        foreach (Control child in root.Controls) Repaint(child);
        root.Invalidate();
    }

    public static readonly string SansFamily = Pick("Segoe UI Variable Text", "Segoe UI");
    public static readonly string DisplayFamily = Pick("Segoe UI Variable Display", "Segoe UI Semibold", "Segoe UI");
    public static readonly string MonoFamily = Pick("Cascadia Mono", "Cascadia Code", "Consolas");

    private static readonly Dictionary<(string, float, FontStyle), Font> FontCache = [];

    public static Font Sans(float size, FontStyle style = FontStyle.Regular) => Get(SansFamily, size, style);
    public static Font Display(float size, FontStyle style = FontStyle.Bold) => Get(DisplayFamily, size, style);
    public static Font Mono(float size, FontStyle style = FontStyle.Regular) => Get(MonoFamily, size, style);

    private static Font Get(string family, float size, FontStyle style)
    {
        var key = (family, size, style);
        if (!FontCache.TryGetValue(key, out var font))
            FontCache[key] = font = new Font(family, size, style, GraphicsUnit.Point);
        return font;
    }

    private static string Pick(params string[] names)
    {
        using var installed = new System.Drawing.Text.InstalledFontCollection();
        var available = installed.Families.Select(family => family.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return names.FirstOrDefault(available.Contains) ?? SystemFonts.MessageBoxFont?.FontFamily.Name ?? "Segoe UI";
    }

    /// <summary>Scales a 96-DPI length to the control's monitor.</summary>
    public static int Px(this Control control, int value) => value * control.DeviceDpi / 96;

    public static GraphicsPath Rounded(Rectangle bounds, int radius)
    {
        int diameter = Math.Min(radius * 2, Math.Min(bounds.Width, bounds.Height));
        var path = new GraphicsPath();
        if (diameter < 2)
        {
            path.AddRectangle(bounds);
            return path;
        }
        path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }

    public static void FillRounded(Graphics graphics, Rectangle bounds, int radius, Color fill, Color? edge = null)
    {
        if (bounds.Width < 1 || bounds.Height < 1) return;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using var shape = Rounded(bounds, radius);
        using var brush = new SolidBrush(fill);
        graphics.FillPath(brush, shape);
        if (edge is { } line)
        {
            using var pen = new Pen(line);
            graphics.DrawPath(pen, shape);
        }
    }

    public static void Text(Graphics graphics, string text, Font font, Rectangle bounds, Color color,
        TextFormatFlags flags = TextFormatFlags.VerticalCenter) =>
        TextRenderer.DrawText(graphics, text, font, bounds, color,
            flags | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine);

    public static Color PresenceColor(string presence) => presence.ToLowerInvariant() switch
    {
        "online" => Up,
        "afk" => Down,
        _ => Disabled,
    };

    public static string ShortCurrency(string currency) => CurrencyText.Short(currency);

    public static readonly System.Globalization.CultureInfo Russian = System.Globalization.CultureInfo.GetCultureInfo("ru-RU");
    public static string Amount(double value) =>
        value >= 100 ? value.ToString("#,0", Russian)
        : value >= 10 ? value.ToString("0.#", Russian)
        : value.ToString("0.##", Russian);

    public static string ExchangeAmount(double value) => value.ToString("G4", Russian);

    /// <summary>Native title bar whose caption matches the window, with Windows 11 rounding.</summary>
    public static void ApplyTitleBar(nint handle, Color caption)
    {
        int enabled = IsLight ? 0 : 1;
        _ = DwmSetWindowAttribute(handle, 20, ref enabled, sizeof(int)); // immersive dark mode
        int rounded = 2;
        _ = DwmSetWindowAttribute(handle, 33, ref rounded, sizeof(int)); // round corners
        int color = ColorTranslator.ToWin32(caption);
        _ = DwmSetWindowAttribute(handle, 35, ref color, sizeof(int)); // caption colour (Win11)
        int border = ColorTranslator.ToWin32(Border);
        _ = DwmSetWindowAttribute(handle, 34, ref border, sizeof(int)); // border colour (Win11)
    }

    /// <summary>Rounded corners and an accent rim for borderless popups on Windows 11.</summary>
    public static void ApplyPopupFrame(nint handle)
    {
        int rounded = 2;
        _ = DwmSetWindowAttribute(handle, 33, ref rounded, sizeof(int));
        int border = ColorTranslator.ToWin32(AccentBorder);
        _ = DwmSetWindowAttribute(handle, 34, ref border, sizeof(int));
    }

    public static ContextMenuStrip Menu() => new ThemedMenu()
    {
        Renderer = new OverlayMenuRenderer(),
        BackColor = Raised,
        ForeColor = Body,
        ShowImageMargin = false,
        ShowCheckMargin = true,
        Font = Sans(9.5f),
        Padding = new Padding(4),
    };

    private sealed class ThemedMenu : ContextMenuStrip
    {
        protected override void OnOpening(System.ComponentModel.CancelEventArgs e)
        {
            BackColor = Raised;
            ForeColor = Body;
            base.OnOpening(e);
        }
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(nint window, int attribute, ref int value, int size);
}

internal sealed class OverlayMenuRenderer() : ToolStripProfessionalRenderer(new OverlayMenuColors())
{
    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        e.TextColor = e.Item.Enabled ? (e.Item.Selected ? WindowTheme.Foreground : WindowTheme.Body) : WindowTheme.Faint;
        base.OnRenderItemText(e);
    }

    protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
    {
        var box = e.ImageRectangle;
        using var pen = new Pen(WindowTheme.AccentText, 1.6f);
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.DrawLines(pen, [
            new Point(box.Left + box.Width / 5, box.Top + box.Height / 2),
            new Point(box.Left + box.Width * 2 / 5, box.Top + box.Height * 7 / 10),
            new Point(box.Left + box.Width * 4 / 5, box.Top + box.Height * 3 / 10),
        ]);
    }

    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
    {
        bool current = e.Item is ToolStripMenuItem { Checked: true };
        if (!e.Item.Enabled || (!current && !e.Item.Selected)) return;
        var bounds = new Rectangle(2, 0, e.Item.Width - 4, e.Item.Height - 1);
        var fill = current ? (e.Item.Selected ? WindowTheme.AccentFillHover : WindowTheme.AccentFill)
            : WindowTheme.Hover;
        WindowTheme.FillRounded(e.Graphics, bounds, 5, fill);
    }

    private sealed class OverlayMenuColors : ProfessionalColorTable
    {
        public override Color ToolStripDropDownBackground => WindowTheme.Raised;
        public override Color MenuBorder => WindowTheme.BorderStrong;
        public override Color MenuItemBorder => Color.Transparent;
        public override Color MenuItemSelected => WindowTheme.AccentFill;
        public override Color ImageMarginGradientBegin => WindowTheme.Raised;
        public override Color ImageMarginGradientMiddle => WindowTheme.Raised;
        public override Color ImageMarginGradientEnd => WindowTheme.Raised;
        public override Color CheckBackground => Color.Transparent;
        public override Color CheckSelectedBackground => Color.Transparent;
        public override Color CheckPressedBackground => Color.Transparent;
        public override Color SeparatorDark => WindowTheme.Border;
        public override Color SeparatorLight => WindowTheme.Border;
    }
}
