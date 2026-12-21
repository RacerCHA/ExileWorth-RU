namespace ExileWorth.Windows;

/// <summary>Reads recent trade whispers from the end of one game's Client.txt.</summary>
internal static class TradeLog
{
    /// <summary>
    /// Reads the log of <paramref name="game"/> only. A log of the other game is refused, so Path of Exile 1
    /// and Path of Exile 2 trades never appear in each other's list.
    /// </summary>
    public static async Task<TradeWhisper[]> ReadAsync(Worker worker, string? path, string thanks, string[] replies, string game, string? preferred)
    {
        string name = DesktopPreferences.GameName(game);
        if (path is not null && GameHotkey.GameOfLog(path) != game)
            throw new IOException($"Сейчас открыта другая игра. Переключитесь на {name}, чтобы увидеть сделки.");
        if (path is null || !File.Exists(path))
            throw new IOException($"Запустите {name}, чтобы загрузить сообщения о сделках из чата.");
        string[] lines;
        await using (var file = new FileStream(path, FileMode.Open, FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete, 4096, useAsync: true))
        {
            long start = Math.Max(0, file.Length - 65536);
            file.Position = start;
            using var reader = new StreamReader(file);
            if (start > 0) await reader.ReadLineAsync();
            lines = (await reader.ReadToEndAsync()).Split('\n');
        }
        return await worker.SendAsync<TradeWhisper[]>(new { action = "trades", lines, thanks, replies, preferred });
    }
}
