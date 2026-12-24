"""Loopback launcher shared by Windows, Linux and the macOS companion."""

from __future__ import annotations

import argparse
import os
import secrets
import socket
import sys
import threading
import webbrowser
from pathlib import Path

import uvicorn
from dotenv import dotenv_values

REPO = Path(__file__).resolve().parents[1]


def _local_secret(root: Path) -> str:
    # Serialize first startup so another process never observes a half-written key.
    from app.core.file_lock import open_locked

    path = root / "auth-secret"
    with open_locked(root / ".auth.lock"):
        if not path.exists():
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w", encoding="ascii") as output:
                output.write(secrets.token_urlsafe(48))
        secret = path.read_text(encoding="ascii").strip()
        if len(secret) < 32:
            raise RuntimeError(f"本地登录密钥文件不完整，请检查 {path}")
        return secret


def configure_local(root: Path, env_file: Path, *, desktop: bool = False) -> None:
    """Explicit process or .env values win. Keep managed defaults private."""
    root = root.resolve()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    defined = {name.upper() for name in (*dotenv_values(env_file), *os.environ)}
    defaults = {
        "DATABASE_URL": "sqlite:///" + (root / "caibao.db").as_posix(),
        "DB_LEGACY_INIT_ENABLED": "true",
        "UPLOAD_ROOT_DIR": str(root / "uploads"),
        "DEV_ADMIN_ENABLED": "false",
    }
    if desktop:
        defaults.update({
            "MEMORY_ROOT_DIR": str(root / "memory"),
            "FILE_TOOLS_ROOT_DIR": str(root / "agent_files"),
            "SHELL_ALLOWED_CWD": str(root / "agent_shell"),
            "CLI_AGENT_WORKSPACE_ROOT": str(root / "cli_workspaces"),
            "DRIFT_ROOT_DIR": str(root / "drift"),
        })
    if "AUTH_JWT_SECRET" not in defined:
        defaults["AUTH_JWT_SECRET"] = _local_secret(root)
    for key, value in defaults.items():
        if key not in defined:
            os.environ[key] = value


class LocalServer(uvicorn.Server):
    def __init__(self, config: uvicorn.Config, *, page: str, launch: bool, desktop: bool):
        super().__init__(config)
        self.page = page
        self.launch = launch
        self.desktop = desktop

    async def startup(self, sockets=None) -> None:
        await super().startup(sockets=sockets)
        if not self.started:
            return
        port = self.servers[0].sockets[0].getsockname()[1]
        if self.desktop:
            # A private readiness pipe, never a probe of another process's server.
            print(f"CAIBAO_READY {port}", flush=True)
            return
        url = f"http://127.0.0.1:{port}/{self.page}"
        print(f"彩宝已就绪  {url}  （Ctrl+C 停止）", flush=True)
        if self.launch:
            webbrowser.open(url)

    def stop_with_owner(self) -> None:
        # The native host owns this pipe. EOF also covers an unclean host exit.
        try:
            os.read(sys.stdin.fileno(), 1)
        finally:
            self.should_exit = True


def serve_desktop(server: LocalServer) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        if os.name == "nt":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            listener.bind(("127.0.0.1", server.config.port))
        except OSError:
            listener.bind(("127.0.0.1", 0))
        threading.Thread(target=server.stop_with_owner, daemon=True).start()
        server.run(sockets=[listener])


def main() -> None:
    parser = argparse.ArgumentParser(description="在本机启动彩宝")
    parser.add_argument("--port", type=int, default=8000, help="本机端口，0 表示自动选择")
    parser.add_argument("--open", action="store_true", help="就绪后打开浏览器")
    parser.add_argument("--desktop-host", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--page", choices=("companion", "delivery", "workbench"), default="companion")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("端口应在 0～65535 之间")
    os.chdir(REPO)
    sys.path.insert(0, str(REPO))
    if os.name == "posix":
        os.umask(0o077)
    configure_local(Path(os.environ.get("CAIBAO_LOCAL_ROOT", REPO / "data/local")),
                    REPO / ".env", desktop=args.desktop_host or bool(os.environ.get("CAIBAO_LOCAL_ROOT")))
    config = uvicorn.Config("app.main:app", host="127.0.0.1", port=args.port, log_level="info",
                            access_log=not args.desktop_host)
    page = "" if args.page == "workbench" else args.page
    server = LocalServer(config, page=page, launch=args.open, desktop=args.desktop_host)
    if args.desktop_host:
        serve_desktop(server)
    else:
        server.run()


if __name__ == "__main__":
    main()
