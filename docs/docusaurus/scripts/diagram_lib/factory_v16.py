"""The factory diagrams: the cycle, a Blueprint, how it runs and what it is made of.

One source for the light and the dark SVG, in Geist with the product's blue, violet and amber.
"""
from html import escape
from typing import NamedTuple

FONT = "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif"

THEMES = ("light", "dark")

# Theme tokens tuned for crisp WCAG AA contrast in both modes, each as (light, dark).
COLORS = {
    "bg": ("#ffffff", "#0d1117"),
    "surface": ("#f7f9fc", "#10161d"),
    "card": ("#ffffff", "#141b24"),
    "card_alt": ("#f2f5fa", "#1a232e"),
    "line": ("#d4dce6", "#2d3846"),
    "line_strong": ("#b6c2d2", "#425164"),
    "dot": ("#dbe3ee", "#1f2a37"),
    "grid": ("#edf1f6", "#161e28"),
    "text": ("#171c22", "#e8edf3"),
    "muted": ("#55606e", "#9aa6b4"),
    "dim": ("#6e7885", "#7d8a9a"),
    "blue": ("#2076c5", "#5ba4e8"),
    "blue_dark": ("#155a9c", "#2076c5"),
    "blue_soft": ("#eaf3fc", "#122438"),
    "blue_mid": ("#cfe3f8", "#1b3a5c"),
    "amber": ("#9a5b00", "#f2be63"),
    "amber_stroke": ("#d9921e", "#c48a28"),
    "amber_soft": ("#fff6e5", "#282012"),
    "amber_dot": ("#f0a526", "#f5b841"),
    "violet": ("#6f4fc2", "#b69df0"),
    "violet_soft": ("#f2eefc", "#1f1933"),
    "green": ("#1a7f37", "#4ac26b"),
    "green_soft": ("#eaf8ee", "#12261a"),
    "run_blue": ("#2076c5", "#4c9be8"),
    "run_pink": ("#d63384", "#e56ca3"),
    "run_amber": ("#e8a328", "#f0b443"),
    "run_green": ("#1f9d55", "#3fb963"),
    "run_gray": ("#d0d7de", "#2e3947"),
    "on_blue": ("#ffffff", "#0b0f14"),
}

# The six layers of the stack diagram, each as (light, dark): background, border, text, muted text,
# accent, card background and card border.
STACK_COLORS = [
    (
        ("#f5f8fc", "#d4dfed", "#171c22", "#55606e", "#1a649f", "#ffffff", "#d9e3f0"),
        ("#111923", "#2b3b4f", "#e8edf3", "#9fb0c3", "#6bb1f0", "#172230", "#2f4056"),
    ),
    (
        ("#eaf2fb", "#c2d7ef", "#171c22", "#4d5c6f", "#1a649f", "#ffffff", "#d0dfef"),
        ("#142130", "#2f4763", "#e8edf3", "#a7b9cd", "#76b8f2", "#1a2a3d", "#344e6b"),
    ),
    (
        ("#d8e8fa", "#a8cae9", "#142030", "#3d516b", "#155a9c", "#f8fbff", "#bdd4eb"),
        ("#172d44", "#32587f", "#ecf2f8", "#b9cde0", "#8ec4f5", "#1f3854", "#3c658f"),
    ),
    (
        ("#bcd6f2", "#8db8e4", "#142030", "#34475f", "#155a9c", "#f3f8fe", "#a3c7ea"),
        ("#1b4670", "#2e6499", "#f2f7fc", "#cfe2f5", "#b7daf9", "rgba(255,255,255,0.09)", "rgba(255,255,255,0.22)"),
    ),
    (
        ("#1f6ab0", "#185a98", "#ffffff", "#f3f8fe", "#ffffff", "rgba(255,255,255,0.07)", "rgba(255,255,255,0.28)"),
        ("#1b5288", "#2f6ea9", "#ffffff", "#dcebfa", "#d6eafe", "rgba(255,255,255,0.09)", "rgba(255,255,255,0.24)"),
    ),
    (
        ("#134b82", "#0e3d6c", "#ffffff", "#e6f0fb", "#ffffff", "rgba(255,255,255,0.09)", "rgba(255,255,255,0.28)"),
        ("#1f62a3", "#3b82c4", "#ffffff", "#eef6fe", "#ffffff", "rgba(255,255,255,0.07)", "rgba(255,255,255,0.26)"),
    ),
]

