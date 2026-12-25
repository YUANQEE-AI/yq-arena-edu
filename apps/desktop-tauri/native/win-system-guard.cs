// YQ Arena 具身智能教育实训平台 - Windows 系统级课堂守护辅助进程
// 编译方式：csc.exe /nologo /optimize+ /target:winexe /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:yq-system-guard.exe win-system-guard.cs
// 协议：通过标准输入/输出逐行 JSON 通信；父进程异常退出或按下 Ctrl+Shift+Alt+U 时自动立即释放全部底层钩子与黑屏遮罩。

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace YqSystemGuard
{
    internal sealed class BlackoutForm : Form
    {
        private readonly Label _titleLabel;
        private readonly Label _subLabel;
        private readonly Font _titleFont;
        private readonly Font _subFont;

        public BlackoutForm(Rectangle bounds, string message)
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Bounds = bounds;
            BackColor = Color.FromArgb(8, 12, 18);
            TopMost = true;
            ShowInTaskbar = false;
            KeyPreview = true;

            _titleFont = new Font("Microsoft YaHei UI", 32f, FontStyle.Bold);
            _subFont = new Font("Microsoft YaHei UI", 11f, FontStyle.Regular);

            _titleLabel = new Label
            {
                Text = string.IsNullOrWhiteSpace(message) ? "请抬头看老师 · 课堂肃静模式" : message,
                ForeColor = Color.White,
                BackColor = Color.Transparent,
                AutoSize = false,
                TextAlign = ContentAlignment.MiddleCenter,
                Font = _titleFont,
                Dock = DockStyle.Fill
            };

            _subLabel = new Label
            {
                Text = "YQ Arena 具身智能教育实训平台 · 教师解锁后自动恢复（现场应急解锁：Ctrl + Shift + Alt + U）",
                ForeColor = Color.FromArgb(148, 163, 184),
                BackColor = Color.Transparent,
                AutoSize = false,
                Height = 56,
                TextAlign = ContentAlignment.MiddleCenter,
                Font = _subFont,
                Dock = DockStyle.Bottom
            };

            Controls.Add(_titleLabel);
            Controls.Add(_subLabel);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_titleFont != null)
                {
                    _titleFont.Dispose();
                }
                if (_subFont != null)
                {
                    _subFont.Dispose();
                }
            }
            base.Dispose(disposing);
        }

        public void SetMessage(string message)
        {
            _titleLabel.Text = string.IsNullOrWhiteSpace(message) ? "请抬头看老师 · 课堂肃静模式" : message;
        }

        protected override CreateParams CreateParams
        {
            get
            {
                const int WS_EX_TOOLWINDOW = 0x00000080;
                const int WS_EX_TOPMOST = 0x00000008;
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
                return cp;
            }
        }
    }

    internal sealed class GuardApplicationContext : ApplicationContext
    {
        private const int WH_KEYBOARD_LL = 13;
        private const int WH_MOUSE_LL = 14;
        private const int WM_KEYDOWN = 0x0100;
        private const int WM_KEYUP = 0x0101;
        private const int WM_SYSKEYDOWN = 0x0104;
        private const int WM_SYSKEYUP = 0x0105;
        private const int WM_LBUTTONUP = 0x0202;
        private const int WM_RBUTTONUP = 0x0205;
        private const int WM_MBUTTONUP = 0x0208;
        private const int WM_XBUTTONUP = 0x020C;

        private const int VK_TAB = 0x09;
        private const int VK_ESCAPE = 0x1B;
        private const int VK_LWIN = 0x5B;
        private const int VK_RWIN = 0x5C;
        private const int VK_F4 = 0x73;
        private const int VK_F11 = 0x7A;
        private const int VK_U = 0x55;
        private const int VK_CONTROL = 0x11;
        private const int VK_SHIFT = 0x10;
        private const int VK_MENU = 0x12;

        private const uint LLKHF_ALTDOWN = 0x20;

        private delegate IntPtr LowLevelProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_SHOWWINDOW = 0x0040;

        private readonly Control _invoker;
        private readonly LowLevelProc _kbProc;
        private readonly LowLevelProc _mouseProc;
        private readonly List<BlackoutForm> _blackoutForms = new List<BlackoutForm>();
        private readonly object _stdoutLock = new object();
        private readonly StreamWriter _writer;
        private readonly int _parentPid;
        private readonly bool _dryRunPower;

        private const string DEFAULT_BLACK_MESSAGE = "请抬头看老师 · 课堂肃静模式";

        private IntPtr _kbHook = IntPtr.Zero;
        private IntPtr _mouseHook = IntPtr.Zero;
        private bool _keysLocked = false;
        private bool _inputLocked = false;
        private bool _blackScreen = false;
        private string _blackMessage = DEFAULT_BLACK_MESSAGE;
        private volatile bool _shuttingDown = false;

        public GuardApplicationContext(int parentPid, bool dryRunPower)
        {
            _parentPid = parentPid;
            _dryRunPower = dryRunPower;
            _writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };

            _invoker = new Control();
            var unused = _invoker.Handle; // Force handle creation on UI thread

            _kbProc = KeyboardHookCallback;
            _mouseProc = MouseHookCallback;

            SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;

            StartStdinLoop();
            if (_parentPid > 0)
            {
                StartParentWatcher(_parentPid);
            }

            EmitStatus("ready");
        }

        private void OnDisplaySettingsChanged(object sender, EventArgs e)
        {
            BeginInvokeSafe(RebuildBlackoutWindowsOnDisplayChange);
        }

        private void RebuildBlackoutWindowsOnDisplayChange()
        {
            if (_shuttingDown) return;
            if (_blackScreen)
            {
                foreach (var f in _blackoutForms)
                {
                    try { f.Hide(); f.Close(); f.Dispose(); } catch { }
                }
                _blackoutForms.Clear();
                SyncBlackoutWindows();
            }
            EmitStatus("status");
        }

        private static bool IsKeyDown(int vk)
        {
            return (GetAsyncKeyState(vk) & 0x8000) != 0;
        }

        private static bool IsElevated()
        {
            try
            {
                using (WindowsIdentity id = WindowsIdentity.GetCurrent())
                {
                    return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch
            {
                return false;
            }
        }

        private void EmitJson(string json)
        {
            lock (_stdoutLock)
            {
                try
                {
                    _writer.WriteLine(json);
                }
                catch
                {
                    // ignore broken pipe
                }
            }
        }

        private void EmitStatus(string evName)
        {
            int monitors = 1;
            try { monitors = Screen.AllScreens.Length; } catch { monitors = 1; }
            string json = string.Format(
                "{{\"ok\":true,\"event\":\"{0}\",\"keys_locked\":{1},\"input_locked\":{2},\"black_screen\":{3},\"kb_hook\":{4},\"mouse_hook\":{5},\"monitors\":{6},\"elevated\":{7},\"pid\":{8}}}",
                evName,
                _keysLocked ? "true" : "false",
                _inputLocked ? "true" : "false",
                _blackScreen ? "true" : "false",
                _kbHook != IntPtr.Zero ? "true" : "false",
                _mouseHook != IntPtr.Zero ? "true" : "false",
                monitors,
                IsElevated() ? "true" : "false",
                Process.GetCurrentProcess().Id
            );
            EmitJson(json);
        }

        private void SyncHooks()
        {
            bool needKb = _keysLocked || _inputLocked || _blackScreen;
            bool needMouse = _inputLocked || _blackScreen;

            using (Process curProcess = Process.GetCurrentProcess())
            using (ProcessModule curModule = curProcess.MainModule)
            {
                IntPtr hMod = GetModuleHandle(curModule != null ? curModule.ModuleName : null);

                if (needKb && _kbHook == IntPtr.Zero)
                {
                    _kbHook = SetWindowsHookEx(WH_KEYBOARD_LL, _kbProc, hMod, 0);
                }
                else if (!needKb && _kbHook != IntPtr.Zero)
                {
                    UnhookWindowsHookEx(_kbHook);
                    _kbHook = IntPtr.Zero;
                }

                if (needMouse && _mouseHook == IntPtr.Zero)
                {
                    _mouseHook = SetWindowsHookEx(WH_MOUSE_LL, _mouseProc, hMod, 0);
                }
                else if (!needMouse && _mouseHook != IntPtr.Zero)
                {
                    UnhookWindowsHookEx(_mouseHook);
                    _mouseHook = IntPtr.Zero;
                }
            }
        }

        private void SyncBlackoutWindows()
        {
            if (!_blackScreen)
            {
                foreach (var f in _blackoutForms)
                {
                    try { f.Hide(); f.Close(); f.Dispose(); } catch { }
                }
                _blackoutForms.Clear();
                return;
            }

            if (_blackoutForms.Count == 0)
            {
                foreach (Screen scr in Screen.AllScreens)
                {
                    var form = new BlackoutForm(scr.Bounds, _blackMessage);
                    form.Show();
                    SetWindowPos(form.Handle, HWND_TOPMOST, scr.Bounds.X, scr.Bounds.Y, scr.Bounds.Width, scr.Bounds.Height, SWP_SHOWWINDOW);
                    _blackoutForms.Add(form);
                }
            }
            else
            {
                foreach (var f in _blackoutForms)
                {
                    f.SetMessage(_blackMessage);
                    SetWindowPos(f.Handle, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
                }
            }
        }

        private void ApplyState(bool keysLocked, bool inputLocked, bool blackScreen, bool hasMessage, string message)
        {
            _keysLocked = keysLocked;
            _inputLocked = inputLocked;
            _blackScreen = blackScreen;
            if (hasMessage)
            {
                _blackMessage = string.IsNullOrWhiteSpace(message) ? DEFAULT_BLACK_MESSAGE : message;
            }
            SyncHooks();
            SyncBlackoutWindows();
            EmitStatus("status");
        }

        private void ApplyStatePatch(bool? keysOpt, bool? inputOpt, bool? blackOpt, bool hasMessage, string message)
        {
            ApplyState(
                keysOpt ?? _keysLocked,
                inputOpt ?? _inputLocked,
                blackOpt ?? _blackScreen,
                hasMessage,
                message
            );
        }

        private void EmergencyUnlock()
        {
            _keysLocked = false;
            _inputLocked = false;
            _blackScreen = false;
            SyncHooks();
            SyncBlackoutWindows();
            EmitJson("{\"ok\":true,\"event\":\"emergency_unlock\",\"keys_locked\":false,\"input_locked\":false,\"black_screen\":false}");
        }

        private IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int msg = wParam.ToInt32();
                bool isKeyDownMsg = (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN);
                bool isKeyUpMsg = (msg == WM_KEYUP || msg == WM_SYSKEYUP);

                // Always allow WM_KEYUP / WM_SYSKEYUP through so held keys never get stuck when locks engage
                if (isKeyUpMsg)
                {
                    return CallNextHookEx(_kbHook, nCode, wParam, lParam);
                }

                if (isKeyDownMsg)
                {
                    KBDLLHOOKSTRUCT info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
                    int vk = (int)info.vkCode;
                    bool altDown = ((info.flags & LLKHF_ALTDOWN) != 0) || IsKeyDown(VK_MENU);
                    bool ctrlDown = IsKeyDown(VK_CONTROL);
                    bool shiftDown = IsKeyDown(VK_SHIFT);

                    // 始终优先检测教师现场应急解锁组合键 Ctrl + Shift + Alt + U
                    if (vk == VK_U && ctrlDown && shiftDown && altDown)
                    {
                        BeginInvokeSafe(EmergencyUnlock);
                        return new IntPtr(1);
                    }

                    // 锁键鼠或肃静黑屏模式：屏蔽除应急解锁修饰键外的一切按键
                    if (_inputLocked || _blackScreen)
                    {
                        if (vk == VK_CONTROL || vk == VK_SHIFT || vk == VK_MENU || vk == 0xA2 || vk == 0xA3 || vk == 0xA0 || vk == 0xA1 || vk == 0xA4 || vk == 0xA5)
                        {
                            return CallNextHookEx(_kbHook, nCode, wParam, lParam);
                        }
                        return new IntPtr(1);
                    }

                    // 专注锁屏底层禁键模式：屏蔽 Win 键、Alt+Tab、Alt+Esc、Alt+F4、Ctrl+Esc、Ctrl+Shift+Esc、F11
                    if (_keysLocked)
                    {
                        if (vk == VK_LWIN || vk == VK_RWIN) return new IntPtr(1);
                        if (altDown && (vk == VK_TAB || vk == VK_ESCAPE || vk == VK_F4)) return new IntPtr(1);
                        if (ctrlDown && vk == VK_ESCAPE) return new IntPtr(1);
                        if (vk == VK_F11) return new IntPtr(1);
                    }
                }
            }
            return CallNextHookEx(_kbHook, nCode, wParam, lParam);
        }

        private IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && (_inputLocked || _blackScreen))
            {
                int msg = wParam.ToInt32();
                // Always allow mouse button-up messages through so mid-drag locking never sticks mouse buttons
                if (msg == WM_LBUTTONUP || msg == WM_RBUTTONUP || msg == WM_MBUTTONUP || msg == WM_XBUTTONUP)
                {
                    return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                }
                return new IntPtr(1);
            }
            return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
        }

        private void ExecutePower(string mode, int delayS)
        {
            int clamped = Math.Max(5, Math.Min(300, delayS <= 0 ? 10 : delayS));
            string args = null;
            if (mode == "reboot")
            {
                args = string.Format("/r /t {0} /c \"YQ Arena 教师端远程指令：教室终端将在 {0} 秒后重启\"", clamped);
            }
            else if (mode == "shutdown")
            {
                args = string.Format("/s /t {0} /c \"YQ Arena 教师端远程指令：教室终端将在 {0} 秒后关机\"", clamped);
            }
            else if (mode == "cancel")
            {
                args = "/a";
            }

            if (string.IsNullOrEmpty(args))
            {
                EmitJson("{\"ok\":false,\"event\":\"power_result\",\"error\":\"invalid_mode\"}");
                return;
            }

            if (_dryRunPower)
            {
                EmitJson(string.Format("{{\"ok\":true,\"event\":\"power_result\",\"mode\":\"{0}\",\"delay_s\":{1},\"dry_run\":true}}", mode, clamped));
                return;
            }

            try
            {
                string shutdownPath = Path.Combine(Environment.SystemDirectory, "shutdown.exe");
                var psi = new ProcessStartInfo(shutdownPath, args)
                {
                    CreateNoWindow = true,
                    UseShellExecute = false
                };
                Process.Start(psi);
                EmitJson(string.Format("{{\"ok\":true,\"event\":\"power_result\",\"mode\":\"{0}\",\"delay_s\":{1},\"dry_run\":false}}", mode, clamped));
            }
            catch (Exception ex)
            {
                EmitJson(string.Format("{{\"ok\":false,\"event\":\"power_result\",\"mode\":\"{0}\",\"error\":\"{1}\"}}", mode, EscapeJson(ex.Message)));
            }
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ");
        }

        private static string ReadJsonString(string line, string key)
        {
            var m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!m.Success) return null;
            return Regex.Unescape(m.Groups[1].Value);
        }

        private static bool? ReadJsonBool(string line, string key)
        {
            var m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(true|false)");
            if (!m.Success) return null;
            return m.Groups[1].Value == "true";
        }

        private static int? ReadJsonInt(string line, string key)
        {
            var m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+)");
            if (!m.Success) return null;
            int val;
            return int.TryParse(m.Groups[1].Value, out val) ? (int?)val : null;
        }

        private void HandleCommandLine(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return;
            string cmd = ReadJsonString(raw, "cmd") ?? "";

            if (cmd == "set_state")
            {
                bool? keysOpt = ReadJsonBool(raw, "lock_keys");
                bool? inpOpt = ReadJsonBool(raw, "input_locked");
                bool? blkOpt = ReadJsonBool(raw, "black_screen");
                bool hasMsg = raw.IndexOf("\"message\"", StringComparison.Ordinal) >= 0;
                string msg = ReadJsonString(raw, "message");
                BeginInvokeSafe(() => ApplyStatePatch(keysOpt, inpOpt, blkOpt, hasMsg, msg));
            }
            else if (cmd == "unlock_all")
            {
                BeginInvokeSafe(() => ApplyState(false, false, false, true, ""));
            }
            else if (cmd == "power")
            {
                string mode = ReadJsonString(raw, "mode") ?? "";
                int delayS = ReadJsonInt(raw, "delay_s") ?? 10;
                BeginInvokeSafe(() => ExecutePower(mode, delayS));
            }
            else if (cmd == "status" || cmd == "ping")
            {
                BeginInvokeSafe(() => EmitStatus("status"));
            }
            else if (cmd == "quit")
            {
                BeginInvokeSafe(ShutdownAndExit);
            }
        }

        private void BeginInvokeSafe(Action action)
        {
            if (_shuttingDown) return;
            try
            {
                if (_invoker.IsHandleCreated && !_invoker.IsDisposed)
                {
                    _invoker.BeginInvoke(action);
                }
            }
            catch
            {
                // ignore during shutdown
            }
        }

        private void StartStdinLoop()
        {
            var t = new Thread(() =>
            {
                try
                {
                    using (var reader = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
                    {
                        string line;
                        while (!_shuttingDown && (line = reader.ReadLine()) != null)
                        {
                            HandleCommandLine(line);
                        }
                    }
                }
                catch
                {
                    // stdin closed
                }
                finally
                {
                    BeginInvokeSafe(ShutdownAndExit);
                }
            })
            {
                IsBackground = true
            };
            t.Start();
        }

        private void StartParentWatcher(int pid)
        {
            var t = new Thread(() =>
            {
                try
                {
                    using (Process p = Process.GetProcessById(pid))
                    {
                        p.WaitForExit();
                    }
                }
                catch
                {
                    // parent already gone
                }
                finally
                {
                    BeginInvokeSafe(ShutdownAndExit);
                }
            })
            {
                IsBackground = true
            };
            t.Start();
        }

        private void ShutdownAndExit()
        {
            if (_shuttingDown) return;
            _shuttingDown = true;
            _keysLocked = false;
            _inputLocked = false;
            _blackScreen = false;
            try { SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged; } catch { }
            try { SyncHooks(); } catch { }
            try { SyncBlackoutWindows(); } catch { }
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged; } catch { }
                try { _invoker.Dispose(); } catch { }
                try { _writer.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }

    internal static class Program
    {
        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private static void EnablePerMonitorDpiV2()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (IntPtr)(-4)
                if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
                {
                    SetProcessDPIAware();
                }
            }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }
        }

        [STAThread]
        private static void Main(string[] args)
        {
            EnablePerMonitorDpiV2();
            int parentPid = 0;
            bool dryRunPower = false;
            foreach (string a in args)
            {
                if (a.StartsWith("--parent-pid="))
                {
                    int.TryParse(a.Substring("--parent-pid=".Length), out parentPid);
                }
                else if (a == "--dry-run-power")
                {
                    dryRunPower = true;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new GuardApplicationContext(parentPid, dryRunPower));
        }
    }
}
