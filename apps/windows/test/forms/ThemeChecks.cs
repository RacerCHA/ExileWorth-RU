using ExileWorth.Windows;

internal static class ThemeChecks
{
    public static void Verify()
    {
        WindowTheme.ApplyTheme("vaalRed");
        if (WindowTheme.ThemeName != "midnight" || WindowTheme.IsLight)
            throw new Exception("Legacy default did not migrate to sapphire.");

        using var card = new Card { Edge = WindowTheme.AccentBorder };
        var title = new Label { ForeColor = WindowTheme.AccentText };
        var minimum = new TextBox { Text = "45", BackColor = WindowTheme.Sunken, ForeColor = WindowTheme.Body };
        card.Controls.Add(title);
        card.Controls.Add(minimum);
        void Repaint() => WindowTheme.Repaint(card);
        WindowTheme.ThemeChanged += Repaint;
        try
        {
            foreach (var theme in WindowTheme.Themes)
            {
                WindowTheme.ApplyTheme(theme.Id);
                if (card.BackColor != WindowTheme.Card || card.Edge != WindowTheme.AccentBorder
                    || title.ForeColor != WindowTheme.AccentText || minimum.ForeColor != WindowTheme.Body
                    || minimum.BackColor != WindowTheme.Sunken || minimum.Text != "45")
                    throw new Exception($"Switching theme {theme.Id} left stale controls or changed input.");
                Readable(WindowTheme.ActionText, WindowTheme.Action);
                Readable(WindowTheme.ActionText, WindowTheme.ActionHover);
                Readable(WindowTheme.AccentSoftText, WindowTheme.AccentFill);
                Readable(WindowTheme.AccentText, WindowTheme.AccentFillHover);
                Readable(WindowTheme.Faint, WindowTheme.Raised);
                foreach (Color text in new[] { WindowTheme.Body, WindowTheme.Dim, WindowTheme.Gold, WindowTheme.UpText, WindowTheme.Down })
                    Readable(text, WindowTheme.Overlay);
            }
        }
        finally
        {
            WindowTheme.ThemeChanged -= Repaint;
            WindowTheme.ApplyTheme(null);
        }

        using var logo = new Bitmap(32, 32);
        using (var graphics = Graphics.FromImage(logo))
            BrandMark.Draw(graphics, new Rectangle(0, 0, logo.Width, logo.Height));
        Color center = logo.GetPixel(16, 16);
        if (center.A == 0 || center.B <= center.R || logo.GetPixel(0, 0).A != 0)
            throw new Exception("Expected a blue gem with transparent corners.");
        Console.WriteLine("PASS: live theme switching, contrast and embedded logo");
    }

    private static void Readable(Color text, Color background)
    {
        static double Linear(double c) => c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
        static double Luminance(Color c) =>
            0.2126 * Linear(c.R / 255.0) + 0.7152 * Linear(c.G / 255.0) + 0.0722 * Linear(c.B / 255.0);
        double a = Luminance(text), b = Luminance(background);
        double ratio = (Math.Max(a, b) + 0.05) / (Math.Min(a, b) + 0.05);
        if (ratio < 4.5)
            throw new Exception($"{WindowTheme.ThemeName} has insufficient contrast ({ratio:F2}) for {text} on {background}.");
    }
}
