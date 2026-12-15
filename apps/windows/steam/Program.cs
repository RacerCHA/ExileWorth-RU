using System.ComponentModel;
using System.Diagnostics;

// Steam substitutes the original executable and arguments for %command%.
// Keep the foreground launcher's lifetime tied to the game, not the tray app.
if (args.Length == 0 || !Path.IsPathFullyQualified(args[0]) ||
    !Path.GetExtension(args[0]).Equals(".exe", StringComparison.OrdinalIgnoreCase) ||
    !GameClients.Names.Contains(Path.GetFileNameWithoutExtension(args[0]), StringComparer.OrdinalIgnoreCase))
    return 2;

var game = new ProcessStartInfo(args[0])
{
    WorkingDirectory = Path.GetDirectoryName(args[0])!,
    UseShellExecute = false,
    CreateNoWindow = true,
};
foreach (string arg in args.Skip(1)) game.ArgumentList.Add(arg);

Process? client;
try { client = Process.Start(game); }
catch (Exception e) when (e is Win32Exception or IOException or InvalidOperationException) { return 3; }
if (client is null) return 3;
using (client)
{
    try
    {
        // The app handles duplicate tray starts silently. Always pass fixed
        // arguments here so the game's flags can't trigger app commands.
        using var tray = Process.Start(new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "ExileWorth.exe"))
        {
            WorkingDirectory = AppContext.BaseDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
            ArgumentList = { "--tray", "--with-game" },
        });
    }
    catch (Exception e) when (e is Win32Exception or IOException or InvalidOperationException)
    {
        // An unavailable overlay must never prevent the game from running.
    }
    client.WaitForExit();
    return client.ExitCode;
}
