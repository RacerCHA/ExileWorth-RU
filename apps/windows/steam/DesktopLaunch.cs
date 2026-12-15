using System.Runtime.InteropServices;
using System.Runtime.Versioning;

// Steam follows descendants even when the launcher disposes its Process handle.
// Ask the existing interactive desktop's automation object to create the tray
// process. A local Shell.Application or Process.Start would lose that boundary.
// https://devblogs.microsoft.com/oldnewthing/20131118-00/?p=2643
[SupportedOSPlatform("windows")]
internal static class DesktopLaunch
{
    [System.Diagnostics.Conditional("EW_STEAM_TEST")]
    private static void Record(string result)
    {
        try
        {
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ExileWorth TEST 0.1.39.3");
            Directory.CreateDirectory(root);
            File.AppendAllText(Path.Combine(root, "steam-test.log"),
                $"{DateTimeOffset.Now:O} Helper PID {Environment.ProcessId}: {result}{Environment.NewLine}");
        }
        catch (Exception) { /* Diagnostics must never affect launch. */ }
    }

    internal static void StartTray()
    {
        try
        {
            if (Mutex.TryOpenExisting(@"Local\Vaaluation.Windows", out var running))
            {
                running.Dispose();
                Record("Existing instance, no launch requested");
                return;
            }

            string directory = AppContext.BaseDirectory;
            string app = Path.Combine(directory, "ExileWorth.exe");
            if (!File.Exists(app)) { Record("Missing ExileWorth.exe"); return; }

            var windowsType = Type.GetTypeFromCLSID(new Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39"), true)!;
            var windows = (IShellWindows)Activator.CreateInstance(windowsType)!;
            object location = 0; // CSIDL_DESKTOP
            object? root = null;
            const int desktop = 8, needDispatch = 1;
            var services = (IServiceProvider)windows.FindWindowSW(ref location, ref root, desktop, out _, needDispatch);
            var topLevelBrowser = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837");
            var browserId = typeof(IShellBrowser).GUID;
            var browser = (IShellBrowser)services.QueryService(ref topLevelBrowser, ref browserId);
            var view = browser.QueryActiveShellView();
            var dispatch = new Guid("00020400-0000-0000-C000-000000000046");
            const uint background = 0;
            dynamic folder = view.GetItemObject(background, ref dispatch);
            folder.Application.ShellExecute(app, "--tray --with-game", directory, "open", 1);
            Record("Desktop ShellExecute returned");
        }
        catch (Exception error)
        {
            // Never fall back to creating a Steam-owned persistent process.
            // The game is already running and the user can still open the app.
            Record(error.ToString());
            System.Diagnostics.Trace.WriteLine(error);
        }
    }

    // Partial Windows SDK interfaces. Unused methods preserve the native
    // vtable order (including IOleWindow on IShellBrowser and IShellView).
    [ComImport, Guid("85CB6900-4D95-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface IShellWindows
    {
        void Count();
        void Item();
        void NewEnum();
        void Register();
        void RegisterPending();
        void Revoke();
        void OnNavigate();
        void OnActivated();
        [return: MarshalAs(UnmanagedType.IDispatch)]
        object FindWindowSW([In, MarshalAs(UnmanagedType.Struct)] ref object location,
            [In, MarshalAs(UnmanagedType.Struct)] ref object? root, int windowClass, out int hwnd, int options);
    }

    [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IServiceProvider
    {
        [return: MarshalAs(UnmanagedType.IUnknown)]
        object QueryService(ref Guid service, ref Guid iid);
    }

    [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellBrowser
    {
        void GetWindow();
        void ContextSensitiveHelp();
        void InsertMenusSB();
        void SetMenuSB();
        void RemoveMenusSB();
        void SetStatusTextSB();
        void EnableModelessSB();
        void TranslateAcceleratorSB();
        void BrowseObject();
        void GetViewStateStream();
        void GetControlWindow();
        void SendControlMsgSB();
        IShellView QueryActiveShellView();
    }

    [ComImport, Guid("000214E3-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellView
    {
        void GetWindow();
        void ContextSensitiveHelp();
        void TranslateAccelerator();
        void EnableModeless();
        void UIActivate();
        void Refresh();
        void CreateViewWindow();
        void DestroyViewWindow();
        void GetCurrentInfo();
        void AddPropertySheetPages();
        void SaveViewState();
        void SelectItem();
        [return: MarshalAs(UnmanagedType.IDispatch)]
        object GetItemObject(uint item, ref Guid iid);
    }
}
