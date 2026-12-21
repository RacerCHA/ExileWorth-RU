using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

/// <summary>Filter new log entries before opening Trades. The worker parses the full request.</summary>
internal static partial class TradeLogFilter
{
    // A trade site's message and the buyer's or seller's game client can have
    // different languages. The active league must still match exactly.
    [GeneratedRegex(@"^[^\[]*\[INFO Client \d+\] @(?:From|To|От кого|От|Кому) [^:]+: (?:Hi, I(?: would like| want|'d like) to buy your .+ in |Здравствуйте, хочу купить у вас .+ в лиге )([\w' -]+?)(?:\s*\(.*\))?\.?\s*$")]
    private static partial Regex BuyPattern();

    public static bool IsBuyRequest(string line, string? selected)
    {
        if (!line.Contains('@')) return false;
        var match = BuyPattern().Match(line);
        if (!match.Success) return false;
        var league = match.Groups[1].Value.Trim();
        return selected is null || league == selected || league == League.LabelFor(selected);
    }
}
