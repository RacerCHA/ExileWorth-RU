using System.Buffers;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

/// <summary>
/// One capture, in window-relative pixels. Look for regularly spaced thin ridges
/// in both directions. Keep small tile descriptors, never the captured screen.
/// </summary>
internal sealed class InventoryVision : IDisposable
{
    private const int Columns = 12, Rows = 5, Side = 10, TileBytes = Side * Side * 3;
    private readonly Size size;
    private Bitmap? source;
    private Rectangle? found;
    internal Rectangle? PadFocus { get; private set; }
    private readonly Cell[] cells = new Cell[Columns * Rows];

    internal InventoryVision(Bitmap frame)
    {
        source = frame;
        size = new(frame.Width, frame.Height);
    }

    public void Dispose()
    {
        source = null;
        found = null;
        PadFocus = null;
        Array.Clear(cells);
    }

    internal static Rectangle Pixels(Rectangle grid, Rectangle slots)
    {
        int X(int col) => grid.Left + (col * grid.Width + Columns / 2) / Columns;
        int Y(int row) => grid.Top + (row * grid.Height + Rows / 2) / Rows;
        return Rectangle.FromLTRB(X(slots.Left), Y(slots.Top), X(slots.Right), Y(slots.Bottom));
    }

    private static bool Valid(Rectangle r, int width, int height) =>
        r.X >= 0 && r.Y >= 0 && r.Width > 0 && r.Height > 0 &&
        r.Width <= width - r.X && r.Height <= height - r.Y;

    // Both input layouts are hints only. Revalidate the actual grid each
    // time, including on UI scale changes that leave the window size intact.
    internal Rectangle? Detect()
    {
        if (source is not { } bitmap) return found;
        source = null;
        int w = size.Width, h = size.Height;
        if (w < 192 || h < 120) return null;
        var normal = new Rectangle(w - (int)Math.Round(.6008 * h), (int)Math.Round(.5463 * h),
            (int)Math.Round(.585 * h), (int)Math.Round(.24375 * h));
        var controller = new Rectangle(w - (int)Math.Round(.69444 * h), (int)Math.Round(.610 * h),
            (int)Math.Round(.6 * h), (int)Math.Round(.25 * h));
        if (TryGrid(bitmap, normal) || TryGrid(bitmap, controller)) return found;

        // Scaled, inset, letterboxed and ultrawide layouts. Limit work to the
        // lower right part that can contain the bag, excluding the stash.
        var region = Rectangle.FromLTRB(Math.Max(w * 42 / 100, w / 2 - h / 4), h * 2 / 5, w, h);
        using var sample = new Sample(bitmap, region);
        var candidate = sample.Search(h);
        if (candidate.HasValue && sample.Visible(candidate.Value))
            ReadGrid(sample, candidate.Value);
        return found;
    }

    private bool TryGrid(Bitmap bitmap, Rectangle grid)
    {
        if (!Valid(grid, size.Width, size.Height) || grid.Width < 12 * Columns || grid.Height < 12 * Rows ||
            Math.Abs(grid.Width / 12d - grid.Height / 5d) > grid.Width / 95d) return false;
        int pad = grid.Width / Columns + grid.Width / 80;
        var bounds = Rectangle.Intersect(new(Point.Empty, size), Rectangle.Inflate(grid, pad, pad));
        using var sample = new Sample(bitmap, bounds);
        if (!sample.Visible(grid)) return false;
        ReadGrid(sample, grid);
        return true;
    }

