namespace ExileWorth.Windows;

// The sum is for the current bag. One item has one quote, even if it
// occupies several cells or the player has checked the stack repeatedly.
internal sealed record InventoryTotal(int Checked, int Priced, double Exalted, double Exchange, double? DivineRate)
{
    internal static InventoryTotal Calculate(IReadOnlyList<InventoryCheck> entries)
    {
        int count = 0, priced = 0;
        double total = 0, exchange = 0;
        double? rate = null;
        ulong occupied = 0;
        foreach (var check in entries.Reverse().OrderByDescending(entry => entry.At))
        {
            if (!check.Located || check.Preview is not { } item) continue;
            var area = check.Slots;
            if (area.X < 0 || area.Y < 0 || area.Width <= 0 || area.Height <= 0 || area.Right > 12 || area.Bottom > 5)
                continue;
            ulong mask = 0;
            for (int y = area.Top; y < area.Bottom; y++)
                mask |= ((1UL << area.Width) - 1) << (y * 12 + area.Left);
            if ((occupied & mask) != 0) continue;
            occupied |= mask;
            count++;
            if (check.Quote?.Exalted is not double ex || ex <= 0 || !double.IsFinite(total + ex)) continue;
            if (rate == null && item.Estimate?.DivineRate is double div && div > 0 && double.IsFinite(div))
                rate = div;
            total += ex;
            if (item.ExchangeOnly || item.Estimate?.Basis == "exchange") exchange += ex;
            priced++;
        }
        return new(count, priced, total, exchange, rate);
    }

    internal string Summary => Checked == 0 ? "Нет проверенных вещей" : $"В сумме учтено {Priced} из {Checked} проверенных";
    internal static string Amount(double value) => value switch
    {
        <= 0 => "0",
        < .01 => "<0,01",
        >= 1e6 => (value / 1e6).ToString("0.#", WindowTheme.Russian) + " млн",
        >= 1e4 => (value / 1000).ToString("0.#", WindowTheme.Russian) + " тыс.",
        _ => value.ToString(value >= 100 ? "0" : "0.##", WindowTheme.Russian)
    };

    internal string Label => Priced == 0 ? "Нет цен" : "≈ " + Amount(Exalted);
    internal string? Divines => DivineRate is > 0 && Exalted >= DivineRate.Value * .1
        ? Amount(Exalted / DivineRate.Value) : null;
}
