namespace ONIStudio;

internal class StudioFrame : Form
{
    protected static readonly Color LightPanel = Color.FromArgb(246, 249, 252);
    private static readonly Color StudioPanel = Color.FromArgb(46, 50, 58);
    protected int hoveredCaption { get; private set; }
    private const int WmNcCalcSize = 0x0083;
    private const int WmNcHitTest = 0x0084;
    private const int HitTop = 12, HitTopLeft = 13, HitTopRight = 14;
    private const int DwmwaBorderColor = 34;

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr window);

    [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, in uint value, int size);

    protected override void OnHandleCreated(EventArgs args)
    {
        base.OnHandleCreated(args);
        ApplyFrameTheme(BackColor != LightPanel, BackColor == StudioPanel);
    }

    internal void ApplyFrameTheme(bool dark, bool studio = false)
    {
        BackColor = studio ? StudioPanel : dark ? Color.FromArgb(27, 27, 28) : LightPanel;
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)) return;
        var border = studio ? Color.FromArgb(58, 62, 65) : dark ? Color.FromArgb(59, 59, 60) : Color.FromArgb(211, 216, 222);
        var color = (uint)ColorTranslator.ToWin32(border);
        DwmSetWindowAttribute(Handle, DwmwaBorderColor, color, sizeof(uint));
    }

    private void UpdateResizeBorder()
    {
        Padding = WindowState == FormWindowState.Normal
            ? new Padding(0, LogicalToDeviceUnits(5), 0, 0)
            : Padding.Empty;
    }

    protected void HighlightCaption(int positionFromRight)
    {
        hoveredCaption = positionFromRight;
        if (Padding.Top > 0) Invalidate(new Rectangle(0, 0, ClientSize.Width, Padding.Top));
    }

    protected override void OnPaint(PaintEventArgs args)
    {
        base.OnPaint(args);
        if (hoveredCaption == 0 || Padding.Top == 0) return;
        var left = ClientSize.Width - LogicalToDeviceUnits(46 * hoveredCaption);
        var right = ClientSize.Width - LogicalToDeviceUnits(46 * (hoveredCaption - 1));
        var light = BackColor == LightPanel;
        var color = hoveredCaption switch
        {
            1 => Color.FromArgb(232, 17, 35),
            4 when TopMost && BackColor == StudioPanel => Color.FromArgb(52, 75, 98),
            _ when BackColor == StudioPanel => Color.FromArgb(62, 66, 73),
            4 when TopMost => light ? Color.FromArgb(234, 237, 240) : Color.FromArgb(45, 45, 46),
            _ => light ? Color.FromArgb(228, 232, 236) : Color.FromArgb(39, 39, 44)
        };
        using var brush = new SolidBrush(color);
        args.Graphics.FillRectangle(brush, left, 0, right - left, Padding.Top);
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == WmNcHitTest && Padding.Top > 0)
        {
            var point = PointToClient(new Point(unchecked((int)message.LParam)));
            if (point.Y >= 0 && point.Y < Padding.Top)
            {
                var corner = LogicalToDeviceUnits(10);
                message.Result = point.X < corner ? HitTopLeft :
                    point.X >= ClientSize.Width - corner ? HitTopRight : HitTop;
                return;
            }
        }
        if (message.Msg != WmNcCalcSize)
        {
            base.WndProc(ref message);
            return;
        }

        var outer = System.Runtime.InteropServices.Marshal.PtrToStructure<NativeRect>(message.LParam);
        base.WndProc(ref message);
        var inner = System.Runtime.InteropServices.Marshal.PtrToStructure<NativeRect>(message.LParam);
        inner.Top = IsZoomed(message.HWnd) ? outer.Top + outer.Bottom - inner.Bottom : outer.Top;
        System.Runtime.InteropServices.Marshal.StructureToPtr(inner, message.LParam, false);
        message.Result = 0;
    }

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    private struct NativeRect
    {
        public int Left, Top, Right, Bottom;
    }

    internal StudioFrame()
    {
        Resize += (_, _) => UpdateResizeBorder();
        DpiChanged += (_, _) => UpdateResizeBorder();
        UpdateResizeBorder();
    }

    internal void HandleFrameCommand(string command)
    {
        switch (command)
        {
            case "\"caption-clear\"": HighlightCaption(0); return;
            case "\"caption-close\"": HighlightCaption(1); return;
            case "\"caption-max\"": HighlightCaption(2); return;
            case "\"caption-min\"": HighlightCaption(3); return;
            case "\"caption-pin\"": HighlightCaption(4); return;
            case "\"dark\"": ApplyFrameTheme(true); return;
            case "\"studio-dark\"": ApplyFrameTheme(true, true); return;
            case "\"light\"": ApplyFrameTheme(false); return;
            case "\"minimize\"": HighlightCaption(0); WindowState = FormWindowState.Minimized; return;
            case "\"maximize\"":
                WindowState = WindowState == FormWindowState.Maximized
                    ? FormWindowState.Normal : FormWindowState.Maximized;
                return;
            case "\"close\"": Close(); return;
        }
    }
}