    private sealed class Sample : IDisposable
    {
        private readonly Rectangle area;
        private readonly int[] pixels;
        internal Sample(Bitmap frame, Rectangle bounds)
        {
            area = bounds;
            pixels = ArrayPool<int>.Shared.Rent(checked(area.Width * area.Height));
            try
            {
                var data = frame.LockBits(area, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try
                {
                    for (int i = 0; i < area.Height; i++)
                        Marshal.Copy(data.Scan0 + i * data.Stride, pixels, i * area.Width, area.Width);
                }
                finally { frame.UnlockBits(data); }
            }
            catch { Dispose(); throw; }
        }

        public void Dispose() => ArrayPool<int>.Shared.Return(pixels, clearArray: true);
        internal bool Contains(int x, int y) => area.Contains(x, y);
        internal int Pixel(int x, int y) => pixels[(y - area.Y) * area.Width + x - area.X];

        private int Ridge(int pos, int offset)
        {
            int value = Light(pixels[pos]);
            if (value is < 13 or > 105) return 0;
            int edge = value - Math.Max(Light(pixels[pos - offset]), Light(pixels[pos + offset]));
            return Math.Clamp(edge - 5, 0, 20);
        }

        // Sum only narrow, positive ridges. An equipment silhouette has far
        // fewer aligned responses than a genuine cell divider.
        private int Strength(bool vertical, int at, Rectangle grid, int delta)
        {
            int stride = vertical ? area.Width : 1;
            int pos = vertical ? (grid.Top - area.Top) * area.Width + at - area.Left
                               : (at - area.Top) * area.Width + grid.Left - area.Left;
            int offset = vertical ? delta : delta * area.Width;
            int length = vertical ? grid.Height : grid.Width, total = 0;
            int step = Math.Max(1, length / 160);
            for (int i = 0; i < length; i += step, pos += stride * step) total += Ridge(pos, offset);
            return total * 5 / ((length + step - 1) / step);
        }

        internal bool Visible(Rectangle grid)
        {
            int delta = Math.Clamp(grid.Width / 200, 2, 8);
            int tolerance = Math.Clamp(grid.Width / 480, 1, 3);
            bool Repeated(bool vertical, int start, int span, int count)
            {
                int Peak(int at, int pad = 0)
                {
                    int lo = vertical ? area.Left : area.Top;
                    int hi = vertical ? area.Right : area.Bottom;
                    int best = 0;
                    int radius = Math.Max(pad, tolerance);
                    for (int d = -radius; d <= radius; d++)
                        if (at + d >= lo + delta && at + d < hi - delta)
                            best = Math.Max(best, Strength(vertical, at + d, grid, delta));
                    return best;
                }

                int hits = 0, sum = 0;
                int pitch = (span + count / 2) / count;
                for (int i = 1; i < count; i++)
                {
                    int at = start + (span * i + count / 2) / count;
                    int background = (Strength(vertical, at - pitch / 3, grid, delta) +
                        Strength(vertical, at + pitch / 3, grid, delta)) / 2;
                    int best = Math.Max(0, Peak(at) - background);
                    if (best >= 10) hits++;
                    sum += Math.Min(50, best);
                }
                if (hits < (vertical ? 7 : 3) || sum < (count - 1) * 13) return false;

                // Rule out a rectangle displaced by an entire cell or part of
                // a larger repeating lattice (the stash uses the same borders).
                if (Peak(start, 3) < 8) return false;
                int before = Peak(start - pitch), after = Peak(start + span + pitch);
                if (before >= 30 && after >= 30) return false;
                return (before < 30 || Peak(start + span) >= 10) && (after < 30 || Peak(start) >= 10);
            }
            return Repeated(true, grid.Left, grid.Width, Columns) &&
                   Repeated(false, grid.Top, grid.Height, Rows);
        }

        internal Rectangle? Search(int height)
        {
            int delta = Math.Clamp(height / 340, 2, 8);
            int[] Profile(bool vertical, int start, int length)
            {
                var scores = new int[length];
                for (int i = delta; i < length - delta; i++)
                    scores[i] = Strength(vertical, start + i, area, delta);
                return scores;
            }

            var xs = Profile(true, area.Left, area.Width);
            var ys = Profile(false, area.Top, area.Height);

            // Match complete progressions against local maxima. The first
            // and last dividers can be partly covered by the frame trim.
            static int[] Peaks(int[] scores) => Enumerable.Range(1, scores.Length - 2)
                .Where(i => scores[i] >= 6 && scores[i] >= scores[i - 1] && scores[i] > scores[i + 1])
                .OrderByDescending(i => scores[i]).Take(48).ToArray();

            static (int start, int score) Fit(int[] scores, int[] peaks, int span, int count, int target)
            {
                int best = 0, origin = -1;
                foreach (int peak in peaks)
                {
                    // Anchor on separate inner lines to tolerate a tooltip.
                    for (int index = 1; index < count; index += count - 2)
                    {
                        int start = peak - (index * span + count / 2) / count;
                        if (start < 0 || start + span > scores.Length) continue;
                        int Edge(int pos, bool border = true)
                        {
                            int value = 0;
                            int radius = border ? 3 : 1;
                            for (int d = -radius; d <= radius; d++)
                            {
                                if (pos + d < 0 || pos + d >= scores.Length) continue;
                                int weight = 12 - (border ? 1 : 3) * Math.Abs(d);
                                value = Math.Max(value, scores[pos + d] * weight / 12);
                            }
                            return Math.Min(48, value);
                        }
                        int pitch = (span + count / 2) / count;
                        int hits = 0, score = -Edge(start - pitch) - Edge(start + span + pitch);
                        for (int i = 0; i <= count; i++)
                        {
                            int edge = Edge(start + (span * i + count / 2) / count, i == 0 || i == count);
                            if (edge >= 6) hits++;
                            score += edge;
                            if (i == 0 && edge < 6) score -= 20;
                        }
                        if (hits * 3 < count * 2) continue;
                        score = score * 12 / count - Math.Min(16, Math.Abs(start - target) * 4 * count / span);
                        if (score > best || score == best && Math.Abs(target - start) < Math.Abs(target - origin))
                            (origin, best) = (start, score);
                    }
                }
                return (origin, best);
            }

            var px = Peaks(xs);
            var py = Peaks(ys);
            if (px.Length < 8 || py.Length < 3) return null;
            int best = 0;
            Rectangle? result = null;
            for (int width = Math.Max(Columns * 14, height / 3);
                 width <= Math.Min(area.Width, height * 3 / 4); width++)
            {
                var x = Fit(xs, px, width, Columns, area.Width - width - height / 64);
                if (x.start < 0) continue;
                int tall = (width * Rows + Columns / 2) / Columns;
                var y = Fit(ys, py, tall, Rows, (int)(height * .546) - area.Top);
                if (y.start < 0 || x.score + y.score <= best) continue;
                best = x.score + y.score;
                result = new(area.Left + x.start, area.Top + y.start, width, tall);
            }
            return result;
        }
    }

