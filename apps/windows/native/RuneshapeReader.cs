using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace ExileWorth.Windows;

internal sealed class RuneshapeReader : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Bounds { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(nint window, out Bounds bounds);

    // One local crop after a failed game copy. Only this foreground game's visible bounds.
    public async Task<string[]> ReadAsync(nint game, Action<string[]> preview)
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
        var pixels = Capture(game, area);
        if (pixels.Length == 0) return [];

        // PriceWindow serializes captures on the UI thread. Keep the model warm
        // between scans, but never reuse a pipe after a failed or timed-out frame.
        reader ??= Start();
        var process = reader;
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(22));
        try
        {
            var header = new byte[8];
            BitConverter.TryWriteBytes(header.AsSpan(), area.Width);
            BitConverter.TryWriteBytes(header.AsSpan(4), area.Height);
            var stream = process.StandardInput.BaseStream;
            await stream.WriteAsync(header, limit.Token);
            await stream.WriteAsync(pixels, limit.Token);
            await stream.FlushAsync(limit.Token);
            while (true)
            {
                var line = await process.StandardOutput.ReadLineAsync(limit.Token)
                    ?? throw new IOException("Сканирование наград прервано. Повторите попытку.");
                if (line.StartsWith('[')) return JsonSerializer.Deserialize<string[]>(line) ?? [];
                using var message = JsonDocument.Parse(line);
                if (message.RootElement.TryGetProperty("ocr", out var boxes))
                {
                    bool russian = message.RootElement.TryGetProperty("language", out var lang) && lang.GetString() == "ru";
                    bool contrast = russian && message.RootElement.TryGetProperty("contrast", out var flag) && flag.GetBoolean();
                    var engine = russian ? russianOcr : windowsOcr;
                    var labels = await engine.ReadAsync(pixels, area.Width, boxes.Deserialize<int[][]>() ?? [], contrast);
                    var reply = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(labels) + "\n");
                    await stream.WriteAsync(reply, limit.Token);
                    await stream.FlushAsync(limit.Token);
                    continue;
                }
                preview(message.RootElement.GetProperty("preview").Deserialize<string[]>() ?? []);
            }
        }
        catch (OperationCanceledException)
        {
            Dispose();
            throw new TimeoutException("Время сканирования истекло. Наведите на награду и повторите попытку.");
        }
        catch { Dispose(); throw; }
    }

    // Release the four-channel screenshot before either OCR engine runs.
    private static byte[] Capture(nint game, Rectangle area)
    {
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
        return pixels;
    }

    private readonly WindowsRewardOcr windowsOcr = new();
    // A missing English language pack must not disable the Russian fallback.
    private readonly WindowsRewardOcr russianOcr = new("ru");
    private Process? reader;

    private static Process Start()
    {
        var info = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "node.exe"))
        {
            CreateNoWindow = true, UseShellExecute = false, RedirectStandardInput = true,
            StandardInputEncoding = new UTF8Encoding(false), RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
        };
        info.Environment.Remove("NODE_OPTIONS");
        info.Environment.Remove("NODE_PATH");
        info.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "runeshapes.cjs"));
        info.ArgumentList.Add("--stream");
        info.ArgumentList.Add("--windows-ocr");
        return Process.Start(info) ?? throw new IOException("Не удалось запустить сканер наград.");
    }

    public void Dispose()
    {
        if (reader == null) return;
        try { if (!reader.HasExited) reader.Kill(); }
        catch (InvalidOperationException) { }
        finally { reader.Dispose(); reader = null; }
    }
}
