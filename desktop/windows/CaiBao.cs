using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

[assembly: System.Reflection.AssemblyTitle("彩宝")]
[assembly: System.Reflection.AssemblyProduct("CaiBao")]
[assembly: System.Reflection.AssemblyVersion("0.35.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("0.35.0.0")]

namespace CaiBao {
    internal sealed partial class PetWindow : Window {
        private readonly LocalBackend backend = new LocalBackend();
        private readonly WebView2CompositionControl pet = new WebView2CompositionControl();
        private readonly List<Window> workspaces = new List<Window>();
        private readonly HashSet<Window> dirty = new HashSet<Window>();
        private readonly string dataRoot;
        private CoreWebView2Environment profile;
        private Uri origin;
        private Forms.NotifyIcon tray;
        private bool compact = true;
        private bool closing;

        [STAThread]
        private static int Main() {
#if SMOKE
            string root = Environment.GetEnvironmentVariable("CAIBAO_SMOKE_DIR");
            if (String.IsNullOrEmpty(root)) return 2;
            return new Application().Run(new PetWindow(root));
#else
            bool first;
            using (var single = new Mutex(true, @"Local\CaiBao.Desktop.Single", out first))
            using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\CaiBao.Desktop.Show")) {
                if (!first) { show.Set(); return 0; }
                var app = new Application();
                var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                        "CaiBao", "Desktop");
                var window = new PetWindow(root);
                var listen = ThreadPool.RegisterWaitForSingleObject(show, (s, timeout) => {
                    window.Dispatcher.BeginInvoke((Action)window.Reveal);
                }, null, Timeout.Infinite, false);
                try { return app.Run(window); }
                finally { listen.Unregister(null); single.ReleaseMutex(); }
            }
#endif
        }

        private PetWindow(string root) {
            dataRoot = root;
            Title = "彩宝";
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            ResizeMode = ResizeMode.NoResize;
            Background = Brushes.Transparent;
            ShowInTaskbar = false;
            Topmost = true;
            WindowStartupLocation = WindowStartupLocation.Manual;
            var area = SystemParameters.WorkArea;
            Width = Math.Min(300, area.Width);
            Height = Math.Min(340, area.Height);
            Left = area.Right - Width - 22;
            Top = area.Bottom - Height - 15;
            pet.DefaultBackgroundColor = Drawing.Color.Transparent;
            pet.AllowExternalDrop = false;
            Content = pet;
#if SMOKE
            HideForSmoke(this);
#else
            InitTray();
#endif
            Loaded += LoadedPet;
            Closing += ClosePet;
            Closed += (s, e) => {
                if (tray != null) { tray.Visible = false; tray.Dispose(); }
                pet.Dispose();
                backend.Dispose();
            };
        }

        private void Reveal() {
            if (closing) return;
            Show();
            Activate();
        }

        private void InitTray() {
            var menu = new Forms.ContextMenuStrip();
            menu.Items.Add("显示彩宝", null, (s, e) => Reveal());
            menu.Items.Add("收起到托盘", null, (s, e) => Hide());
            menu.Items.Add("打开交付本", null, (s, e) => OpenPath("/delivery"));
            menu.Items.Add("打开工作台", null, (s, e) => OpenPath("/"));
            var pin = new Forms.ToolStripMenuItem("窗口置顶") {Checked = true, CheckOnClick = true};
            pin.CheckedChanged += (s, e) => Topmost = pin.Checked;
            menu.Items.Add(pin);
            menu.Items.Add("退出彩宝", null, (s, e) => Close());
            tray = new Forms.NotifyIcon {
                Icon = Drawing.Icon.ExtractAssociatedIcon(System.Reflection.Assembly.GetExecutingAssembly().Location),
                ContextMenuStrip = menu, Text = "彩宝 · 正在启动", Visible = true
            };
            tray.MouseClick += (s, e) => { if (e.Button == Forms.MouseButtons.Left) Reveal(); };
        }

        private async void LoadedPet(object sender, RoutedEventArgs e) {
            Loaded -= LoadedPet;
            try {
                backend.UnexpectedExit += () => Dispatcher.BeginInvoke((Action)(() => {
                    if (!closing) Fail(new InvalidOperationException("本机服务已停止。请退出后重新打开彩宝。"));
                }));
                origin = await backend.StartAsync(dataRoot);
                if (closing) return;
                profile = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataRoot, "WebView2"));
                if (closing) return;
                await pet.EnsureCoreWebView2Async(profile);
                if (closing) return;
                var core = pet.CoreWebView2;
                Secure(core, true);
#if SMOKE
                await ObserveTest(core);
#endif
                core.WebMessageReceived += PetMessage;
                core.ProcessFailed += (s, a) => {
                    if (!closing && a.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
                        Fail(new InvalidOperationException("WebView2 窗口关闭，请重新启动彩宝。"));
                };
                if (tray != null) tray.Text = "彩宝 · 右键打开交付本";
                core.Navigate(new Uri(origin, "companion?desktop=1&platform=windows").AbsoluteUri);
#if SMOKE
                await CheckPet();
#endif
            } catch (Exception error) { if (!closing) Fail(error); }
        }

        private void Fail(Exception error) {
#if SMOKE
            RecordError(error);
#else
            var hint = error is InvalidOperationException || error is TimeoutException
                ? error.Message : "桌宠需要 Microsoft Edge WebView2。请完整解压并检查运行环境。";
            MessageBox.Show(hint + "\n也可用 Browser.cmd 打开网页版，或直接打开「彩宝交付本.html」。",
                            "彩宝", MessageBoxButton.OK, MessageBoxImage.Warning);
            Close();
#endif
        }

        private bool Local(string raw, out Uri url) {
            return Uri.TryCreate(raw, UriKind.Absolute, out url) && origin != null &&
                url.Scheme == origin.Scheme && url.Host == origin.Host && url.Port == origin.Port &&
                String.IsNullOrEmpty(url.UserInfo);
        }

        private bool WorkspacePage(Uri url) {
            return url.AbsolutePath == "/" || url.AbsolutePath == "/delivery" ||
                   url.AbsolutePath == "/companion" || url.AbsolutePath == "/web/admin.html";
        }

        private void Secure(CoreWebView2 core, bool isPet) {
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsZoomControlEnabled = !isPet;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = !isPet;
            core.PermissionRequested += (s, a) => {
                // A delivery has two downloads (client ZIP and private notebook).
                // Each still has to pass DownloadStarting and the native picker.
                Uri source, requester;
                bool delivery = !isPet && Local(core.Source, out source) && source.AbsolutePath == "/delivery"
                    && Local(a.Uri, out requester) &&
                    a.PermissionKind == CoreWebView2PermissionKind.MultipleAutomaticDownloads;
                a.SavesInProfile = false;
                a.State = delivery ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
#if SMOKE
                TraceTest("permission " + a.PermissionKind + " " + a.State);
#endif
            };
            core.NavigationStarting += (s, a) => {
                Uri url;
                bool allowed = Local(a.Uri, out url) && WorkspacePage(url);
                if (isPet && allowed && url.AbsolutePath != "/companion") {
                    a.Cancel = true;
                    OpenPath(url.PathAndQuery + url.Fragment);
                } else a.Cancel = !allowed;
            };
            core.NewWindowRequested += (s, a) => {
                a.Handled = true;
                Uri url;
                if (a.IsUserInitiated && Local(a.Uri, out url) && WorkspacePage(url))
                    OpenPath(url.PathAndQuery + url.Fragment);
            };
            // Native UI actions are reserved for the top-level pet. No frames
            // or remote documents receive an executable bridge.
            core.FrameNavigationStarting += (s, a) => a.Cancel = true;
            core.DownloadStarting += (s, a) => {
                Uri source;
                var ext = Path.GetExtension(a.ResultFilePath).ToLowerInvariant();
                if (isPet || !Local(core.Source, out source) || source.AbsolutePath != "/delivery" ||
                    (ext != ".html" && ext != ".json" && ext != ".zip") ||
                    !a.DownloadOperation.Uri.StartsWith("blob:" + origin.AbsoluteUri, StringComparison.Ordinal)) {
                    a.Cancel = true;
                    return;
                }
#if SMOKE
                TraceTest("download " + ext);
                a.ResultFilePath = Path.Combine(dataRoot, "test" + ext);
                a.Handled = true;
#else
                var wait = a.GetDeferral();
                Dispatcher.BeginInvoke((Action)(() => {
                    try {
                        var picker = new Microsoft.Win32.SaveFileDialog {
                            FileName = Path.GetFileName(a.ResultFilePath), OverwritePrompt = true
                        };
                        if (picker.ShowDialog() == true) { a.ResultFilePath = picker.FileName; a.Handled = true; }
                        else a.Cancel = true;
                    } catch { a.Cancel = true; }
                    finally { wait.Complete(); }
                }));
#endif
            };
        }

        private void PetMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args) {
            Uri source;
            if (closing || !Local(args.Source, out source) || source.AbsolutePath != "/companion") return;
            string message;
            try { message = args.TryGetWebMessageAsString(); }
            catch (ArgumentException) { return; }
            if (message == null || message.Length > 90) return;
            switch (message) {
                case "hide": Hide(); break;
                case "quit": Close(); break;
                case "collapse": ResizePet(true); break;
                case "expand": ResizePet(false); break;
                case "drag":
                    if (Mouse.LeftButton == MouseButtonState.Pressed) {
                        try { DragMove(); } catch (InvalidOperationException) { }
                    }
                    break;
                case "delivery": OpenPath("/delivery"); break;
                default:
                    Guid id;
                    if (message.StartsWith("delivery:", StringComparison.Ordinal)
                        && Guid.TryParseExact(message.Substring(9), "D", out id))
                        OpenPath("/delivery#run=" + id.ToString("D"));
                    break;
            }
        }

        private void ResizePet(bool small) {
            if (compact == small) return;
            compact = small;
            double right = Left + Width, bottom = Top + Height;
            var source = PresentationSource.FromVisual(this);
            var transform = source.CompositionTarget.TransformFromDevice;
            var bounds = Forms.Screen.FromHandle(((System.Windows.Interop.HwndSource)source).Handle).WorkingArea;
            var work = Rect.Transform(new Rect(bounds.X, bounds.Y, bounds.Width, bounds.Height), transform);
            Width = Math.Min(work.Width, small ? 300 : 460);
            Height = Math.Min(work.Height, small ? 340 : 786);
            Left = Math.Max(work.Left, Math.Min(right, work.Right) - Width);
            Top = Math.Max(work.Top, Math.Min(bottom, work.Bottom) - Height);
#if SMOKE
            HideForSmoke(this);
#endif
        }

        private async void OpenPath(string path) {
            if (closing || profile == null) return;
            Uri target;
            if (!Local(new Uri(origin, path).AbsoluteUri, out target) || !WorkspacePage(target)) return;
            var view = new WebView2();
            var window = new Window {
                Title = "彩宝", Content = view, WindowStartupLocation = WindowStartupLocation.CenterScreen,
                Width = Math.Min(1300, SystemParameters.WorkArea.Width),
                Height = Math.Min(900, SystemParameters.WorkArea.Height), MinHeight = 440, MinWidth = 350
            };
#if SMOKE
            HideForSmoke(window);
#endif
            workspaces.Add(window);
            window.Closing += (s, e) => {
                if (!closing && dirty.Contains(window)) e.Cancel = !ConfirmDiscard();
            };
            window.Closed += (s, e) => { dirty.Remove(window); workspaces.Remove(window); view.Dispose(); };
            window.Show();
            try {
                await view.EnsureCoreWebView2Async(profile);
                if (closing || !workspaces.Contains(window)) return;
                var core = view.CoreWebView2;
                Secure(core, false);
                await core.AddScriptToExecuteOnDocumentCreatedAsync("window.caibaoDesktop='windows';");
#if SMOKE
                await ObserveTest(core);
#endif
                core.WebMessageReceived += (s, a) => {
                    Uri doc;
                    if (!Local(a.Source, out doc) || doc.AbsolutePath != "/delivery") return;
                    string state;
                    try { state = a.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
                    if (state == "unsaved") dirty.Add(window);
                    if (state == "saved") dirty.Remove(window);
                    Guid transfer;
                    if (state != null && state.Length == 44 && state.StartsWith("compose:", StringComparison.Ordinal)
                        && Guid.TryParseExact(state.Substring(8), "D", out transfer))
                        OpenPath("/companion#delivery=" + transfer.ToString("D"));
                };
                core.DocumentTitleChanged += (s, e) => window.Title = core.DocumentTitle;
                core.Navigate(target.AbsoluteUri);
            } catch (Exception error) {
                if (!closing && workspaces.Contains(window)) { window.Close(); Fail(error); }
            }
        }

        private static bool ConfirmDiscard() {
            return MessageBox.Show("交付本有未保存的内容。仍要关闭吗？", "彩宝", MessageBoxButton.YesNo,
                                   MessageBoxImage.Question, MessageBoxResult.No) == MessageBoxResult.Yes;
        }

        private void ClosePet(object sender, CancelEventArgs args) {
            if (dirty.Count > 0 && !ConfirmDiscard()) { args.Cancel = true; return; }
            closing = true;
            foreach (var window in workspaces.ToArray()) window.Close();
        }
    }
}