    // The controller tooltip can cover the item's top. The bottom has two
    // gold rails and an upward notch. Keep only a unique lower edge, then
    // use the copied base's actual dimensions to recover the full footprint.
    internal static bool TryReadPadFocus(Bitmap crop, Rectangle grid, out Rectangle? focus)
    {
        focus = null;
        if (!Valid(grid, crop.Width, crop.Height) || grid.Width < Columns * 12 || grid.Height < Rows * 12)
            return false;
        using var sample = new Sample(crop, new(0, 0, crop.Width, crop.Height));
        if (!sample.Visible(grid)) return false;
        focus = FindPadFocus(sample, grid);
        return true;
    }

    internal static Rectangle? PadItem(Rectangle focus, Size? hint)
    {
        if (hint is not { } shape || focus.Width != shape.Width || focus.Height != 1) return null;
        var item = new Rectangle(focus.X, focus.Bottom - shape.Height, shape.Width, shape.Height);
        return Valid(item, Columns, Rows) ? item : null;
    }

    private static Rectangle? FindPadFocus(Sample image, Rectangle grid)
    {
        int pitch = grid.Height / Rows, margin = Math.Max(2, pitch / 14);
        bool Gold(int x, int y)
        {
            if (!image.Contains(x, y)) return false;
            int color = image.Pixel(x, y);
            int r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
            // Thin rails lose chroma on low-resolution or compressed frames.
            return r >= 130 && g >= 108 && r >= b + (g >= 175 ? 10 : 17) && g >= b + 7;
        }
        bool Rail(int x, int bottom)
        {
            int hits = 0;
            for (int j = 2; j <= 9; j++)
                for (int dx = -margin; dx <= margin; dx++)
                    if (Gold(x + dx, bottom - j * pitch / 20)) { hits++; break; }
            return hits >= 6;
        }
        bool Baseline(Rectangle edge)
        {
            int middle = edge.X + edge.Width / 2, hits = 0;
            for (int x = edge.Left; x < edge.Right; x++)
                for (int dy = -margin; dy <= margin; dy++)
                    if (Gold(x, edge.Bottom + dy)) { hits++; break; }
            if (hits * 100 < edge.Width * 57) return false;
            for (int x = middle - margin; x <= middle + margin; x++)
                for (int y = edge.Bottom - pitch / 5; y <= edge.Bottom - Math.Max(2, pitch / 10); y++)
                    if (Gold(x, y)) return true;
            return false;
        }
        Rectangle? selected = null;
        for (int y = 0; y < Rows; y++)
        for (int x = 0; x < Columns; x++)
        {
            var first = Pixels(grid, new(x, y, 1, 1));
            if (!Rail(first.Left, first.Bottom)) continue;
            for (int width = 1; width <= 4 && x + width <= Columns; width++)
            {
                var slots = new Rectangle(x, y, width, 1);
                var edge = Pixels(grid, slots);
                if (!Rail(edge.Right, edge.Bottom) || !Baseline(edge)) continue;
                if (selected.HasValue) return null;
                selected = slots;
            }
        }
        return selected;
    }

