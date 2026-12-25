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
        bool hover = false, Rectangle? copy = null, bool open = true, bool different = false,
        Rectangle[]? focused = null, bool notch = true)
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
            foreach (var selection in focused ?? [])
            {
                var art = InventoryVision.Pixels(grid, selection);
                int centre = art.Left + art.Width / 2, pitch = grid.Height / 5;
                void Mark(int x, int y) => scratch.Pixels[y * size.Width + x] = unchecked((int)0xffffeda1);
                // The tooltip may conceal the whole item except the bottom.
                for (int y = art.Bottom - pitch / 2; y < art.Bottom; y++)
                {
                    Mark(art.Left, y);
                    Mark(art.Right - 1, y);
                }
                for (int x = art.Left; x < art.Right; x++)
                    Mark(x, art.Bottom - 1 - (notch ? Math.Max(0, pitch / 8 - Math.Abs(x - centre)) : 0));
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
        Require(new InventorySettings().OpenKey == Keys.I && InventorySettings.UsableKey(Keys.I) &&
            InventorySettings.UsableKey(Keys.XButton1) && InventorySettings.UsableKey(Keys.F8) &&
            !InventorySettings.UsableKey(Keys.LButton) && !InventorySettings.UsableKey(Keys.Escape) &&
            !InventorySettings.UsableKey(Keys.Control | Keys.I), "Manual inventory key must be unambiguous");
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
            Require(vision.Detect() == grid, "revalidate previous coordinates");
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
            Require(vision.Detect() == grid, "automatic grid with duplicates");
            Require(vision.PadFocus == null, "gold item art is not a selection");
            Require(vision.Locate(grid, stamp) == null, "two indistinguishable items");
        }
        using (var frame = Frame(size, grid, moved, different: true))
        using (var vision = new InventoryVision(frame))
        {
            Require(vision.Detect() == grid, "reopen");
            Require(vision.Locate(grid, stamp) == null, "same silhouette, different colour");
        }
        using (var frame = Frame(size, grid, open: false))
        {
            using var auto = new InventoryVision(frame);
            Require(auto.Detect() == null, "closed, noisy background");
            Require(!InventoryVision.TryReadPadFocus(frame, grid, out _), "stop navigation after closing");
        }
        var wide = new Rectangle(2040, 486, 576, 240);
        using (var frame = Frame(new(3200, 900), wide, moved))
        using (var vision = new InventoryVision(frame))
        {
            Require(vision.Detect() == wide, "ultrawide letterbox, different UI scale");
            Require(vision.Locate(wide, stamp) == moved, "resized grid");
        }
        var controller = new Rectangle(975, 549, 540, 225);
        foreach (var slot in new Rectangle[] { new(0, 0, 1, 1), new(11, 4, 1, 1), new(3, 1, 2, 4), new(10, 0, 2, 2) })
        {
            using var frame = Frame(size, controller, slot, focused: [slot]);
            using var vision = new InventoryVision(frame);
            Require(vision.Detect() == controller, "gamepad grid in same size client");
            var bottom = new Rectangle(slot.Left, slot.Bottom - 1, slot.Width, 1);
            Require(vision.PadFocus == bottom, "unique controller highlight");
            Require(InventoryVision.TryReadPadFocus(frame, controller, out var focus) && focus == bottom, "direction release");
            Require(InventoryVision.PadItem(bottom, slot.Size) == slot, "derive height from base");
            Require(InventoryVision.PadItem(bottom, null) == null, "unknown base");
            Require(InventoryVision.PadItem(bottom, new Size(5, 1)) == null, "stale selection");
        }
        using (var frame = Frame(size, controller, focused: [item, moved]))
            Require(InventoryVision.TryReadPadFocus(frame, controller, out var ambiguous) && ambiguous == null, "ambiguous controller highlight");
        using (var frame = Frame(size, controller, focused: [moved], notch: false))
            Require(InventoryVision.TryReadPadFocus(frame, controller, out var plain) && plain == null, "plain gold outline");
        Require(InventoryVision.PadItem(new(3, 0, 1, 1), new Size(1, 4)) == null, "cannot extend above bag");
        Require(ButtonReader.IsDirection((ushort)PadButton.Down, 0, 0, false), "D-pad");
        Require(ButtonReader.IsDirection(0, short.MinValue, 0, false), "stick full left");
        Require(ButtonReader.IsDirection(0, 0, 12000, true) && !ButtonReader.IsDirection(0, 0, 12000, false), "stick hysteresis");
        Require(!ButtonReader.IsDirection((ushort)PadButton.Back, 0, 5000, true), "stick dead zone");
        Require(InventoryPage.PadAvailable(PadButton.Back, [new(BindingAction.Toggle, Pad: PadButton.Back)]), "default View");
        Require(!InventoryPage.PadAvailable(PadButton.Back, [new(BindingAction.Price, Pad: PadButton.Back)]), "respect price button");
        Require(!InventoryPage.PadAvailable(PadButton.RS, [new(BindingAction.Toggle, Pad: PadButton.RS)]), "respect custom toggle");
        Require(!InventoryPage.PadAvailable(PadButton.B, []), "B dismisses");
        var first = new InventoryCheck(42, Point.Empty) { Slots = item, Located = true };
        var other = new InventoryCheck(42, Point.Empty) { Slots = moved, Located = true };
        var edge = new Rectangle(item.X, item.Bottom - 1, item.Width, 1);
        Require(!InventoryPage.ChangedPadSelection(first, 42, edge, true), "same item closes overlay");
        Require(InventoryPage.ChangedPadSelection(other, 42, edge, true), "next item rechecks price");
        Require(InventoryPage.ChangedPadSelection(first, 43, edge, true), "new bag generation");
        Require(InventoryPage.ChangedPadSelection(first, 42, null, false), "unknown focus still permits a check");
        Require(!InventoryPage.ChangedPadSelection(null, 42, null, true), "repeat unknown closes overlay");
        var touched = new HashSet<Point>();
        Require(InventoryPage.MarkMoved(edge, touched, [first, other]) && !first.Located && other.Located &&
            touched.Count == item.Width * item.Height, "gamepad pickup immediately removes one price");
        Require(InventoryPage.MarkMoved(null, touched, [first, other]) && !other.Located &&
            touched.Count == 60, "ambiguous transfer suppresses stale totals");
        var stack = new InventoryCheck(42, Point.Empty) { Slots = new(1, 0, 1, 1), Located = true,
            Stamp = new InventoryVision.Stamp(new(1, 1), []), Preview = new("Сфера", [], ExchangeOnly: true) };
        Require(InventoryPage.MarkMoved(stack.Slots, touched, [stack]) && stack.Stamp == null,
            "a changed stack must be rechecked even when the icon looks identical");
    }
}
