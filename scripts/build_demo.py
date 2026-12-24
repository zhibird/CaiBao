"""Package a complete offline rehearsal using only synthetic data."""

import argparse
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from app.delivery_bundle import portable_notebook


def build(target: Path) -> None:
    target = target.resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        work = Path(tmp)
        folder = work / "彩宝交付体验"
        folder.mkdir()
        (folder / "彩宝交付本.html").write_text(portable_notebook(), encoding="utf-8", newline="\n")
        shutil.copyfile(ROOT / "scripts/demo/index.html", folder / "00-从这里开始.html")
        subprocess.run(["node", str(ROOT / "scripts/demo/fixtures.mjs"), str(folder)], check=True)
        with zipfile.ZipFile(folder / "客户包.zip") as delivery:
            if delivery.testzip() or "01-验收单.html" not in delivery.namelist():
                raise ValueError("Invalid customer archive")
            for name in delivery.namelist():
                dest = (folder / "客户所见" / name).resolve()
                if not dest.is_relative_to(folder / "客户所见"):
                    raise ValueError(f"Invalid demo path: {name}")
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(delivery.read(name))
        with zipfile.ZipFile(work / "demo.zip", "w", zipfile.ZIP_DEFLATED) as demo:
            for file in sorted(folder.rglob("*")):
                if file.is_file():
                    demo.write(file, file.relative_to(work))
        shutil.copyfile(work / "demo.zip",target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "build/彩宝交付体验.zip")
    args = parser.parse_args()
    build(args.out)
    print(args.out)