    private static int Light(int color) =>
        ((color & 255) + 2 * ((color >> 8) & 255) + ((color >> 16) & 255)) / 4;

    private sealed record Cell(byte[] Ink, int Green, int Filled, int Left, int Top, int Hue);

    private void ReadGrid(Sample image, Rectangle grid)
    {
        found = grid;
        PadFocus = FindPadFocus(image, grid);
        for (int y = 0; y < Rows; y++)
        for (int x = 0; x < Columns; x++)
        {
            var tile = Pixels(grid, new(x, y, 1, 1));
            int green = 0, filled = 0, blue = 0, red = 0;
            var ink = new byte[TileBytes];
            // Ignore the outer few pixels and suppress coloured backgrounds.
            // Averaging into 10x10 blocks tolerates resampling and subpixel shifts.
            for (int j = 0; j < Side; j++)
            for (int i = 0; i < Side; i++)
            {
                int rs = 0, gs = 0, bs = 0;
                for (int sy = 0; sy < 2; sy++)
                for (int sx = 0; sx < 2; sx++)
                {
                    int px = tile.Left + tile.Width * (4 * i + sx * 2 + 3) / (Side * 4 + 4);
                    int py = tile.Top + tile.Height * (4 * j + sy * 2 + 3) / (Side * 4 + 4);
                    int c = image.Pixel(px, py);
                    int r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
                    if (g > Math.Max(r, b) + 13 && g < 95) green++;
                    if (b > Math.Max(r, g) + 12 && b < 60) blue++;
                    if (r > Math.Max(b, g) + 12 && r < 60) red++;
                    if (r > 17 || g > 15 || b > 17) filled++;
                    if (Math.Max(r, Math.Max(g, b)) > 39 || r + 2 * g + b > 96)
                    {
                        rs += Math.Max(0, r - 17);
                        gs += Math.Max(0, g - 17);
                        bs += Math.Max(0, b - 17);
                    }
                }
                int offset = 3 * (j * Side + i);
                ink[offset] = (byte)(rs / 4);
                ink[offset + 1] = (byte)(gs / 4);
                ink[offset + 2] = (byte)(bs / 4);
            }
            int Crossings(bool vertical)
            {
                int matches = 0;
                for (int k = 1; k < 24; k++)
                {
                    int px = tile.Left + (vertical ? 0 : tile.Width * k / 24);
                    int py = tile.Top + (vertical ? tile.Height * k / 24 : 0);
                    int dx = vertical ? Math.Max(2, tile.Width / 16) : 0;
                    int dy = vertical ? 0 : Math.Max(2, tile.Height / 16);
                    if (Light(image.Pixel(px - dx, py - dy)) > 22 &&
                        Light(image.Pixel(px + dx, py + dy)) > 22) matches++;
                }
                return Math.Min(6, matches * 2);
            }
            cells[y * Columns + x] = new(ink, green, filled,
                x == 0 ? 0 : Crossings(true), y == 0 ? 0 : Crossings(false),
                blue > red + 50 ? 1 : red > blue + 50 ? -1 : 0);
        }
    }

    private Cell At(int x, int y) => cells[y * Columns + x];

