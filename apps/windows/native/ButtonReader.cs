using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

/// <summary>Samples Windows buttons without global hooks or grabbing a controller from the game.</summary>
internal sealed class ButtonReader
{
    private readonly ButtonEdges mouse = new();
    private readonly ButtonEdges[] controllers = [new(), new(), new(), new()];
    private readonly long[] probeAfter = new long[4];
    private bool xinputUnavailable;

    public void Reset()
    {
        HasController = false;
        mouse.Reset();
        foreach (var controller in controllers) controller.Reset();
        Array.Clear(probeAfter);
    }

    public static bool Down(Keys key) => key != Keys.None && GetAsyncKeyState((int)key) < 0;

    public static uint Modifiers =>
        (Down(Keys.Menu) ? 1u : 0) | (Down(Keys.ControlKey) ? 2u : 0) | (Down(Keys.ShiftKey) ? 4u : 0);

    public bool HasController { get; private set; }

    public (Keys Key, uint Modifiers) Mouse()
    {
        uint held = (Down(Keys.MButton) ? 1u : 0) | (Down(Keys.XButton1) ? 2u : 0) | (Down(Keys.XButton2) ? 4u : 0);
        uint pressed = mouse.Sample(held);
        if (pressed == 0 || Down(Keys.LWin) || Down(Keys.RWin)) return default;
        var key = (pressed & 1) != 0 ? Keys.MButton : (pressed & 2) != 0 ? Keys.XButton1 : Keys.XButton2;
        return (key, Modifiers);
    }

    public uint Gamepads()
    {
        if (xinputUnavailable) return 0;
        HasController = false;
        uint pressed = 0;
        long now = Environment.TickCount64;
        for (int i = 0; i < controllers.Length; i++)
        {
            if (now < probeAfter[i]) continue;
            try
            {
                if (XInputGetState((uint)i, out var state) == 0)
                {
                    HasController = true;
                    pressed |= controllers[i].SamplePad(state.Buttons, state.LeftTrigger, state.RightTrigger);
                }
                else
                {
                    controllers[i].Reset();
                    // Don't ask Windows for disconnected devices on every frame.
                    probeAfter[i] = now + 1500 + i * 100;
                }
            }
            catch (Exception error) when (error is DllNotFoundException or EntryPointNotFoundException)
            {
                xinputUnavailable = true;
                break;
            }
        }
        return pressed;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ControllerState
    {
        public uint Packet;
        public ushort Buttons;
        public byte LeftTrigger, RightTrigger;
        public short LeftX, LeftY, RightX, RightY;
    }

    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("xinput1_4.dll")] private static extern uint XInputGetState(uint index, out ControllerState state);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
}
