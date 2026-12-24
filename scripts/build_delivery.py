"""Build the offline delivery notebook with only Python's standard library.

The application uses relative, static named imports and browser-native modules.
Embed each dependency as a data URL so file:// works without a development server.
"""

from __future__ import annotations

import argparse
import base64
import re
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "app/web"
MODULES = WEB / "delivery"
IMPORT = re.compile(r"(^import\s+\{[^{}]*\}\s+from\s+)'[.]/([a-z0-9-]+\.mjs)';", re.M)
POLICY = (
    "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; "
    "connect-src 'none'; form-action 'none'; base-uri 'none'"
)


def build(out: Path) -> None:
    @lru_cache(maxsize=None)
    def embedded(name: str) -> str:
        source = (MODULES / name).read_text(encoding="utf-8")

        def inline(match: re.Match) -> str:
            url = embedded(match[2])
            return f"{match[1]}'{url}';"

        source = IMPORT.sub(inline, source)
        if re.search(r"""from\s+['"](?!data:)|\bimport\s*\(""", source):
            raise ValueError(f"Unbundled import in {name}")
        return "data:text/javascript;base64," + base64.b64encode(source.encode()).decode("ascii")

    page = (WEB / "delivery.html").read_text(encoding="utf-8")
    style = (MODULES / "style.css").read_text(encoding="utf-8")
    if "</style" in style.lower():
        raise ValueError("Unexpected closing tag in CSS")
    page, links = re.subn(
        r'<link rel="stylesheet" href="/web/delivery/style.css[^"]*">',
        lambda _: f'<meta http-equiv="Content-Security-Policy" content="{POLICY}">\n<style>{style}</style>', page,
    )
    page, scripts = re.subn(
        r'<script type="module" src="/web/delivery/main.mjs[^"]*"></script>',
        lambda _: f'<script type="module" src="{embedded("main.mjs")}"></script>', page,
    )
    if links != 1 or scripts != 1:
        raise ValueError("Delivery entry point changed, check the bundle")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "build" / "彩宝交付本.html")
    options = parser.parse_args()
    build(options.out)
    print(options.out)
