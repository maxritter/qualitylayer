"""Keep the original terminal font's glyphs used by this illustrative model."""
from pathlib import Path
import re
from fontTools import subset

model = Path(__file__).resolve().parent
original = model.parents[2] / "src/ui/fonts/JetBrainsMonoNerdFontMono-Regular.woff2"
characters = set(range(0x20, 0x100))
for path in model.rglob("*"):
    if path.suffix not in {".jsx", ".js", ".html", ".css", ".tsx"}:
        continue
    text = path.read_text()
    characters.update(map(ord, text))
    for match in re.finditer(r"\\u(?:\{([0-9a-fA-F]{1,6})\}|([0-9a-fA-F]{4}))", text):
        value = int(match[1] or match[2], 16)
        if value <= 0x10FFFF and not 0xD800 <= value <= 0xDFFF:
            characters.add(value)

options = subset.Options()
options.flavor = "woff2"
options.layout_features = ["*"]
font = subset.load_font(str(original), options)
builder = subset.Subsetter(options=options)
builder.populate(unicodes=characters)
builder.subset(font)
subset.save_font(font, str(model / "fonts/terminal-preview.woff2"), options)
