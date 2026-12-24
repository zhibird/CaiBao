// Compiled only into the test host. No windows or tray icons on the user's
// desktop, no attached browser profile, credentials, live provider or audio.
using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace CaiBao {
    internal sealed partial class PetWindow {
        private static void HideForSmoke(Window window) {
            window.ShowInTaskbar = false;
            window.ShowActivated = false;
            window.Topmost = false;
            if (!window.IsLoaded) window.WindowStartupLocation = WindowStartupLocation.Manual;
            window.Left = -16000;
            window.Top = -16000;
            window.Opacity = 0;
        }

        private void TraceTest(string step) {
            File.AppendAllText(Path.Combine(dataRoot, "smoke.txt"), step + "\n", Encoding.UTF8);
        }

        private void RecordError(Exception error) {
            TraceTest("FAIL " + error.ToString());
            dirty.Clear();
            Application.Current.Shutdown(1);
        }

        private static async Task WaitUntil(Func<Task<bool>> check, string message) {
            for (int i=0; i<125; i++) {
                if (await check()) return;
                await Task.Delay(100);
            }
            throw new TimeoutException(message);
        }

        private async Task ObserveTest(CoreWebView2 core) {
            core.NavigationCompleted += (s, e) => {
                TraceTest("nav " + e.HttpStatusCode + " " + e.WebErrorStatus);
            };
            core.WebResourceResponseReceived += (s, e) => {
                Uri url;
                if (e.Response.StatusCode >= 400 && e.Response.StatusCode != 401 && Local(e.Request.Uri, out url))
                    TraceTest("HTTP " + e.Response.StatusCode + " " + url.AbsolutePath);
            };
            await core.AddScriptToExecuteOnDocumentCreatedAsync(@"
              window.testErrors=[];
              addEventListener('error', e=>testErrors.push(String(e.message || e.target?.tagName || 'load')+' '+(e.lineno||0)), true);
              addEventListener('unhandledrejection',e=>testErrors.push(String(e.reason?.name || 'promise')));");
        }

        private async Task WaitFor(CoreWebView2 core, string expression) {
            for (int i=0; i<125; i++) {
                if (await core.ExecuteScriptAsync("Boolean(" + expression + ")") == "true") return;
                await Task.Delay(100);
            }
            TraceTest(await core.ExecuteScriptAsync(@"[location.pathname,document.readyState,
                document.title,document.body?.className,typeof window.chrome?.webview?.postMessage,
                document.querySelectorAll('script').length,window.testErrors?.slice(0,3)]"));
            throw new TimeoutException(expression);
        }

        private async Task Shot(CoreWebView2 core, string name) {
            using (var stream = File.Create(Path.Combine(dataRoot, name + ".png"))) {
                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
            }
        }

        private async Task CheckPet() {
            var core = pet.CoreWebView2;
            TraceTest("native WebView2 started");
            await WaitFor(core, "document.querySelector('body.desktop.windows.compact #compact-open')");
            await Task.Delay(400);
            await Shot(core, "compact");
            await core.ExecuteScriptAsync("document.getElementById('compact-open').click()");
            await WaitUntil(() => Task.FromResult(!compact), "expand");
            HideForSmoke(this);
            TraceTest("expanded");
            await WaitFor(core, "document.getElementById('mic').hidden");
            await core.ExecuteScriptAsync(@"fetch('/api/v1/auth/register', {
                method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({user_id:'smoke_user', display_name:'测试账号',
                    password:'TestOnly123', confirm_password:'TestOnly123'})
              }).then(r => document.body.dataset.registered=String(r.status));");
            await WaitFor(core, "document.body.dataset.registered==='201'");
            TraceTest("embedded Python registration passed");
            await core.ExecuteScriptAsync("document.getElementById('native-delivery').click()");
            await WaitUntil(() => Task.FromResult(workspaces.Count == 1 &&
                ((WebView2)workspaces[0].Content).CoreWebView2 != null), "open delivery");
            var view = ((WebView2)workspaces[0].Content).CoreWebView2;
            await WaitFor(view, "document.querySelector('#checks textarea')");
            await view.ExecuteScriptAsync("document.getElementById('sample').click()");
            await WaitFor(view, "document.querySelector('#preview-files').textContent==='2'");
            await WaitUntil(() => Task.FromResult(dirty.Count == 1), "save guard");
            await Shot(view, "delivery");
            await view.ExecuteScriptAsync("document.getElementById('preview').click()");
            await WaitFor(view, "document.querySelector('#modal-actions .action')");
            await view.ExecuteScriptAsync("document.querySelector('#modal-actions .action').click()");
            await WaitUntil(() => Task.FromResult(File.Exists(Path.Combine(dataRoot, "test.zip"))), "ZIP download");
            await WaitFor(view, "document.querySelector('#modal-actions .action')?.textContent==='保存私有存档'");
            await view.ExecuteScriptAsync("document.querySelector('#modal-actions .action').click()");
            await WaitFor(view, "document.querySelector('#modal-actions .action')?.textContent==='已保存，继续'");
            await WaitUntil(() => Task.FromResult(File.Exists(Path.Combine(dataRoot, "test.json")) && dirty.Count == 1), "private snapshot");
            await view.ExecuteScriptAsync("document.querySelector('#modal-actions .action').click()");
            await WaitUntil(() => Task.FromResult(dirty.Count == 0), "save confirmation");
            TraceTest("delivery export passed");
            await view.ExecuteScriptAsync("document.getElementById('nav-next').click();document.getElementById('to-companion').click()");
            await WaitUntil(() => Task.FromResult(workspaces.Count == 2 &&
                ((WebView2)workspaces[1].Content).CoreWebView2 != null), "composer window");
            var receiver = ((WebView2)workspaces[1].Content).CoreWebView2;
            await WaitFor(receiver, "document.getElementById('message')?.value.includes('青屿书店')");
            TraceTest("shared profile and draft transfer passed");
            await core.ExecuteScriptAsync("document.getElementById('collapse').click()");
            await WaitUntil(() => Task.FromResult(compact), "collapse");
            TraceTest("PASS");
            Application.Current.Shutdown(0);
        }
    }
}
