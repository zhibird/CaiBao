"""Build a redistributable Windows x64 folder from a clean source allowlist.

No keys, caches, uploads or host Python installation are copied. Windows 10/11
supplies the .NET Framework compiler. Python and WebView2 SDK archives plus
the Windows wheel set are pinned by SHA-256 for reproducible offline rebuilds.
"""

from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile

REPO = Path(__file__).resolve().parents[1]
WIN = REPO / "desktop/windows"
PYTHON = (
    "python-3.13.17-embed-amd64.zip",
    "https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip",
    "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38",
)
WEBVIEW = (
    "webview2.nupkg",
    "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/"
    "microsoft.web.webview2.1.0.4402.50.nupkg",
    "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b",
)


def checksum(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def fetch(cache: Path, artifact: tuple[str, str, str]) -> Path:
    name, url, expected = artifact
    path = cache / name
    if not path.exists():
        temp = path.with_suffix(".part")
        with urllib.request.urlopen(url, timeout=90) as response, temp.open("wb") as target:
            shutil.copyfileobj(response, target)
        if checksum(temp) != expected:
            raise RuntimeError(f"Checksum mismatch for {name}")
        temp.replace(path)
    if checksum(path) != expected:
        raise RuntimeError(f"Unexpected file in build cache: {name}")
    return path


def runtime(cache: Path, stage: Path) -> None:
    root = stage / "runtime"
    with zipfile.ZipFile(fetch(cache, PYTHON)) as python:
        python.extractall(root)
    # Keep isolated mode. No machine site-packages, registry, PYTHONPATH or pip.
    (root / "python313._pth").write_text("python313.zip\n.\n../\nLib/site-packages\n", "ascii")
    packages = root / "Lib/site-packages"
    wheels = cache / "wheels"
    wheels.mkdir(exist_ok=True)
    lock = WIN / "requirements.lock"
    hashes = set(re.findall(r"sha256:([a-f0-9]{64})", lock.read_text("ascii")))

    def available() -> dict[str, Path]:
        return {checksum(path): path for path in wheels.glob("*.whl")}

    files = available()
    if not hashes.issubset(files):
        subprocess.run([
            sys.executable, "-m", "pip", "download", "--only-binary=:all:",
            "--no-deps", "--require-hashes", "--python-version", "3.13", "--platform", "win_amd64",
            "--implementation", "cp", "--abi", "cp313", "-r", str(lock), "-d", str(wheels),
        ], check=True)
        files = available()
    for digest in sorted(hashes):
        with zipfile.ZipFile(files[digest]) as wheel:
            for member in wheel.namelist():
                if ".data/headers/" in member:
                    continue
                if ".data/" in member:
                    raise ValueError(f"Unsupported wheel layout: {member}")
                wheel.extract(member, packages)
    shutil.copyfile(lock, root / "requirements.lock")


def stage_app(cache: Path, stage: Path) -> None:
    stage.mkdir(parents=True, exist_ok=False)
    cache.mkdir(parents=True, exist_ok=True)
    runtime(cache, stage)
    with zipfile.ZipFile(fetch(cache, WEBVIEW)) as sdk:
        for file in ("lib/net462/Microsoft.Web.WebView2.Core.dll", "lib/net462/Microsoft.Web.WebView2.Wpf.dll",
                     "runtimes/win-x64/native/WebView2Loader.dll", "LICENSE.txt", "NOTICE.txt"):
            name = "WebView2-" + file if file.endswith(".txt") else Path(file).name
            (stage / name).write_bytes(sdk.read(file))
    for folder in ("app", "alembic"):
        for path in sorted((REPO / folder).rglob("*")):
            if not path.is_file() or path.is_symlink() or path.suffix not in {".py", ".html", ".css", ".js", ".mjs"}:
                continue
            dest = stage / path.relative_to(REPO)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
    (stage / "scripts").mkdir()
    for path in ("alembic.ini", "scripts/run_local.py", "app/web/favicon.ico"):
        shutil.copyfile(REPO / path, stage / path)
    for path in ("README.txt", "Browser.cmd"):
        shutil.copyfile(WIN / path, stage / path)
    subprocess.run([sys.executable, str(REPO / "scripts/build_delivery.py"),
                    "--out", str(stage / "彩宝交付本.html")], check=True)


def compile_host(stage: Path, smoke: bool = False) -> Path:
    framework = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319"
    output = stage / ("Smoke.exe" if smoke else "CaiBao.exe")
    args = [
        str(framework / "csc.exe"), "/nologo", "/utf8output", "/codepage:65001", "/target:winexe",
        "/platform:x64", "/optimize+", "/out:" + str(output), "/win32manifest:" + str(WIN / "app.manifest"),
        "/win32icon:" + str(REPO / "app/web/favicon.ico"),
        "/r:System.Drawing.dll", "/r:System.Windows.Forms.dll", "/r:System.Xaml.dll",
    ]
    for name in ("PresentationCore", "PresentationFramework", "WindowsBase"):
        args.append("/r:" + str(framework / "WPF" / (name + ".dll")))
    for name in ("Core", "Wpf"):
        args.append("/r:" + str(stage / ("Microsoft.Web.WebView2." + name + ".dll")))
    if smoke:
        args.extend(["/define:SMOKE", str(WIN / "Smoke.cs")])
    args.extend(str(WIN / name) for name in ("LocalBackend.cs", "CaiBao.cs"))
    subprocess.run(args, check=True)
    return output


def test_host(stage: Path, root: Path) -> None:
    smoke = compile_host(stage, smoke=True)
    data = root / "test-data"
    env = dict(os.environ, CAIBAO_SMOKE_DIR=str(data))
    log = data / "smoke.txt"
    try:
        result = subprocess.run([str(smoke)], cwd=stage, env=env, timeout=100)
        if result.returncode or not log.exists() or not log.read_text("utf-8-sig").strip().endswith("PASS"):
            raise RuntimeError(f"Native check failed (exit {result.returncode})")
        with zipfile.ZipFile(data / "test.zip") as delivery:
            if delivery.testzip() or "01-验收单.html" not in delivery.namelist():
                raise RuntimeError("Invalid native ZIP download")
        if not (data / "test.json").is_file():
            raise RuntimeError("Missing private snapshot")
    except Exception as error:
        if os.environ.get("GITHUB_ACTIONS"):
            detail = log.read_text("utf-8-sig") if log.exists() else "No smoke log"
            diagnostic = (" ".join(detail.split())[:1050]).replace("%", "%25")
            print(f"::error title=Windows smoke::{error} / {diagnostic}", flush=True)
        raise
    finally:
        if log.is_file():
            print(log.read_text("utf-8-sig"))
        smoke.unlink(missing_ok=True)
        # Wait for the WebView2 profile to release its temporary files.
        for _ in range(50):
            try:
                if data.exists():
                    if data.resolve() != root.resolve() / "test-data":
                        raise RuntimeError("Unexpected smoke data location")
                    shutil.rmtree(data)
                break
            except PermissionError:
                time.sleep(0.2)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, default=REPO / "build/windows-cache")
    parser.add_argument("--out", type=Path, default=REPO / "build/CaiBao-Windows-x64.zip")
    parser.add_argument("--smoke", action="store_true", help="Run an isolated native WebView2 check before packaging")
    args = parser.parse_args()
    target = args.out.resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix="caibao-build-") as tmp:
        root = Path(tmp)
        stage = root / "CaiBao"
        stage_app(args.cache.resolve(), stage)
        compile_host(stage)
        if args.smoke:
            test_host(stage, root)
        with zipfile.ZipFile(root / "app.zip", "w", compression=zipfile.ZIP_DEFLATED) as package:
            for file in sorted(stage.rglob("*")):
                if file.is_file() and "__pycache__" not in file.parts:
                    if file.suffix in {".db", ".log", ".pyc"} or file.name in {".env", "auth-secret", "config.toml"}:
                        raise ValueError(f"Unexpected runtime data in package: {file}")
                    package.write(file, file.relative_to(root))
        shutil.copyfile(root / "app.zip", target)
        print(f"{target.name}  SHA-256  {checksum(target)}")


if __name__ == "__main__":
    main()