PALETTE = {
    theme: {
        **{token: pair[mode] for token, pair in COLORS.items()},
        "stack": [pair[mode] for pair in STACK_COLORS],
    }
    for mode, theme in enumerate(THEMES)
}


class TextStyle(NamedTuple):
    """How a line of text is set."""
    size: float
    weight: int = 400
    anchor: str = "start"


def _t(x, y, text, fill, style):
    return (
        f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{style.size}" '
        f'font-weight="{style.weight}" fill="{fill}" text-anchor="{style.anchor}">{escape(text)}</text>'
    )


def _rect(box, fill, stroke, rx, sw):
    x, y, w, h = box
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>'


def _markers(p, uid):
    def marker(name, fill):
        return (
            f'<marker id="{name}-{uid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">'
            f'<path d="M1,1 L9,5 L1,9 z" fill="{fill}"/></marker>'
        )

    return f'<defs>{marker("arr", p["line_strong"])}{marker("arr-amber", p["amber_stroke"])}{marker("arr-blue", p["blue"])}</defs>'


def _wrap(size, p, title, body, uid):
    w, h = size
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img" '
        f'aria-label="{escape(title)}" style="background:{p["bg"]}">'
        f'<title>{escape(title)}</title>{_markers(p, uid)}'
        f'<rect width="{w}" height="{h}" fill="{p["bg"]}"/>{body}</svg>\n'
    )


def _person(ix, iy, col):
    return (
        f'<circle cx="{ix}" cy="{iy - 3}" r="3.6" fill="none" stroke="{col}" stroke-width="1.6"/>'
        f'<path d="M {ix - 6} {iy + 7} Q {ix} {iy + 1} {ix + 6} {iy + 7}" fill="none" stroke="{col}" stroke-width="1.6" stroke-linecap="round"/>'
    )


def factory_stack(theme="light"):
    """What a factory is made of, in six layers: the files at the bottom, where work starts at the top."""
    p = PALETTE[theme]
    w, h = 1200, 600
    layers = [
        ("Factories as code", [
            ("factory.yaml", "Stages and approvals"),
            ("Blocks", "For the Plan page"),
            ("Checks", "Commands"),
            ("Reviews", "Briefs for agents"),
            ("Automations", "Schedules"),
        ]),
        ("Memory and artifacts", [
            ("Project lessons", "Shared in Git if you like"),
            ("Your lessons", "Private to you"),
            ("Artifacts", "Mockups and diagrams"),
        ]),
        ("Your own agents", [
            ("Claude Code, Codex and more", "With your own login"),
            ("A model for each role", "Plan, build, review"),
        ]),
        ("Building blocks", [
            ("Checks", "No model tokens"),
            ("Agent reviews", "Security, design and more"),
            ("Visual proof", "Before and After"),
        ]),
        ("Stages and approvals", [
            ("Blueprint", "Every stage in one picture"),
            ("You decide", "Read one page at each stop"),
        ]),
        ("Where work starts", [
            ("App and command line", "macOS, Windows, Linux"),
            ("Links and schedules", "GitHub, GitLab, Jira, cron"),
        ]),
    ]
    out = []
    # The top row is the narrowest, the files at the bottom the widest.
    widths = [1160, 1104, 1048, 992, 936, 880]
    row_h, gap, start_y, pad = 80, 12, 30, 16
    for idx in range(5, -1, -1):
        bw = widths[idx]
        bx = (w - bw) / 2
        by = start_y + (5 - idx) * (row_h + gap)
        bg, brd, fg, subfg, _, cbg, cbrd = p["stack"][idx]
        label, cards = layers[idx]
        out.append(_rect((bx, by, bw, row_h), bg, brd, rx=14, sw=1.25))
        out.append(_t(bx + 24, by + 46, label, fg, TextStyle(17, 650)))
        # Sub-cards on the right, sized to their labels so every label keeps its padding.
        right_start = bx + 226
        avail = bx + bw - 14 - right_start
        n, cg = len(cards), 10
        title_size, sub_size = 14, 12.5
        need = [
            max(len(ct) * title_size * 0.56 + (16 if ct == "You decide" else 0), len(cs) * sub_size * 0.5) + 2 * pad
            for ct, cs in cards
        ]
        slack = (avail - cg * (n - 1) - sum(need)) / n
        assert slack >= 0, f"{label} needs {-slack * n:.0f}px more"
        cx = right_start
        for ci, (ct, cs) in enumerate(cards):
            cw = need[ci] + slack
            cy, ch = by + 11, row_h - 22
            out.append(_rect((cx, cy, cw, ch), cbg, cbrd, rx=9, sw=1.0))
            tx = cx + pad
            if ct == "You decide":
                out.append(f'<circle cx="{tx + 5}" cy="{cy + 20}" r="4.6" fill="{p["amber_dot"]}"/>')
                tx += 16
            out.append(_t(tx, cy + 25, ct, fg, TextStyle(title_size, 650)))
            out.append(_t(cx + pad, cy + 44, cs, subfg, TextStyle(sub_size)))
            cx += cw + cg
    return _wrap((w, h), p, "What a factory is made of, in six layers", "".join(out), f"stack-{theme}")


