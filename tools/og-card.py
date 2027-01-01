"""Renders the home page's link preview picture, 1200 x 630, from og-card.html in headless Chromium.

    uv run --no-project --with playwright==1.65.2 python -I tools/og-card.py <picture.png> <browser>

<picture.png> is where the picture is written and <browser> is the path of a Chromium executable. The page is
photographed once each face the card uses has loaded, and the render stops if one did not.
"""

import argparse
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

SOURCE = Path(__file__).resolve().parent / "og-card.html"

FACES = [
    '500 104px "Meraqi Bodoni Moda"',
    'italic 500 104px "Meraqi Bodoni Moda"',
    'italic 500 30px "Meraqi Hanken Grotesk"',
    '400 24px "Meraqi Hanken Grotesk"',
    '500 21px "Meraqi Hanken Grotesk"',
]

# A face counts as loaded only when load() returns one: check() also answers true for a face no stylesheet declared.
LOAD = """async (faces) => {
  const found = await Promise.all(
    faces.map((f) => document.fonts.load(f).then((got) => got.length > 0, () => false)),
  );
  await document.fonts.ready;
  return found;
}"""


def main() -> None:
    parser = argparse.ArgumentParser(description="Render the link preview picture.")
    parser.add_argument("out", type=Path, help="the PNG to write")
    parser.add_argument("browser", help="the path of a Chromium executable")
    args = parser.parse_args()

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=args.browser)
        page = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
        page.goto(SOURCE.as_uri(), wait_until="load")
        loaded = page.evaluate(LOAD, FACES)
        if not all(loaded):
            browser.close()
            sys.exit(f"fonts did not load: {dict(zip(FACES, loaded))}")
        page.screenshot(path=str(args.out), clip={"x": 0, "y": 0, "width": 1200, "height": 630})
        browser.close()
    print(f"wrote {args.out} ({args.out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
