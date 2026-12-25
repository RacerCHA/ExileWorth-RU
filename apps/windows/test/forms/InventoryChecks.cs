using ExileWorth.Windows;
using System.Drawing.Imaging;

internal static class InventoryChecks
{
    private static IEnumerable<Control> Descendants(Control root)
    {
        foreach (Control c in root.Controls)
        {
            yield return c;
            foreach (var child in Descendants(c)) yield return child;
        }
    }

    public static void Verify(GamePriceOverlay overlay, ItemPreview preview, ItemPreview bow, Action<Control, string> render)
    {
        if (preview.Cells is not [1,1] || !preview.CanSalvage || bow.CanSalvage || bow.Cells is not [2,4] || preview.Estimate?.Suggested is not > 0)
            throw new Exception("Worker lost the PoE 2 footprint or primary estimate.");
        var local = preview with { Estimate = new("model","Модель","","low", .5, 3, Score: 14, Suggested: 1) };
        var first = InventoryPrice.From(local) ?? throw new Exception("Missing model quote");
        if (first.Decide(5) != InventoryDecision.Salvage || first.Decide(1) != InventoryDecision.Sell ||
            first.Decide(2) != InventoryDecision.Review || first.Amount != 1)
            throw new Exception("Unsafe sale threshold");
        if (InventoryPrice.From(local with {CanSalvage = false})?.Decide(5) != InventoryDecision.Review ||
            InventoryPrice.From(local with {Estimate=local.Estimate! with {Basis="materials"}}) != null)
            throw new Exception("Special item or crafting cost was marked for salvage.");
        var offers = new PriceResult([], "test", 2, [], [], null, null, new TypicalPrice(2, "divine", 600, "exalted"));
        var live = InventoryPrice.From(local, offers);
        if (live is not { Amount:2, Currency:"divine", Exalted:600, Provisional:false } || live.Decide(5) != InventoryDecision.Sell)
            throw new Exception("Live quote did not supersede the model.");
        if (InventoryPrice.From(local, offers with { Typical = null }) != first)
            throw new Exception("Empty response erased an estimate.");
        var stack = offers with { Exchange = new ExchangeQuote(2, 20, 10, 0, new("chaos","Chaos Orb"),"exalted") };
        if (InventoryPrice.From(local, stack)?.Amount != 20) throw new Exception("Quoted one orb instead of the stack.");

        overlay.KeepPrice();
        if (!overlay.KeepsPrice || overlay.PriceLifetime != 60000) throw new Exception("No one-minute retention");
        overlay.ExpirePrice();
        if (overlay.Visible || overlay.KeepsPrice) throw new Exception("Expired price stayed visible.");
        overlay.Show();
        var all = Descendants(overlay).ToArray();
        Button Button(string name) => all.OfType<Button>().Single(c=>c.Text==name && c.Visible);
        Button("Инвентарь").PerformClick();
        if (!overlay.Inventory.Visible || overlay.KeepsPrice || overlay.ItemTabVisible)
            throw new Exception("Cannot enter Inventory tab");
        render(overlay,"inventory");
        var size = overlay.ClientSize;
        overlay.ClientSize = new(460, 430);
        overlay.PerformLayout();
        var inv = Button("Инвентарь");
        var close = all.OfType<Button>().Single(c=>c.AccessibleName=="Скрыть оверлей");
        if (inv.PointToScreen(new Point(inv.Width, 0)).X > close.PointToScreen(Point.Empty).X ||
            close.PointToScreen(new Point(close.Width, 0)).X > overlay.PointToScreen(new Point(overlay.ClientSize.Width,0)).X)
            throw new Exception("Inventory tab clips close button.");
        render(overlay,"inventory-small");
        overlay.ClientSize = size;

        // Isolated fixture. No desktop capture, persistent opt-in or game input.
        InventoryCheck[] examples = [
            new(1, Point.Empty) {Preview=preview, Slots=new(1,1,1,1), Located=true, Quote=first},
            new(1, Point.Empty) {Preview=bow, Slots=new(4,0,2,4), Located=true, Quote=live},
            new(1, Point.Empty) {Preview=preview with {ItemName="Лунный обод"}, Slots=new(7,3,1,1), Located=true,
                Quote=new(4,"exalted",4,"Ориентир · модель",true,12,true)},
            new(1, Point.Empty) {Preview=preview with {ItemName="Ботинки охотника"}, Slots=new(9,1,2,2), Located=true,
                Quote=new(26,"exalted",26,"Цены аналогов",true,40,true)}
        ];
        using var bitmap = new Bitmap(816,340);
        using var g = Graphics.FromImage(bitmap);
        g.Clear(Color.FromArgb(21,24,31));
        var grid = new Rectangle(0,0,bitmap.Width,bitmap.Height);
        using var pen = new Pen(Color.FromArgb(78,83,98));
        for (int i=0;i<60;i++) g.DrawRectangle(pen,InventoryVision.Pixels(grid,new(i%12,i/12,1,1)));
        InventoryLayer.Draw(g,grid,examples,5);
        bitmap.Save("dist/inventory-grid.png",ImageFormat.Png);
        using var list = new InventoryList {Width = 482};
        list.UpdateRows(examples,5);
        if (list.Entries.Count != 4 || list.Entries[0] != examples[1]) throw new Exception("Wrong inventory order");
        render(list,"inventory-rows");
        Button("Цена").PerformClick();
        if (!overlay.ItemTabVisible || !overlay.KeepsPrice) throw new Exception("Price tab did not resume.");
    }
}
