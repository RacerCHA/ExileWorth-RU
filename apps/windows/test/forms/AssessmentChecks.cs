using ExileWorth.Windows;
using System.Reflection;

internal static class AssessmentChecks
{
    private const BindingFlags Hidden = BindingFlags.Instance | BindingFlags.NonPublic;

    public static void Verify(GamePriceOverlay overlay, ListingView live, QuickEstimate estimate,
        Listing[] offers, Action<Control, string> render)
    {
        foreach (var id in new [] { "ex", "Exalted Orb", MarketPage.ExaltedId, "возв." })
            if (CurrencyText.Name(id) != "Сфера возвышения" || CurrencyText.IconUrl(id)?.EndsWith("/CurrencyAddModToRare.png") != true)
                throw new Exception($"Missing official PNG URL for {id}.");
        if (CurrencyText.Name("Temporalis") != "Темпоралис" || !CurrencyText.Name("temporalis").Contains("Ключ") ||
            CurrencyText.IconUrl("temporalis") == CurrencyText.IconUrl("Temporalis"))
            throw new Exception("Trade id incorrectly shadowed unique armour.");
        if (CurrencyText.Counted("divine", "1,5") != "божественной сферы" ||
            CurrencyText.Counted("exalted", "3–112") != "сфер возвышения" ||
            CurrencyText.Counted("ex", "32") != "сферы возвышения" ||
            CurrencyText.Counted("chaos", "101") != "сфера хаоса")
            throw new Exception("Wrong currency forms for the amount.");
        if (CurrencyText.Localize("4 div / 3 chaos") != "4 бож. / 3 хаос" ||
            CurrencyText.Find("7 возв.") != "возв." || CurrencyText.Short("div") != "бож.")
            throw new Exception("Currency aliases or localized units failed.");
        if (live.Preview != estimate || !live.Listings.SequenceEqual(offers))
            throw new Exception("GGG results must keep the original price breakdown.");
        render(overlay, "build-live");

        // At minimum height the first offers will be below the fold. The
        // overlay must keep the shared scroller reachable next to the filters.
        var size = overlay.ClientSize;
        try
        {
            overlay.ClientSize = new Size(overlay.Px(460), overlay.Px(430));
            render(overlay, "build-small");
            if (live.Height < live.Px(32) || live.ContentHeight <= live.Height)
                throw new Exception("Small panel has no usable scroller.");
            int market = 1 + estimate.Factors!.Length;
            if (Top(live, market) < live.Height)
                throw new Exception("Price contributions disappeared at minimum height.");
            for (int i = 0; i < 30 && Top(live, market + 1) >= live.Height - live.Px(24); i++)
                Wheel(live, -120);
            if (Top(live, market + 1) >= live.Height || Top(live, market + 1) < 0)
                throw new Exception("First live offer unreachable below the breakdown.");
            render(overlay, "build-scrolled");
        }
        finally { overlay.ClientSize = size; }

        // Synthetic list without a clipboard or a real game. Verify the
        // source index, including while moving between estimates and listings.
        var source = offers.Select((o, i) => o with { Whisper = i == 1 ? null : "test" }).ToArray();
        using var list = new ListingView(compact: true)
        {
            Preview = estimate with { DivineRate = 100, ChaosRate = 10 },
            Listings = source, Size = new Size(520, 2000)
        };
        var clicked = new List<int>();
        list.RowClicked += (i, _) => clicked.Add(i);
        int start = 2 + estimate.Factors!.Length;
        void Click(int row)
        {
            Mouse(list, "OnMouseDown", Top(list, row) + 1);
            Mouse(list, "OnMouseUp", Top(list, row) + 1);
        }
        for (int row = 0; row < start + source.Length + 3; row++) Click(row);
        if (!clicked.SequenceEqual(Enumerable.Range(0, source.Length).Where(i => i != 1)))
            throw new Exception("Wrong offer copied, or a label or non-whisper row was clickable.");

        clicked.Clear();
        list.Height = list.Px(80);
        Wheel(list, -12000);
        int last = start + source.Length - 1;
        if (Top(list, last + 2) >= list.Height) throw new Exception("Final conversion is unreachable.");
        Wheel(list, 240);
        Click(last);
        if (!clicked.SequenceEqual([source.Length - 1])) throw new Exception("Wrong result after scrolling.");

        Mouse(list, "OnMouseDown", Top(list, last) + 1);
        list.Preview = null;
        Mouse(list, "OnMouseUp", Top(list, 0) + 1);
        Click(0);
        if (!clicked.SequenceEqual([source.Length - 1, 0]))
            throw new Exception("A refresh copied a stale row or broke ordinary search.");
    }

    private static int Top(ListingView list, int index) =>
        (int)typeof(ScrollList).GetMethod("TopOf", Hidden)!.Invoke(list, [index])!;

    private static void Mouse(ListingView list, string action, int y) =>
        typeof(ListingView).GetMethod(action, Hidden)!.Invoke(list, [new MouseEventArgs(MouseButtons.Left, 1, 10, y, 0)]);

    private static void Wheel(ListingView list, int delta)
    {
        var e = new HandledMouseEventArgs(MouseButtons.None, 0, 10, 10, delta);
        typeof(ScrollList).GetMethod("OnMouseWheel", Hidden)!.Invoke(list, [e]);
        if (!e.Handled) throw new Exception("Price scroll bubbled to the parent.");
    }
}
