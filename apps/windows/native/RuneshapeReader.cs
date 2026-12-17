using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace ExileWorth.Windows;

internal static class RuneshapeReader
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Bounds { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(nint window, out Bounds bounds);

    // One local crop after a failed game copy. Only this foreground game's visible bounds.
    public static async Task<string[]> ReadAsync(nint game)
    {
        if (GameHotkey.ForegroundGame() != game || !GetWindowRect(game, out var b)) return [];
        var cursor = Cursor.Position;
        var bounds = Rectangle.Intersect(Rectangle.FromLTRB(b.Left, b.Top, b.Right, b.Bottom),
            Screen.FromPoint(cursor).Bounds);
        if (!bounds.Contains(cursor)) return [];
        // Keep the whole vertical list in frame even when hovering its first/last entry.
        int width = Math.Min(2100, bounds.Width), height = Math.Min(2100, bounds.Height);
        var area = new Rectangle(Math.Clamp(cursor.X - width / 2, bounds.Left, bounds.Right - width),
            Math.Clamp(cursor.Y - height / 2, bounds.Top, bounds.Bottom - height), width, height);
        using var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(image))
        {
            if (GameHotkey.ForegroundGame() != game) return [];
            g.CopyFromScreen(area.Location, Point.Empty, area.Size);
        }
        if (GameHotkey.ForegroundGame() != game) return [];
        var pixels = new byte[area.Width * area.Height];
        var bits = image.LockBits(new Rectangle(Point.Empty, area.Size), ImageLockMode.ReadOnly, image.PixelFormat);
        try
        {
            var row = new byte[area.Width * 4];
            for (int y = 0; y < area.Height; y++)
            {
                Marshal.Copy(bits.Scan0 + y * bits.Stride, row, 0, row.Length);
                for (int x = 0; x < area.Width; x++) pixels[y * area.Width + x] = row[x * 4 + 1];
            }
        }
        finally { image.UnlockBits(bits); }

        var info = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "node.exe"))
        {
            CreateNoWindow = true, UseShellExecute = false, RedirectStandardInput = true,
            StandardInputEncoding = new UTF8Encoding(false), RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
        };
        info.Environment.Remove("NODE_OPTIONS");
        info.Environment.Remove("NODE_PATH");
        info.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "runeshapes.cjs"));
        info.ArgumentList.Add(area.Width.ToString());
        info.ArgumentList.Add(area.Height.ToString());
        using var reader = Process.Start(info) ?? throw new IOException("Cannot start the Runeshape reader.");
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(22));
        try
        {
            await reader.StandardInput.BaseStream.WriteAsync(pixels, limit.Token);
            reader.StandardInput.Close();
            string result = await reader.StandardOutput.ReadToEndAsync(limit.Token);
            await reader.WaitForExitAsync(limit.Token);
            if (reader.ExitCode != 0) throw new IOException("Runeshape reader failed. Check that the full archive was extracted.");
            return JsonSerializer.Deserialize<string[]>(result) ?? [];
        }
        catch (OperationCanceledException) { throw new TimeoutException("Runeshape reading timed out. Hover the reward and retry."); }
        finally { if (!reader.HasExited) reader.Kill(); }
    }
}
