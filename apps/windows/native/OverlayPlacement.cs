using System.IO;
using System.Drawing;
using System.Text.Json;

namespace ExileWorth.Windows;

/// <summary>Offsets within the display's working area, recorded at the DPI used by the window.</summary>
internal sealed record OverlayPlacement(string Display, int Dpi, int X, int Y, int Width, int Height)
{
    internal const int DefaultWidth = 520;
    internal const int DefaultHeight = 860;
    private const int MinimumWidth = 460;
    private const int MinimumHeight = 430;

    private static readonly string SettingsPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Vaaluation", "overlay-placement.json");

    public static OverlayPlacement Capture(string display, Rectangle area, int dpi, Rectangle bounds) =>
        new(display, dpi, bounds.X - area.X, bounds.Y - area.Y, bounds.Width, bounds.Height);

    public static Rectangle FirstOpen(Rectangle area, int dpi, Point cursor, bool nearCursor)
    {
        int width = DefaultWidth * dpi / 96, height = DefaultHeight * dpi / 96;
        int inset = 12 * dpi / 96;
        int x = area.Right - width - inset, y = area.Top + inset;
        if (nearCursor && area.Contains(cursor))
        {
            int gap = 18 * dpi / 96;
            x = cursor.X + gap + width <= area.Right ? cursor.X + gap : cursor.X - gap - width;
            y = cursor.Y + gap;
        }
        return Fit(new Rectangle(x, y, width, height), area, dpi);
    }

    public Rectangle Restore(Rectangle area, int dpi)
    {
        int Scale(int value) => (int)Math.Round((double)value * dpi / Dpi);
        return Fit(new Rectangle(area.X + Scale(X), area.Y + Scale(Y), Scale(Width), Scale(Height)), area, dpi);
    }

    public static Rectangle Fit(Rectangle desired, Rectangle area, int dpi)
    {
        int width = Math.Min(area.Width, Math.Max(MinimumWidth * dpi / 96, desired.Width));
        int height = Math.Min(area.Height, Math.Max(MinimumHeight * dpi / 96, desired.Height));
        int x = Math.Clamp(desired.X, area.Left, area.Right - width);
        int y = Math.Clamp(desired.Y, area.Top, area.Bottom - height);
        return new Rectangle(x, y, width, height);
    }

    // Resize from either bottom corner, keeping the opposite top corner stationary.
    public static Rectangle Resize(Rectangle start, Rectangle area, int dpi, Point delta, bool fromLeft)
    {
        int maxWidth = fromLeft ? start.Right - area.Left : area.Right - start.Left;
        int width = Math.Min(maxWidth, Math.Max(MinimumWidth * dpi / 96, start.Width + (fromLeft ? -delta.X : delta.X)));
        int height = Math.Min(area.Bottom - start.Top, Math.Max(MinimumHeight * dpi / 96, start.Height + delta.Y));
        return Fit(new Rectangle(fromLeft ? start.Right - width : start.X, start.Y, width, height), area, dpi);
    }

    public static OverlayPlacement? Load(string? path = null)
    {
        try
        {
            var value = JsonSerializer.Deserialize<OverlayPlacement>(File.ReadAllText(path ?? SettingsPath));
            if (value is { Dpi: >= 48 and <= 960, Width: > 0 and <= 100000, Height: > 0 and <= 100000,
                X: >= 0 and <= 100000, Y: >= 0 and <= 100000, Display.Length: > 0 }) return value;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { }
        return null;
    }

    public void Save(string? path = null)
    {
        path ??= SettingsPath;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(this));
            File.Move(path + ".tmp", path, overwrite: true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
}
