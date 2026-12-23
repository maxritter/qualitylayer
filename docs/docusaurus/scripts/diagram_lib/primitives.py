"""Shared theme tokens and SVG shape primitives for documentation diagrams."""
from xml.sax.saxutils import escape

Theme = dict[str, str]
Point = tuple[float, float]
Rect = tuple[float, float, float, float]

SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif"
MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"

# The three steps in order, then the pull request; you approve the Plan and, in Verify, the finished change.
STEPS_PR = [('Plan', 'amber'), ('Implement', 'blue'), ('Verify', 'violet'), ('Pull request', 'blue')]
GATES = {'Plan', 'Verify'}


def T(c: Theme, pos: Point, s: str, **opts) -> str:
    """A text element; `fill` is a theme key or a literal colour."""
    x, y = pos
    size = opts.get('size', 14)
    fill = opts.get('fill', 'text')
    weight = opts.get('weight', 400)
    anchor = opts.get('anchor', 'start')
    mono = opts.get('mono', False)
    if fill == 'blue':
        fill = 'blueink'
    return (f'<text x="{x}" y="{y}" font-family="{MONO if mono else SANS}" font-size="{size}" font-weight="{weight}" '
            f'fill="{c.get(fill, fill)}" text-anchor="{anchor}">{escape(s)}</text>')


def svg(size: Point, body: str, title: str) -> str:
    """The canvas, with 2px to spare on every side so edge strokes are not clipped."""
    w, h = size[0] + 4, size[1] + 4
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="-2 -2 {w} {h}" role="img" '
            f'aria-label="{escape(title)}"><title>{escape(title)}</title>{body}</svg>\n')


def node(c: Theme, rect: Rect, title: str, sub, **opts) -> str:
    x, y, w, h = rect
    col = opts['col']
    fill = opts.get('fill')
    dash = opts.get('dash', False)
    d = ' stroke-dasharray="5 4"' if dash else ''
    sw = 1 if col == 'cardline' else 2
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{c[fill] if fill else c["card"]}" stroke="{c[col]}" stroke-width="{sw}"{d}/>']
    out.append(T(c, (x + 16, y + 28), title, size=15, fill='text', weight=650))
    for i, s in enumerate(sub if isinstance(sub, list) else [sub]):
        out.append(T(c, (x + 16, y + 48 + i * 18), s, size=13, fill='muted'))
    return ''.join(out)


def curve(c: Theme, start: Point, end: Point, **opts) -> str:
    x1, y1 = start
    x2, y2 = end
    col = opts.get('col', 'line')
    dash = opts.get('dash', False)
    w = opts.get('w', 2)
    mx = (x1 + x2) / 2
    d = ' stroke-dasharray="4 5"' if dash else ''
    return f'<path d="M{x1} {y1} C{mx} {y1} {mx} {y2} {x2} {y2}" fill="none" stroke="{c[col]}" stroke-width="{w}"{d}/>'


def card(c: Theme, rect: Rect, **opts) -> str:
    x, y, w, h = rect
    stroke = opts.get('stroke', 'cardline')
    fill = opts.get('fill', 'card')
    dash = opts.get('dash', False)
    sw = opts.get('sw', 1)
    d = ' stroke-dasharray="5 4"' if dash else ''
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{c[fill]}" stroke="{c[stroke]}" stroke-width="{sw}"{d}/>'


def arrow(c: Theme, start: Point, end: Point, **opts) -> str:
    x1, y1 = start
    x2, y2 = end
    col = opts.get('col', 'muted')
    dash = opts.get('dash', False)
    d = ' stroke-dasharray="4 4"' if dash else ''
    if y1 == y2:
        s = 1 if x2 > x1 else -1
        head = f'<path d="M{x2 - 7 * s} {y2 - 5} l{7 * s} 5 l{-7 * s} 5" fill="none" stroke="{c[col]}" stroke-width="1.8"/>'
    else:
        s = 1 if y2 > y1 else -1
        head = f'<path d="M{x2 - 5} {y2 - 7 * s} l5 {7 * s} l5 {-7 * s}" fill="none" stroke="{c[col]}" stroke-width="1.8"/>'
    return f'<path d="M{x1} {y1} L{x2} {y2}" stroke="{c[col]}" stroke-width="1.8"{d}/>' + head


def diamond(c: Theme, pos: Point, r: float, **opts) -> str:
    x, y = pos
    fill = opts.get('fill', 'amberf')
    stroke = opts.get('stroke', 'amber')
    return (f'<rect x="{x - r}" y="{y - r}" width="{2 * r}" height="{2 * r}" rx="3" transform="rotate(45 {x} {y})" '
            f'fill="{c[fill]}" stroke="{c[stroke]}" stroke-width="2"/>')


def lock(c: Theme, pos: Point, col: str = 'text') -> str:
    x, y = pos
    return (f'<rect x="{x}" y="{y + 4}" width="10" height="8" rx="1.5" fill="none" stroke="{c[col]}" stroke-width="1.5"/>'
            f'<path d="M{x + 2} {y + 4} v-2.5 a3 3 0 0 1 6 0 v2.5" fill="none" stroke="{c[col]}" stroke-width="1.5"/>')