def factory_blueprint(theme="light"):
    """A factory's Blueprint: its stages top to bottom, your two approvals and the way back for a fix."""
    p = PALETTE[theme]
    w = 760
    x0, cw = 172, 352
    cx = x0 + cw / 2
    uid = f"bp-{theme}"
    out = []
    # (role colour, soft fill, name, what happens there, your approval)
    stages = [
        (p["blue"], p["blue_soft"], "Start", "A task, an issue or a schedule", None),
        (p["blue"], p["blue_soft"], "Plan", "Questions, then one page to read", "You approve the Plan"),
        (p["blue"], p["blue_soft"], "Implement", "Built and tested by your agent", None),
        (p["violet"], p["violet_soft"], "Checks and reviews", "Your checks, then agent reviews", None),
        (p["amber_dot"], p["amber_soft"], "Verify", "One page: what was built and proven", "You approve the change"),
    ]
    gap, y = 40, 28
    spans = []
    for color, soft, name, line, gate in stages:
        ch = 76 + (44 if gate else 0)
        out.append(_rect((x0, y, cw, ch), p["card"], p["line_strong"], rx=14, sw=1.3))
        out.append(_rect((x0 + 18, y + 18, 24, 24), soft, color, rx=7, sw=1.2))
        out.append(f'<circle cx="{x0 + 30}" cy="{y + 30}" r="4" fill="{color}"/>')
        out.append(_t(x0 + 56, y + 35, name, p["text"], TextStyle(18, 650)))
        out.append(_t(x0 + 56, y + 58, line, p["muted"], TextStyle(14.5)))
        if gate:
            gw = len(gate) * 7.4 + 46
            out.append(_rect((x0 + 56, y + 74, gw, 30), p["amber_soft"], p["amber_stroke"], rx=15, sw=1.2))
            out.append(_person(x0 + 74, y + 88, p["amber"]))
            out.append(_t(x0 + 88, y + 94, gate, p["amber"], TextStyle(14, 600)))
        spans.append((y, y + ch))
        y += ch + gap
    h = y - gap + 28

    for (_, above), (below, _) in zip(spans, spans[1:]):
        out.append(f'<line x1="{cx}" y1="{above}" x2="{cx}" y2="{below - 2}" stroke="{p["line_strong"]}" stroke-width="1.6" marker-end="url(#arr-{uid})"/>')

    def way_back(y_from, y_to, label):
        left = x0 - 56
        out.append(
            f'<path d="M {x0} {y_from} L {left + 12} {y_from} Q {left} {y_from} {left} {y_from - 12} L {left} {y_to + 12} '
            f'Q {left} {y_to} {left + 12} {y_to} L {x0 - 4} {y_to}" fill="none" stroke="{p["amber_stroke"]}" '
            f'stroke-width="1.6" stroke-dasharray="5 4" marker-end="url(#arr-amber-{uid})"/>'
        )
        lw = len(label) * 7.4 + 28
        mid = (y_from + y_to) / 2
        out.append(_rect((left - lw / 2, mid - 15, lw, 30), p["amber_soft"], p["amber_stroke"], rx=15, sw=1.2))
        out.append(_t(left, mid + 5, label, p["amber"], TextStyle(14, 600, "middle")))

    plan, implement, checks, verify = spans[1:]
    way_back(plan[1] - 22, plan[0] + 30, "changes")
    way_back(checks[0] + 44, implement[0] + 32, "fix")

    # The pull request: your own action after Verify.
    vy, px = verify[0] + 38, x0 + cw + 44
    out.append(f'<line x1="{x0 + cw}" y1="{vy}" x2="{px - 4}" y2="{vy}" stroke="{p["blue"]}" stroke-width="1.6" marker-end="url(#arr-blue-{uid})"/>')
    out.append(_rect((px, vy - 30, 168, 60), p["blue_soft"], p["blue"], rx=12, sw=1.3))
    out.append(_t(px + 84, vy - 5, "Pull request", p["blue_dark"] if theme == "light" else p["blue"], TextStyle(16, 650, "middle")))
    out.append(_t(px + 84, vy + 16, "You open and merge it", p["muted"], TextStyle(13, anchor="middle")))
    return _wrap((w, h), p, "A factory's Blueprint, from start to pull request", "".join(out), uid)


