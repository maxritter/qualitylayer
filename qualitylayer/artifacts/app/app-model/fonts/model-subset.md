# Illustrative model terminal font

`terminal-preview.woff2` is a glyph subset of the unchanged production font at
`qualitylayer/src/ui/fonts/JetBrainsMonoNerdFontMono-Regular.woff2`.
Its original licence and provenance remain in the production font's provenance file.
The standalone model's regular terminal font remains byte-identical to production.

The subset keeps Latin text and all literal or escaped characters used by this
model. It preserves the original glyph outlines and advance widths; the production
terminal font is not subset. Regenerate after adding model characters:

```
uv run --isolated --with 'fonttools[woff]' python qualitylayer/artifacts/app/app-model/subset-model-font.py
```
