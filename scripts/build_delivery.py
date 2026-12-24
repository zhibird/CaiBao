"""Build an offline delivery notebook using only Python's standard library."""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from app.delivery_bundle import portable_notebook


def build(out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(portable_notebook(), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "build" / "彩宝交付本.html")
    options = parser.parse_args()
    build(options.out)
    print(options.out)
