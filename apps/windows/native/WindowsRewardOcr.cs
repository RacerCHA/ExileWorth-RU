using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

namespace ExileWorth.Windows;

// Optional local reader. A portable build cannot assume WinRT activation
// or the presence of either of the Windows OCR language packs.
internal sealed class WindowsRewardOcr(string languageTag = "en")
{
    // The reader serializes scans, but WaitAsync cannot stop an outstanding
    // WinRT call. Never queue another image behind it or reuse its late rows.
    private Task<string[]?>? pending;
    private long retryAfter;

    public async Task<string[]> ReadAsync(byte[] pixels, int width, int[][] crops, bool contrast = false)
    {
        if (pending is { IsCompleted: false } || Environment.TickCount64 < retryAfter)
            return [];

        pending = Task.Run(async () =>
        {
            // Observe exceptions even when recognition outlives the deadline.
            try { return await RecognizeAsync(pixels, width, crops, contrast); }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine(ex.Message);
                return null;
            }
        });
        try
        {
            var rows = await pending.WaitAsync(TimeSpan.FromMilliseconds(languageTag == "ru" ? 1200 : 500));
            if (rows != null) return rows;
            retryAfter = Environment.TickCount64 + 60_000;
        }
        catch (TimeoutException)
        {
            retryAfter = Environment.TickCount64 + 10_000;
        }
        // [] skips only this frame. A null reply disables OCR in the worker.
        return [];
    }

    private async Task<string[]?> RecognizeAsync(byte[] pixels, int width, int[][] crops, bool contrast)
    {
        var engine = OcrEngine.AvailableRecognizerLanguages
            .Where(language => language.LanguageTag.Split('-')[0].Equals(languageTag, StringComparison.OrdinalIgnoreCase))
            .Select(language => OcrEngine.TryCreateFromLanguage(language))
            .FirstOrDefault(candidate => candidate != null);
        if (engine == null) return null;

        // Use one small grayscale image with a separate horizontal slot per
        // reward. Preserve the aspect ratio and leave whitespace between rows.
        const int slot = 64, target = 44, margin = 10;
        if (crops.Length is < 3 or > 32) return [];
        int outputWidth = 0, outputHeight = slot * crops.Length;
        foreach (var crop in crops)
        {
            if (crop is not [var x, var y, var w, var h] || x < 0 || y < 0 ||
                w <= 0 || h <= 0 || w > width - x || h > pixels.Length / width - y) return [];
            outputWidth = Math.Max(outputWidth, 2 * margin + w * target / h);
        }
        if (outputWidth > Math.Min(1600, OcrEngine.MaxImageDimension) ||
            outputHeight > OcrEngine.MaxImageDimension) return [];
        var buffer = new byte[outputWidth * outputHeight];
        Array.Fill(buffer, (byte)255);
        for (int i = 0; i < crops.Length; i++)
        {
            var rect = crops[i];
            int length = rect[2] * target / rect[3];
            for (int y = 0; y < target; y++)
            {
                int src = (rect[1] + y * rect[3] / target) * width + rect[0];
                int dest = (i * slot + margin + y) * outputWidth + margin;
                for (int x = 0; x < length; x++)
                {
                    byte value = pixels[src + x * rect[3] / target];
                    buffer[dest + x] = contrast ? (byte)(value > 165 ? 255 : 0) : value;
                }
            }
        }
        using var bitmap = SoftwareBitmap.CreateCopyFromBuffer(buffer.AsBuffer(),
            BitmapPixelFormat.Gray8, outputWidth, outputHeight);
        var result = await engine.RecognizeAsync(bitmap);
        var rows = new string[crops.Length];
        foreach (var line in result.Lines)
        {
            if (line.Words.Count == 0 || line.Text.Length > 100) return [];
            int index = (int)line.Words[0].BoundingRect.Top / slot;
            if ((uint)index >= rows.Length || rows[index] != null ||
                line.Words.Any(word => word.BoundingRect.Top < index * slot ||
                    word.BoundingRect.Bottom > (index + 1) * slot)) return [];
            rows[index] = line.Text;
        }
        return rows.Any(string.IsNullOrWhiteSpace) ? [] : rows;
    }
}
