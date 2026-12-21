using System.ComponentModel;
using System.Diagnostics;

// Steam substitutes the original executable and arguments for %command%.
// Keep the foreground launcher's lifetime tied to the game, not CHApoe Overlay.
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
    if (OperatingSystem.IsWindows())
    {
        // Keep COM on its own apartment. A stalled desktop must never hold
        // the Steam session open after the client exits.
        var launch = new Thread(DesktopLaunch.OpenDesktop) { IsBackground = true };
        launch.SetApartmentState(ApartmentState.STA);
        launch.Start();
    }
    client.WaitForExit();
    return client.ExitCode;
}
