using System.Text;
using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

/// <summary>
/// Follows the end of the game's Client.txt and reports each new buy request,
/// so the Trades panel can open by itself. Only lines written after the game
/// is found count: old whispers in the log never open the panel.
/// </summary>
internal sealed partial class TradeWatcher : IDisposable
{
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 700 };
    private readonly Func<bool> enabled;
    private readonly Func<string> game;
    private readonly Func<string?> league;
    private string? path;
    private long position;
    private int searchTicks;

    /// <summary>Raised on the UI thread with the game window associated with the whisper.</summary>
    public event Action<nint>? BuyRequest;

    /// <summary>Raised on every tick, for the pinned panel to follow the game's focus.</summary>
    public event Action? Tick;
    public event Action<string?, string>? LogRead;

    public TradeWatcher(Func<bool> enabled, Func<string> game, Func<string?> league)
    {
        this.enabled = enabled;
        this.game = game;
        this.league = league;
        timer.Tick += (_, _) => Poll();
        timer.Start();
    }

    /// <summary>The same buy request patterns the Mac app watches for.</summary>
    public static bool IsBuyRequest(string line) =>
        line.Contains('@') && BuyPattern().IsMatch(line);

    [GeneratedRegex(@"\[INFO Client \d+\] @(?:From|To) [^:]+: Hi, I(?: would like| want|'d like) to buy your .+ in [\w' ]+")]
    private static partial Regex BuyPattern();

    private void Poll()
    {
        Tick?.Invoke();
        if (!enabled())
        {
            if (path != null) LogRead?.Invoke(null, "");
            path = null;
            return;
        }
        try
        {
            if (path is not null && GameHotkey.GameOfLog(path) != game())
            {
                path = null;
                LogRead?.Invoke(null, "");
                searchTicks = 0;
            }
            if (path is null)
            {
                // Looking for the game costs a process scan; do it every few seconds.
                if (searchTicks++ % 5 != 0) return;
                path = GameHotkey.FindClientLog(game());
                if (path is not null) position = new FileInfo(path).Length;
                LogRead?.Invoke(path, "");
                return;
            }
            var info = new FileInfo(path);
            if (!info.Exists || (searchTicks++ % 15 == 0 && GameHotkey.FindClientLog(game()) != path))
            {
                path = null;
                LogRead?.Invoke(null, "");
                return;
            }
            long length = info.Length;
            if (length < position)
            {
                position = 0;
                LogRead?.Invoke(path, "");
            }
            if (length == position) return;
            // Read at most the newest 64 KB; a flood of chat is never worth more.
            long start = Math.Max(position, length - 65536);
            string text;
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                file.Position = start;
                var bytes = new byte[length - start];
                int read = 0;
                while (read < bytes.Length)
                {
                    int count = file.Read(bytes, read, bytes.Length - read);
                    if (count == 0) break;
                    read += count;
                }
                text = Encoding.UTF8.GetString(bytes, 0, read);
                position = start + read;
            }
            LogRead?.Invoke(path, text);
            string? selected = league();
            if (text.Split('\n').Any(line => IsBuyRequest(line) &&
                (selected is null || Regex.IsMatch(line, $@" in {Regex.Escape(selected)}(?:\s*\(|\.?\s*$)"))))
                BuyRequest?.Invoke(GameHotkey.FindGameWindow(path));
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            path = null;
        }
    }

    public void Dispose() => timer.Dispose();
}
