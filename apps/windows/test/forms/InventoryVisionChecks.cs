using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using ExileWorth.Windows;

// Deterministic WinForms checks. Use only a synthetic bitmap; no screen access.
internal static class InventoryVisionChecks
{
    private static void Require(bool ok, string description)
    {
        if (!ok) throw new Exception("Inventory vision: " + description);
    }

    private static Bitmap Frame(Size size, Rectangle grid, Rectangle? item = null,
        bool hover = false, Rectangle? copy = null, bool open = true, bool different = false)
    {
        using var scratch = new PixelBuffer(size);
        var random = new Random(85);
        for (int i = 0; i < scratch.Pixels.Length; i++)
            scratch.Pixels[i] = unchecked((int)0xff000000) | random.Next(86) * 0x010101;
        if (open)
        {
            for (int row = 0; row < 5; row++)
            for (int col = 0; col < 12; col++)
            {
                var cell = InventoryVision.Pixels(grid, new(col, row, 1, 1));
                var shape = item?.Contains(col, row) == true ? item :
                    copy?.Contains(col, row) == true ? copy : null;
                Rectangle art = shape.HasValue ? InventoryVision.Pixels(grid, shape.Value) : default;
                for (int y = cell.Top; y < cell.Bottom; y++)
                for (int x = cell.Left; x < cell.Right; x++)
                {
                    int color = shape == null ? 0x050405 : hover ? 0x042106 : 0x050425;
                    if (shape.HasValue)
                    {
                        double u = (double)(x - art.X) / art.Width, v = (double)(y - art.Y) / art.Height;
                        if (Math.Abs(u + .7 * v - .86) < .11 || (u > .48 && u < .91 && v > .07 && v < .26))
                            color = different ? 0x258ae0 : 0xe7b141;
                    }
                    if (x == cell.X || y == cell.Y) color = 0x332c24;
                    scratch.Pixels[y * size.Width + x] = unchecked((int)0xff000000) | color;
                }
            }
        }
        return scratch.Draw();
    }

    private sealed class PixelBuffer(Size size) : IDisposable
    {
        internal readonly int[] Pixels = new int[size.Width * size.Height];
        public void Dispose() => Array.Clear(Pixels);

        internal Bitmap Draw()
        {
            Bitmap bitmap = new(size.Width, size.Height, PixelFormat.Format32bppArgb);
            var data = bitmap.LockBits(new(Point.Empty, size), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try
            {
                for (int j = 0; j < size.Height; j++)
                    Marshal.Copy(Pixels, j * size.Width, data.Scan0 + j * data.Stride, size.Width);
            }
            finally { bitmap.UnlockBits(data); }
            return bitmap;
        }
    }

    public static void Run()
    {
        var size = new Size(1600, 900);
        var grid = new Rectangle(1044, 478, 528, 220);
        var item = new Rectangle(1, 1, 2, 3);
        var moved = new Rectangle(7, 0, 2, 3);
        var stamp = Initial();
        InventoryVision.Stamp Initial()
        {
            using var frame = Frame(size, grid, item);
            using var vision = new InventoryVision(frame);
            Require(vision.Detect() == grid, "find the inset grid");
            for (int y = item.Y; y < item.Bottom; y++)
            for (int x = item.X; x < item.Right; x++)
            {
                var cell = InventoryVision.Pixels(grid, new(x, y, 1, 1));
                var pointer = new Point(cell.X + 8, cell.Y + 8);
                Require(vision.Hover(grid, pointer, item.Size) == item, "origin from any covered cell");
                Require(vision.Hover(grid, pointer) == new Rectangle(x, y, 1, 1), "unknown size fallback");
            }
            Require(vision.Hover(grid, Point.Empty) == null, "outside the bag");
            Require(vision.Sign(grid, new(5, 0, 1, 1)) == null, "empty cell has no descriptor");
            Require(vision.Sign(grid, new(10, 3, 5, 2)) == null, "invalid dimensions");
            return vision.Sign(grid, item) ?? throw new Exception("Missing equipment descriptor.");
        }

        using (var frame = Frame(size, grid, moved, hover: true))
        using (var vision = new InventoryVision(frame))
        {
            Require(vision.Detect(grid) == grid, "revalidate previous coordinates");
            Require(vision.Hover(grid, new(grid.X + 8 * 44 + 5, grid.Y + 52)) == moved, "highlight");
            Require(!vision.Matches(grid, item, stamp), "old position is empty");
            Require(vision.Matches(grid, moved, stamp) && vision.Locate(grid, stamp) == moved, "relocate");
            var old = new InventoryCheck(0, Point.Empty) { Stamp = stamp, Slots = item,
                Quote = new InventoryPrice(12, "exalted", 12, "GGG", false, 12, false) };
            var checks = new List<InventoryCheck> { old };
            InventoryPage.Relocate(vision,grid,checks);
            Require(old.Located && old.Slots == moved && old.Quote.Amount == 12, "price follows location");
            checks.Add(new InventoryCheck(1, Point.Empty) { Stamp=stamp, Slots=moved });
            InventoryPage.Relocate(vision,grid,checks);
            Require(checks.Count == 0, "collision between two old prices");
        }
        using (var frame = Frame(size, grid, moved, copy: item))
        using (var vision = new InventoryVision(frame))
        {
            Require(vision.Detect(grid, true) == grid, "manual grid");
            Require(vision.Locate(grid, stamp) == null, "two indistinguishable items");
        }
        using (var frame = Frame(size, grid, moved, different: true))
        using (var vision = new InventoryVision(frame))
        {
            Require(vision.Detect(grid) == grid, "reopen");
            Require(vision.Locate(grid, stamp) == null, "same silhouette, different colour");
        }
        using (var frame = Frame(size, grid, open: false))
        {
            using var auto = new InventoryVision(frame);
            using var manual = new InventoryVision(frame);
            Require(auto.Detect(grid) == null && manual.Detect(grid, true) == null, "closed, noisy background");
        }
        var wide = new Rectangle(2040, 486, 576, 240);
        using (var frame = Frame(new(3200, 900), wide, moved))
        using (var vision = new InventoryVision(frame))
        {
            Require(vision.Detect(grid) == wide, "ultrawide letterbox, different UI scale");
            Require(vision.Locate(wide, stamp) == moved, "resized grid");
        }
    }
}