    internal Rectangle? Hover(Rectangle grid, Point cursor, Size? hint = null)
    {
        if (found != grid || !grid.Contains(cursor)) return null;
        int cx = (cursor.X - grid.Left) * Columns / grid.Width;
        int cy = (cursor.Y - grid.Top) * Rows / grid.Height;
        bool Green(int x, int y) => At(x, y).Green >= 28;
        if (Green(cx, cy))
        {
            int l = cx, r = cx, t = cy, b = cy;
            while (l > 0 && Green(l - 1, cy)) l--;
            while (r + 1 < Columns && Green(r + 1, cy)) r++;
            while (t > 0 && Green(cx, t - 1)) t--;
            while (b + 1 < Rows && Green(cx, b + 1)) b++;
            var lit = Rectangle.FromLTRB(l, t, r + 1, b + 1);
            if (lit.Size == hint || hint is null && lit.Width <= 2 && lit.Height <= 4) return lit;
        }
        if (hint is not { } shape || shape == new Size(1, 1)) return new(cx, cy, 1, 1);
        if (shape.Width is < 1 or > Columns || shape.Height is < 1 or > Rows) return null;

        // With a snapshot captured before the pointer moved, infer the origin
        // by favouring occupied cells whose artwork continues across dividers.
        int best = int.MinValue, second = int.MinValue;
        Rectangle? selected = null;
        for (int y = Math.Max(0, cy - shape.Height + 1); y <= Math.Min(cy, Rows - shape.Height); y++)
        for (int x = Math.Max(0, cx - shape.Width + 1); x <= Math.Min(cx, Columns - shape.Width); x++)
        {
            int score = 0, red = 0, blue = 0;
            for (int j = y; j < y + shape.Height; j++)
            for (int i = x; i < x + shape.Width; i++)
            {
                var cell = At(i, j);
                if (cell.Hue > 0) blue++;
                if (cell.Hue < 0) red++;
                score += Math.Min(5, cell.Filled / 60);
                if (Green(i, j) != Green(cx, cy)) score -= 15;
                if (cell.Filled < 60) score -= 30;
                score += (i == x ? -1 : 1) * cell.Left + (j == y ? -1 : 1) * cell.Top;
                if (i == x + shape.Width - 1 && i + 1 < Columns) score -= At(i + 1, j).Left;
                if (j == y + shape.Height - 1 && j + 1 < Rows) score -= At(i, j + 1).Top;
            }
            // Red (unequippable) and blue (usable) backgrounds cannot
            // belong to different squares of the very same item.
            score -= Math.Min(red, blue) * 18;
            if (score > best)
            {
                (best, second) = (score, best);
                selected = new(new Point(x, y), shape);
            }
            else second = Math.Max(second, score);
        }
        return best > 0 && best >= second + 3 ? selected : null;
    }

    internal sealed class Stamp(Size shape, byte[] ink)
    {
        internal Size Shape { get; } = shape;
        internal byte[] Ink { get; } = ink;
    }

    internal Stamp? Sign(Rectangle grid, Rectangle slots)
    {
        if (found != grid || !Valid(slots, Columns, Rows)) return null;
        var ink = new byte[slots.Width * slots.Height * TileBytes];
        int offset = 0, energy = 0;
        for (int y = slots.Top; y < slots.Bottom; y++)
        for (int x = slots.Left; x < slots.Right; x++)
        {
            var cell = At(x, y);
            cell.Ink.CopyTo(ink, offset);
            offset += cell.Ink.Length;
            foreach (byte value in cell.Ink) energy += value * value;
        }
        return energy < 15000 ? null : new Stamp(slots.Size, ink);
    }

    private double Similarity(Rectangle slots, Stamp stamp)
    {
        long dot = 0, a = 0, b = 0;
        int k = 0;
        for (int y = slots.Top; y < slots.Bottom; y++)
        for (int x = slots.Left; x < slots.Right; x++)
        foreach (int now in At(x, y).Ink)
        {
            int was = stamp.Ink[k++];
            a += was * was;
            b += now * now;
            dot += now * was;
        }
        // Penalise brightness changes as well as silhouette changes.
        return 2.0 * dot / Math.Max(1, a + b);
    }

    internal bool Matches(Rectangle grid, Rectangle slots, Stamp stamp) =>
        found == grid && slots.Size == stamp.Shape && Valid(slots, Columns, Rows) &&
        Similarity(slots, stamp) >= .86;

    internal Rectangle? Locate(Rectangle grid, Stamp stamp)
    {
        if (grid != found) return null;
        double best = 0, second = 0;
        Rectangle? selected = null;
        for (int y = 0; y <= Rows - stamp.Shape.Height; y++)
        for (int x = 0; x <= Columns - stamp.Shape.Width; x++)
        {
            var slots = new Rectangle(new Point(x, y), stamp.Shape);
            double similarity = Similarity(slots, stamp);
            if (similarity > best)
            {
                (best, second) = (similarity, best);
                selected = slots;
            }
            else second = Math.Max(second, similarity);
        }
        return best >= .86 && best - second >= .045 ? selected : null;
    }
}
