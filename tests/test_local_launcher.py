"""Local launcher defaults are independent of the shell and platform."""

import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

from scripts.run_local import configure_local

KEYS = ("DATABASE_URL", "DB_LEGACY_INIT_ENABLED", "AUTH_JWT_SECRET", "UPLOAD_ROOT_DIR", "DEV_ADMIN_ENABLED")


@pytest.fixture
def clean_defaults(monkeypatch):
    for key in KEYS:
        monkeypatch.delenv(key, raising=False)


def test_defaults_survive_restarts_and_respect_user_configuration(tmp_path, clean_defaults, monkeypatch):
    root = tmp_path / "我的数据"
    env = tmp_path / ".env"
    configure_local(root, env)
    secret = os.environ["AUTH_JWT_SECRET"]
    assert len(secret) >= 32
    assert os.environ["DATABASE_URL"] == "sqlite:///" + (root / "caibao.db").as_posix()
    assert os.environ["DEV_ADMIN_ENABLED"] == "false"
    assert Path(os.environ["UPLOAD_ROOT_DIR"]) == root / "uploads"
    for key in KEYS:
        monkeypatch.delenv(key, raising=False)
    configure_local(root, env)
    assert os.environ["AUTH_JWT_SECRET"] == secret
    for key in KEYS:
        monkeypatch.delenv(key, raising=False)
    env.write_text("DATABASE_URL=sqlite:///existing.db\nAUTH_JWT_SECRET=from_env_file\n", encoding="utf-8")
    monkeypatch.setenv("UPLOAD_ROOT_DIR", "my-existing-files")
    configure_local(tmp_path / "custom", env)
    assert "DATABASE_URL" not in os.environ
    assert "AUTH_JWT_SECRET" not in os.environ
    assert os.environ["UPLOAD_ROOT_DIR"] == "my-existing-files"
    assert not (tmp_path / "custom" / "auth-secret").exists()


@pytest.mark.parametrize("desktop", [False, True])
def test_real_loopback_launch_from_another_directory(tmp_path, clean_defaults, desktop):
    script = Path(__file__).resolve().parents[1] / "scripts" / "run_local.py"
    root = tmp_path / "test data"
    log = tmp_path / "server.log"
    env = {**os.environ, "CAIBAO_LOCAL_ROOT": str(root), "PYTHONUTF8": "1",
           "CONFIG_TOML_PATH": str(tmp_path / "none.toml"), "PROACTIVE_SCHEDULER_ENABLED": "false",
           "DATABASE_URL": "sqlite:///" + (root / "caibao.db").as_posix(),
           "DB_LEGACY_INIT_ENABLED": "true", "DEV_ADMIN_ENABLED": "false",
           "AUTH_JWT_SECRET": "test-only-not-printed-" + "x" * 32}
    with log.open("wb") as output, socket.socket() as occupied:
        occupied.bind(("127.0.0.1", 0))
        occupied.listen(1)
        taken = occupied.getsockname()[1]
        args = ["--desktop-host", "--port", str(taken)] if desktop else ["--port", "0"]
        marker = "CAIBAO_READY " if desktop else "彩宝已就绪"
        proc = subprocess.Popen([sys.executable, str(script), *args], cwd=tmp_path, env=env,
                                stdin=subprocess.PIPE, stdout=output, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                logs = log.read_text(encoding="utf-8", errors="replace")
                if marker in logs or proc.poll() is not None:
                    break
                time.sleep(0.1)
            assert marker in logs, logs[-1200:]
            value = logs.split(marker)[-1].split()[0]
            if desktop:
                assert 0 < int(value) <= 65535 and int(value) != taken
            url = f"http://127.0.0.1:{value}/companion" if desktop else value
            assert url.startswith("http://127.0.0.1:") and url.endswith("/companion")
            with httpx.Client(trust_env=False) as client:
                assert 'id="pet"' in client.get(url).text
                assert client.get(url.replace("/companion", "/api/v1/health")).json()["status"] == "ok"
            assert env["AUTH_JWT_SECRET"] not in logs
            assert (root / "caibao.db").is_file()
            if desktop:
                proc.stdin.close()
                assert proc.wait(timeout=15) == 0
                assert occupied.getsockname()[1] == taken
        finally:
            proc.stdin.close()
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=15)