def factory_cycle(theme="light"):
    """Work going round the factory, with the three places where you decide in amber."""
    p = PALETTE[theme]
    w, h = 1120, 560
    cx, cy, r = 560, 290, 146
    out = [
        f'<path d="M {cx + 14} {cy - r} A {r} {r} 0 1 1 {cx - 14} {cy - r}" fill="none" stroke="{p["text"]}" stroke-width="1.8"/>',
        # The arrowhead at 12 o'clock points the way round.
        f'<path d="M {cx - 8} {cy - r - 6} L {cx + 4} {cy - r} L {cx - 8} {cy - r + 6}" '
        f'fill="none" stroke="{p["text"]}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    ]
    for line, dy in (("Your local", -28), ("software", 14), ("factory", 56)):
        out.append(_t(cx, cy + dy, line, p["text"], TextStyle(33, 650, "middle")))

    # Where work comes in
    out.append(_t(cx, 74, "New idea, bug or trigger", p["text"], TextStyle(20, 600, "middle")))
    out.append(_t(cx, 99, "App, Board, command line, issues, schedules", p["muted"], TextStyle(15, anchor="middle")))

    def stage(x, y, name, line, anchor):
        out.append(_t(x, y, name, p["text"], TextStyle(20, 600, anchor)))
        out.append(_t(x, y + 23, line, p["muted"], TextStyle(15, anchor=anchor)))

    stage(cx + 142, cy - 104, "Plan", "Questions, then one page", "start")
    stage(cx + 142, cy + 104, "Implement", "Built and tested", "start")
    stage(cx - 142, cy + 104, "Verify", "Checks, reviews, one page", "end")
    stage(cx - 142, cy - 104, "Watch and remember", "Pull requests and lessons", "end")

    def decision(box, label, start, end):
        (bx, by, bw), (x1, y1), (x2, y2) = box, start, end
        out.append(f'<circle cx="{x1}" cy="{y1}" r="7" fill="{p["amber_dot"]}"/>')
        out.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{p["amber_stroke"]}" stroke-width="1.8" stroke-dasharray="3 4"/>')
        out.append(_rect((bx, by, bw, 52), p["amber_soft"], p["amber_stroke"], rx=12, sw=1.4))
        out.append(_person(bx + 26, by + 25, p["amber"]))
        out.append(_t(bx + 44, by + 32, label, p["amber"], TextStyle(17, 600)))

    decision((cx + r + 74, cy - 26, 246), "You approve the Plan", (cx + r, cy), (cx + r + 74, cy))
    decision((cx - 130, cy + r + 46, 260), "You review the change", (cx, cy + r), (cx, cy + r + 46))
    decision((cx - r - 74 - 292, cy - 26, 292), "You open and merge the PR", (cx - r, cy), (cx - r - 74, cy))
    return _wrap((w, h), p, "Your local software factory, with three places where you decide", "".join(out), f"cycle-{theme}")


def factory_system(theme="light"):
    """How a factory runs, end to end: where work comes from, the stages, your part and what it runs on."""
    p = PALETTE[theme]
    w, h = 1280, 640
    uid = f"sys-{theme}"
    out = []
    top, th = 30, 330

    # 1. Where work comes from
    out.append(_rect((30, top, 216, th), p["surface"], p["line"], rx=14, sw=1.2))
    out.append(_t(52, top + 36, "Work comes in", p["text"], TextStyle(18, 650)))
    for i, source in enumerate(["App and Board", "Command line", "GitHub, GitLab", "Jira, Confluence", "Schedules"]):
        sy = top + 58 + i * 52
        out.append(_rect((50, sy, 176, 42), p["card"], p["line_strong"], rx=9, sw=1.0))
        out.append(_t(138, sy + 27, source, p["text"], TextStyle(15, 550, "middle")))
    out.append(f'<line x1="246" y1="196" x2="276" y2="196" stroke="{p["line_strong"]}" stroke-width="1.6" marker-end="url(#arr-{uid})"/>')

    # 2. The stages, moved along by QualityLayer
    out.append(_rect((280, top, 672, th), p["surface"], p["line_strong"], rx=14, sw=1.2))
    out.append(_rect((302, top + 20, 628, 54), p["blue_soft"], p["blue"], rx=10, sw=1.3))
    engine = p["blue_dark"] if theme == "light" else p["blue"]
    out.append(_t(616, top + 43, "QualityLayer moves the work along", engine, TextStyle(17, 650, "middle")))
    out.append(_t(616, top + 63, "Fixed rules, no model tokens", p["muted"], TextStyle(14, anchor="middle")))
    stages = [
        ("Plan", p["blue"], "Questions, then", "one page to read"),
        ("Implement", p["blue"], "Built and tested", "by your agent"),
        ("Checks, reviews", p["violet"], "Your checks, then", "agent reviews"),
        ("Verify", p["amber_dot"], "One page: built", "and proven"),
    ]
    sw_c, sg, sy, sh = 145, 16, top + 104, 142
    centers = []
    for i, (name, col, l1, l2) in enumerate(stages):
        sx = 302 + i * (sw_c + sg)
        mid = sx + sw_c / 2
        centers.append(mid)
        out.append(f'<line x1="{mid}" y1="{top + 74}" x2="{mid}" y2="{sy}" stroke="{p["line_strong"]}" stroke-width="1.2"/>')
        out.append(_rect((sx, sy, sw_c, sh), p["card"], p["line_strong"], rx=10, sw=1.15))
        out.append(f'<circle cx="{mid}" cy="{sy + 28}" r="11" fill="{p["surface"]}" stroke="{col}" stroke-width="1.6"/>')
        out.append(f'<circle cx="{mid}" cy="{sy + 28}" r="4" fill="{col}"/>')
        out.append(_t(mid, sy + 66, name, p["text"], TextStyle(16, 650, "middle")))
        out.append(_t(mid, sy + 94, l1, p["muted"], TextStyle(14, anchor="middle")))
        out.append(_t(mid, sy + 113, l2, p["muted"], TextStyle(14, anchor="middle")))
        if i < 3:
            out.append(f'<line x1="{sx + sw_c}" y1="{sy + 28}" x2="{sx + sw_c + sg - 2}" y2="{sy + 28}" stroke="{p["line_strong"]}" stroke-width="1.5" marker-end="url(#arr-{uid})"/>')
    # A failed check or review goes back to Implement.
    a, b, low = centers[2], centers[1], sy + sh + 38
    out.append(
        f'<path d="M {a} {sy + sh} L {a} {low - 10} Q {a} {low} {a - 10} {low} L {b + 10} {low} Q {b} {low} {b} {low - 10} L {b} {sy + sh + 4}" '
        f'fill="none" stroke="{p["amber_stroke"]}" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#arr-amber-{uid})"/>'
    )
    out.append(_rect(((a + b) / 2 - 32, low - 14, 64, 28), p["amber_soft"], p["amber_stroke"], rx=14, sw=1.1))
    out.append(_t((a + b) / 2, low + 5, "Fix", p["amber"], TextStyle(14, 600, "middle")))
    out.append(f'<line x1="952" y1="196" x2="982" y2="196" stroke="{p["amber_stroke"]}" stroke-width="1.7" marker-end="url(#arr-amber-{uid})"/>')

    # 3. Your part
    out.append(_rect((986, top, 264, th), p["surface"], p["amber_stroke"], rx=14, sw=1.3))
    out.append(_t(1008, top + 36, "You decide", p["text"], TextStyle(18, 650)))
    for i, step in enumerate(["Approve the Plan", "Approve the change", "Create the pull request", "Merge it"]):
        ry = top + 58 + i * 58
        out.append(_rect((1006, ry, 224, 46), p["card"], p["line"], rx=9, sw=1.0))
        out.append(f'<circle cx="1028" cy="{ry + 23}" r="12" fill="{p["amber_soft"]}" stroke="{p["amber_stroke"]}" stroke-width="1.1"/>')
        out.append(_t(1028, ry + 28, str(i + 1), p["amber"], TextStyle(13, 700, "middle")))
        out.append(_t(1050, ry + 28, step, p["text"], TextStyle(15, 550)))
    out.append(_t(1118, top + 312, "Agents merge only if you allow it.", p["muted"], TextStyle(14, anchor="middle")))

    # What it runs on
    by, bh = 410, 200
    pillars = [
        ("Your factory", "YAML in your repository", ["Stages and approvals", "Checks and reviews", "Automations"]),
        ("Your agents", "Your own subscriptions", ["Claude Code, Codex and more", "A model for each role", "Your checkout or a worktree"]),
        ("The App", "Desktop and browser", ["Blueprint beside its YAML", "Home, Board and Artifacts", "Plan limits and costs"]),
        ("Memory", "On your computer", ["Lessons from each change", "How your factory runs", "Ideas to improve it"]),
    ]
    pw, pg = 290, 20
    for i, (title, sub, rows) in enumerate(pillars):
        px = 30 + i * (pw + pg)
        out.append(_rect((px, by, pw, bh), p["surface"], p["line"], rx=14, sw=1.2))
        out.append(_t(px + 22, by + 34, title, p["text"], TextStyle(17, 650)))
        out.append(_t(px + 22, by + 56, sub, p["muted"], TextStyle(14)))
        for ri, row in enumerate(rows):
            ry = by + 72 + ri * 40
            out.append(_rect((px + 18, ry, pw - 36, 33), p["card"], p["line"], rx=7, sw=0.9))
            out.append(_t(px + 32, ry + 22, row, p["text"], TextStyle(14.5, 500)))
    out.append(f'<line x1="616" y1="{by}" x2="616" y2="{top + th + 4}" stroke="{p["blue"]}" stroke-width="1.6" marker-end="url(#arr-blue-{uid})"/>')
    out.append(_t(632, by - 19, "Runs on your computer", p["muted"], TextStyle(14.5)))
    return _wrap((w, h), p, "How a factory runs, from the work that comes in to the merge", "".join(out), uid)


def triggers(theme="light"):
    """What starts a factory without a task card: a schedule, a GitHub event or Run now."""
    p = PALETTE[theme]
    w, h = 1000, 276
    uid = f"trg-{theme}"
    out = []

    def box(rect, name, line, color=None):
        x, y, bw, bh = rect
        out.append(_rect(rect, p["card"], color or p["line_strong"], rx=12, sw=1.3))
        out.append(_t(x + bw / 2, y + bh / 2 - 4, name, p["text"], TextStyle(17, 650, "middle")))
        out.append(_t(x + bw / 2, y + bh / 2 + 18, line, p["muted"], TextStyle(14, anchor="middle")))

    def arrow(start, end, color="line_strong", marker="arr"):
        (x1, y1), (x2, y2) = start, end
        mid = (x1 + x2) / 2
        out.append(
            f'<path d="M {x1} {y1} C {mid} {y1} {mid} {y2} {x2 - 4} {y2}" fill="none" stroke="{p[color]}" '
            f'stroke-width="1.6" marker-end="url(#{marker}-{uid})"/>'
        )

    starts = [("Schedule", "Fridays at 15:00"), ("GitHub event", "A label, a red check, a push"), ("Run now", "You press the button")]
    for i, (name, line) in enumerate(starts):
        y = 24 + i * 80
        box((24, y, 250, 66), name, line)
        arrow((274, y + 33), (366, 138))
    box((366, 96, 250, 84), "Your computer looks", "Is there anything to do?", p["blue"])
    arrow((616, 138), (716, 81), "blue", "arr-blue")
    arrow((616, 138), (716, 195))
    for y, word in ((92, "yes"), (196, "no")):
        out.append(_t(660, y, word, p["muted"], TextStyle(14, 600, "middle")))
    box((716, 48, 260, 66), "Your agent starts", "A report, a task or the work itself", p["blue"])
    box((716, 162, 260, 66), "Nothing starts", "It costs no tokens")
    return _wrap((w, h), p, "Three ways to start a factory", "".join(out), uid)


FACTORY_DIAGRAMS = [
    ("triggers", triggers),
    ("factory-stack", factory_stack),
    ("factory-blueprint", factory_blueprint),
    ("factory-cycle", factory_cycle),
    ("factory-system", factory_system),
]
