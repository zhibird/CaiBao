using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

namespace CaiBao {
    // Own one child and its stdin pipe. Never trust a service already occupying
    // the preferred port, and never stop processes launched by the user.
    internal sealed class LocalBackend : IDisposable {
        private Process child;
        private bool closing;
        private readonly TaskCompletionSource<Uri> ready = new TaskCompletionSource<Uri>();
        internal event Action UnexpectedExit;

        internal async Task<Uri> StartAsync(string dataDir) {
            string folder = AppDomain.CurrentDomain.BaseDirectory;
            Directory.CreateDirectory(dataDir);
            var info = new ProcessStartInfo {
                FileName = Path.Combine(folder, @"runtime\python.exe"),
                Arguments = @"-X utf8 -B scripts\run_local.py --desktop-host --port 17863",
                WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            info.EnvironmentVariables["CAIBAO_LOCAL_ROOT"] = dataDir;
#if SMOKE
            info.EnvironmentVariables["APP_ENV"] = "test";
            info.EnvironmentVariables["DATABASE_URL"] = "sqlite:///" + Path.Combine(dataDir, "caibao.db").Replace('\\', '/');
            info.EnvironmentVariables["CONFIG_TOML_PATH"] = Path.Combine(dataDir, "absent.toml");
            info.EnvironmentVariables["LLM_PROVIDER"] = "mock";
            info.EnvironmentVariables["EMBEDDING_PROVIDER"] = "mock";
            info.EnvironmentVariables["CLI_AGENT_ENABLED"] = "false";
            info.EnvironmentVariables["PROACTIVE_SCHEDULER_ENABLED"] = "false";
            info.EnvironmentVariables["MCP_ENABLED"] = "false";
#endif
            child = new Process { StartInfo = info, EnableRaisingEvents = true };
            child.OutputDataReceived += (s, e) => {
                const string prefix = "CAIBAO_READY ";
                int port;
                if (e.Data != null && e.Data.StartsWith(prefix, StringComparison.Ordinal)
                    && Int32.TryParse(e.Data.Substring(prefix.Length), out port) && port > 0 && port <= 65535) {
                    ready.TrySetResult(new Uri("http://127.0.0.1:" + port + "/"));
                }
            };
            // Drain without recording raw exceptions, API keys or model data.
            child.ErrorDataReceived += (s, e) => { };
            child.Exited += (s, e) => {
                if (closing) return;
                if (!ready.TrySetException(new InvalidOperationException("彩宝服务启动失败。请检查配置或运行 Browser.cmd 查看详情。"))) {
                    var handler = UnexpectedExit;
                    if (handler != null) handler();
                }
            };
            child.Start();
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            if (await Task.WhenAny(ready.Task, Task.Delay(45000)) != ready.Task)
                throw new TimeoutException("本机服务启动超时，请检查解压目录。");
            return await ready.Task;
        }

        public void Dispose() {
            if (closing) return;
            closing = true;
            if (child == null) return;
            try {
                if (!child.HasExited) {
                    try { child.StandardInput.Close(); } catch (IOException) { }
                    if (!child.WaitForExit(6500)) {
                        child.Kill();
                        child.WaitForExit(3000);
                    }
                }
            } catch (InvalidOperationException) { }
            finally { child.Dispose(); }
        }
    }
}
