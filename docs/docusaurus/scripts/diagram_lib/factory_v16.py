"""QualityLayer v16 canonical editorial factory diagrams (Visuals A, B, C, D).

Generated cleanly from one source in both light and dark themes using
QualityLayer's Geist + accent-blue + amber human-gate palette over subtle grids.
"""
from html import escape

FONT = "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif"
MONO = "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace"

# Theme tokens tuned for crisp WCAG AA contrast in both light and dark modes.
PALETTE = {
    "light": {
        "bg": "#ffffff",
        "surface": "#f7f9fc",
        "card": "#ffffff",
        "card_alt": "#f2f5fa",
        "line": "#d4dce6",
        "line_strong": "#b6c2d2",
        "dot": "#dbe3ee",
        "grid": "#edf1f6",
        "text": "#171c22",
        "muted": "#55606e",
        "dim": "#6e7885",
        "blue": "#2076c5",
        "blue_dark": "#155a9c",
        "blue_soft": "#eaf3fc",
        "blue_mid": "#cfe3f8",
        "amber": "#9a5b00",
        "amber_stroke": "#d9921e",
        "amber_soft": "#fff6e5",
        "amber_dot": "#f0a526",
        "violet": "#6f4fc2",
        "violet_soft": "#f2eefc",
        "green": "#1a7f37",
        "green_soft": "#eaf8ee",
        "run_blue": "#2076c5",
        "run_pink": "#d63384",
        "run_amber": "#e8a328",
        "run_green": "#1f9d55",
        "run_gray": "#d0d7de",
        "on_blue": "#ffffff",
        "stack": [
            ("#f5f8fc", "#d4dfed", "#171c22", "#55606e", "#1a649f", "#ffffff", "#d9e3f0"),
            ("#eaf2fb", "#c2d7ef", "#171c22", "#4d5c6f", "#1a649f", "#ffffff", "#d0dfef"),
            ("#d8e8fa", "#a8cae9", "#142030", "#3d516b", "#155a9c", "#f8fbff", "#bdd4eb"),
            ("#5b9ad6", "#3d82c4", "#ffffff", "#e8f2fc", "#ffffff", "rgba(255,255,255,0.16)", "rgba(255,255,255,0.30)"),
            ("#2b7ec9", "#1d6ab3", "#ffffff", "#e4f0fb", "#ffffff", "rgba(255,255,255,0.14)", "rgba(255,255,255,0.28)"),
            ("#175da1", "#114b84", "#ffffff", "#dcebfb", "#ffffff", "rgba(255,255,255,0.14)", "rgba(255,255,255,0.28)"),
        ],
    },
    "dark": {
        "bg": "#0d1117",
        "surface": "#10161d",
        "card": "#141b24",
        "card_alt": "#1a232e",
        "line": "#2d3846",
        "line_strong": "#425164",
        "dot": "#1f2a37",
        "grid": "#161e28",
        "text": "#e8edf3",
        "muted": "#9aa6b4",
        "dim": "#7d8a9a",
        "blue": "#5ba4e8",
        "blue_dark": "#2076c5",
        "blue_soft": "#122438",
        "blue_mid": "#1b3a5c",
        "amber": "#f2be63",
        "amber_stroke": "#c48a28",
        "amber_soft": "#282012",
        "amber_dot": "#f5b841",
        "violet": "#b69df0",
        "violet_soft": "#1f1933",
        "green": "#4ac26b",
        "green_soft": "#12261a",
        "run_blue": "#4c9be8",
        "run_pink": "#e56ca3",
        "run_amber": "#f0b443",
        "run_green": "#3fb963",
        "run_gray": "#2e3947",
        "on_blue": "#0b0f14",
        "stack": [
            ("#111923", "#2b3b4f", "#e8edf3", "#9fb0c3", "#6bb1f0", "#172230", "#2f4056"),
            ("#142130", "#2f4763", "#e8edf3", "#a7b9cd", "#76b8f2", "#1a2a3d", "#344e6b"),
            ("#172d44", "#32587f", "#ecf2f8", "#b9cde0", "#8ec4f5", "#1f3854", "#3c658f"),
            ("#1b4670", "#2e6499", "#f2f7fc", "#cfe2f5", "#b7daf9", "rgba(255,255,255,0.09)", "rgba(255,255,255,0.22)"),
            ("#1d5a94", "#3074b5", "#ffffff", "#d8e9fa", "#d6eafe", "rgba(255,255,255,0.11)", "rgba(255,255,255,0.24)"),
            ("#2072be", "#3e8cd4", "#ffffff", "#e2f0fd", "#ffffff", "rgba(255,255,255,0.13)", "rgba(255,255,255,0.26)"),
        ],
    },
}


def _t(x, y, text, fill, size=13, weight=400, anchor="start", mono=False, ls=None):
    fam = MONO if mono else FONT
    extra = f' letter-spacing="{ls}"' if ls else ""
    return (
        f'<text x="{x}" y="{y}" font-family="{fam}" font-size="{size}" '
        f'font-weight="{weight}" fill="{fill}" text-anchor="{anchor}"{extra}>{escape(text)}</text>'
    )


def _rect(x, y, w, h, fill, stroke=None, rx=10, sw=1.2, dash=None):
    st = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ""
    da = f' stroke-dasharray="{dash}"' if dash else ""
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}"{st}{da}/>'


def _dot_bg(w, h, p, uid):
    return (
        f'<defs><pattern id="dots-{uid}" width="20" height="20" patternUnits="userSpaceOnUse">'
        f'<circle cx="10" cy="10" r="1.1" fill="{p["dot"]}"/></pattern>'
        f'<marker id="arr-{uid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">'
        f'<path d="M1,1 L9,5 L1,9 z" fill="{p["line_strong"]}"/></marker>'
        f'<marker id="arr-amber-{uid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">'
        f'<path d="M1,1 L9,5 L1,9 z" fill="{p["amber_stroke"]}"/></marker>'
        f'<marker id="arr-blue-{uid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">'
        f'<path d="M1,1 L9,5 L1,9 z" fill="{p["blue"]}"/></marker></defs>'
        f'<rect width="{w}" height="{h}" fill="{p["bg"]}"/>'
        f'<rect width="{w}" height="{h}" fill="url(#dots-{uid})"/>'
    )


def _wrap(w, h, p, title, body, uid):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img" '
        f'aria-label="{escape(title)}" style="background:{p["bg"]}">'
        f'<title>{escape(title)}</title>{_dot_bg(w, h, p, uid)}{body}</svg>\n'
    )


def factory_stack(theme="light"):
    """Visual A: 6-Layer Local-First Factory Stack (stepped pyramid)."""
    p = PALETTE[theme]
    w, h = 1200, 610
    layers = [
        ("00", "FACTORIES AS CODE", [
            ("factory.yaml", "OFS v0.2.0 manifest"),
            ("blocks/ · stages/", "Plan & stage templates"),
            ("checks/ · reviews/", "Open-source runners"),
            ("automations/", "Cron & event triggers"),
            ("skills/", "Agent playbooks"),
        ]),
        ("01", "LOCAL CONTEXT & MEMORY", [
            ("Project Memory", "Shared in Git"),
            ("Personal Memory", "Private to this Mac"),
            ("Artifacts", "HTML mockups & diagrams"),
            ("Local Worktrees", "Isolated per run"),
        ]),
        ("02", "YOUR LOCAL AGENTS", [
            ("Claude Code · Codex · Antigravity", "Plus Pi, OpenCode & Cursor"),
            ("Role Defaults", "Pick a model per stage"),
            ("No Hosted Runner Fee", "Your own CLI subscriptions"),
        ]),
        ("03", "COMPOSABLE BUILDING BLOCKS", [
            ("0-Token Checks", "qlty · betterleaks · osv · zizmor · opengrep"),
            ("Agent Reviews", "plan · security · independent · design"),
            ("Visual Proof & Pins", "Before/After & comments"),
        ]),
        ("04", "ORCHESTRATION & HUMAN GATES", [
            ("Zero-Token Engine", "Deterministic advance()"),
            ("Visual Blueprint", "Live runs & YAML split"),
            ("Human in the Loop", "Plan & Verify approvals"),
        ]),
        ("05", "TRIGGERS & ACCESS", [
            ("Desktop App & CLI", "macOS, Windows, Linux"),
            ("GitHub & Bitbucket", "PRs, reviews & checks"),
            ("Jira & Local Schedules", "Sleep-safe catch-up"),
        ]),
    ]
    out = []
    # Top row is 05 (narrowest) down to 00 (widest).
    widths = [1176, 1120, 1064, 1008, 952, 896]
    row_h = 74
    gap = 12
    start_y = 50
    pad = 14  # inner card padding on both sides of every label
    for idx in range(5, -1, -1):
        row_pos = 5 - idx
        bw = widths[idx]
        bx = (w - bw) / 2
        by = start_y + row_pos * (row_h + gap)
        bg, brd, fg, subfg, numfg, cbg, cbrd = p["stack"][idx]
        num, label, cards = layers[idx]
        out.append(_rect(bx, by, bw, row_h, bg, brd, rx=14, sw=1.25))
        # Left monospace layer index + label
        out.append(_t(bx + 24, by + 42, num, numfg, size=13, weight=700, mono=True))
        out.append(_t(bx + 49, by + 42, "····", numfg, size=12, weight=400, mono=True))
        out.append(_t(bx + 82, by + 42, label, fg, size=12.5, weight=700, mono=True, ls="0.04em"))
        # Right sub-cards, sized to their labels so every label keeps its padding.
        right_start = bx + max(300, 82 + len(label) * 8.0 + 24)
        avail = bx + bw - 18 - right_start
        n = len(cards)
        cg = 10
        title_size = 11.8 if n >= 4 else 12.2
        sub_size = 10.3 if n >= 4 else 10.7
        need = [
            max(len(ct) * title_size * 0.56 + (14 if ct == "Human in the Loop" else 0), len(cs) * sub_size * 0.48) + 2 * pad
            for ct, cs in cards
        ]
        slack = (avail - cg * (n - 1) - sum(need)) / n
        assert slack >= 0, f"stack row {num} needs {-slack * n:.0f}px more"
        cx = right_start
        for ci, (ct, cs) in enumerate(cards):
            cw = need[ci] + slack
            cy = by + 13
            ch = row_h - 26
            out.append(_rect(cx, cy, cw, ch, cbg, cbrd, rx=9, sw=1.0))
            if ct == "Human in the Loop":
                out.append(f'<circle cx="{cx + pad + 4}" cy="{cy + 18}" r="4.2" fill="{p["amber_dot"]}"/>')
                out.append(_t(cx + pad + 14, cy + 22, ct, fg, size=title_size, weight=650))
            else:
                out.append(_t(cx + pad, cy + 22, ct, fg, size=title_size, weight=650))
            out.append(_t(cx + pad, cy + 37, cs, subfg, size=sub_size, weight=400))
            cx += cw + cg

    # Footer provenance note
    out.append(_t(w / 2, h - 22, "Open-source (Apache-2.0) factory/  ·  Open Factory Spec v0.2.0  ·  QL Component Protocol v1", p["muted"], size=11.5, anchor="middle", mono=True))
    return _wrap(w, h, p, "Six-layer local-first QualityLayer factory stack", "".join(out), f"stack-{theme}")


def factory_blueprint(theme="light"):
    """Visual B: Editorial Blueprint Flow Diagram."""
    p = PALETTE[theme]
    w = 1120
    cx = 560
    cw = 352
    x0 = cx - cw / 2
    out = []

    def card_height(squares=None, gate=None):
        # Header 48, run squares row 22, gate badge 24 + 18 breathing room, role line 25.
        return 48 + (22 if squares else 0) + (42 if gate else 0) + 25

    def stage_card(y, ch, icon_color, title, runs_label, squares=None, gate=None, role="uses: ql/foreman"):
        out.append(_rect(x0, y, cw, ch, p["card"], p["line_strong"], rx=12, sw=1.25))
        # Icon chip
        out.append(_rect(x0 + 16, y + 16, 20, 20, p["blue_soft"] if icon_color == p["blue"] else p["amber_soft"] if icon_color == p["amber_dot"] else p["violet_soft"], icon_color, rx=5, sw=1.0))
        out.append(f'<circle cx="{x0 + 26}" cy="{y + 26}" r="3.5" fill="{icon_color}"/>')
        out.append(_t(x0 + 44, y + 31, title, p["text"], size=14.5, weight=650))
        out.append(_t(x0 + cw - 16, y + 30, runs_label, p["dim"], size=11.5, anchor="end", mono=True))
        cur_y = y + 48
        if squares:
            for i, sc in enumerate(squares):
                out.append(_rect(x0 + 16 + i * 16, cur_y, 11, 11, sc, None, rx=2.5, sw=0))
            if len(squares) >= 6:
                out.append(_t(x0 + 16 + len(squares) * 16 + 6, cur_y + 9.5, "+14", p["dim"], size=10.5, mono=True))
            cur_y += 22
        if gate:
            gw = len(gate) * 6.8 + 34
            out.append(_rect(x0 + 16, cur_y, gw, 24, p["amber_soft"], p["amber_stroke"], rx=12, sw=1.1))
            out.append(f'<circle cx="{x0 + 28}" cy="{cur_y + 12}" r="3.5" fill="{p["amber_dot"]}"/>')
            out.append(_t(x0 + 38, cur_y + 16, gate, p["amber"], size=11.5, weight=600))
            cur_y += 42
        out.append(_t(x0 + 16, y + ch - 14, role, p["dim"], size=11, mono=True))

    # Stage cards: heights follow their content; gaps leave room for edge pills.
    specs = [
        (p["blue"], "Start", "0 runs", None, None, "trigger: manual · cron · pr"),
        (p["blue"], "Plan", "4 runs", [p["run_blue"], p["run_blue"], p["run_amber"], p["run_green"]],
         "Gate · Plan approval", "uses: ql/planner · ql/review/plan"),
        (p["blue"], "Implement", "3 runs", [p["run_pink"], p["run_blue"], p["run_amber"]],
         None, "uses: ql/builder · onSlice: ql/check/qlty"),
        (p["violet"], "Checks & Reviews", "3 runs", [p["run_green"], p["run_green"], p["run_amber"]],
         None, "ql/check/* · ql/review/{security,independent}"),
        (p["amber_dot"], "Verify & PR", "22 runs", [p["run_green"]] * 5 + [p["run_gray"]],
         "Gate · Final review", "uses: ql/reviewer · separate Create PR"),
    ]
    gaps_after = [40, 54, 40, 54]  # 54 where an edge pill sits on the connector
    ys, hs = [], []
    y = 38
    for i, (col, title, runs, sq, gate, role) in enumerate(specs):
        ch = card_height(sq, gate)
        stage_card(y, ch, col, title, runs, squares=sq, gate=gate, role=role)
        ys.append(y)
        hs.append(ch)
        if i < len(gaps_after):
            y += ch + gaps_after[i]
    (y_start, y_plan, y_impl, y_chk, y_ver) = ys
    bottom = [yy + hh for yy, hh in zip(ys, hs)]
    h = bottom[-1] + 58

    # Incoming trigger pill on left of Start
    px, py, pw, ph = 120, 50, 218, 46
    out.append(_rect(px, py, pw, ph, p["card"], p["line_strong"], rx=23, sw=1.2))
    trig_labels = ["App", "CLI", "Jira", "Git", "Cron"]
    for i, lbl in enumerate(trig_labels):
        tx = px + 29 + i * 40
        out.append(_rect(tx - 17, py + 11, 34, 24, p["card_alt"], p["line"], rx=6, sw=0.9))
        out.append(_t(tx, py + 27, lbl, p["muted"], size=9.2, weight=600, anchor="middle", mono=True))
    out.append(f'<line x1="{px + pw + 4}" y1="{py + 23}" x2="{x0 - 6}" y2="{py + 23}" stroke="{p["line_strong"]}" stroke-width="1.4" stroke-dasharray="5 4" marker-end="url(#arr-{f"bp-{theme}"})"/>')

    # Vertical connectors + edge pills
    def vconn(y1, y2, pill=None, amber=False):
        stroke = p["amber_stroke"] if amber else p["line_strong"]
        arr = f"arr-amber-bp-{theme}" if amber else f"arr-bp-{theme}"
        out.append(f'<line x1="{cx}" y1="{y1}" x2="{cx}" y2="{y2 - 2}" stroke="{stroke}" stroke-width="1.5" marker-end="url(#{arr})"/>')
        if pill:
            pw_ = len(pill) * 6.5 + 22
            pmy = (y1 + y2) / 2
            out.append(_rect(cx - pw_ / 2, pmy - 11, pw_, 22, p["amber_soft"] if amber else p["card"], p["amber_stroke"] if amber else p["line_strong"], rx=11, sw=1.0))
            out.append(_t(cx, pmy + 3.5, pill, p["amber"] if amber else p["muted"], size=10.5, weight=600, anchor="middle"))

    vconn(bottom[0], y_plan)
    vconn(bottom[1], y_impl, pill="plan approved", amber=True)
    vconn(bottom[2], y_chk)
    vconn(bottom[3], y_ver, pill="all checks green")

    # Left amber dashed loop-back: Plan -> Plan (revise -> keep iterating)
    la, lb = y_plan + 40, y_plan + hs[1] - 40
    out.append(
        f'<path d="M {x0} {la} L {x0 - 82} {la} Q {x0 - 94} {la} {x0 - 94} {la + 12} L {x0 - 94} {lb - 12} '
        f'Q {x0 - 94} {lb} {x0 - 82} {lb} L {x0 - 4} {lb}" fill="none" stroke="{p["amber_stroke"]}" '
        f'stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#arr-amber-bp-{theme})"/>'
    )
    lm = (la + lb) / 2
    out.append(_rect(x0 - 270, lm - 13, 194, 26, p["amber_soft"], p["amber_stroke"], rx=13, sw=1.1))
    out.append(_t(x0 - 173, lm + 4, "revise → keep iterating", p["amber"], size=11, weight=600, anchor="middle"))

    # Left amber dashed loop-back: Checks & Reviews -> Implement (blocking finding -> fix round)
    fa, fb = y_chk + 44, y_impl + 44
    out.append(
        f'<path d="M {x0} {fa} L {x0 - 82} {fa} Q {x0 - 94} {fa} {x0 - 94} {fa - 12} L {x0 - 94} {fb + 12} '
        f'Q {x0 - 94} {fb} {x0 - 82} {fb} L {x0 - 4} {fb}" fill="none" stroke="{p["amber_stroke"]}" '
        f'stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#arr-amber-bp-{theme})"/>'
    )
    fm = (fa + fb) / 2
    out.append(_rect(x0 - 282, fm - 13, 206, 26, p["amber_soft"], p["amber_stroke"], rx=13, sw=1.1))
    out.append(_t(x0 - 179, fm + 4, "blocking finding → fix round", p["amber"], size=11, weight=600, anchor="middle"))

    # Right orthogonal branch: Start -> Implement (well-defined change)
    rx = x0 + cw + 96
    ra, rb = y_start + 36, y_impl + 44
    out.append(
        f'<path d="M {x0 + cw} {ra} L {rx - 12} {ra} Q {rx} {ra} {rx} {ra + 12} L {rx} {rb - 12} '
        f'Q {rx} {rb} {rx - 12} {rb} L {x0 + cw + 4} {rb}" fill="none" stroke="{p["line_strong"]}" '
        f'stroke-width="1.4" marker-end="url(#arr-bp-{theme})"/>'
    )
    rm = (ra + rb) / 2
    out.append(_rect(rx - 76, rm - 13, 152, 26, p["card"], p["line_strong"], rx=13, sw=1.1))
    out.append(_t(rx, rm + 4, "well-defined change", p["muted"], size=11, weight=600, anchor="middle"))

    # Right orthogonal branch: Verify approved -> Create PR (separate human action)
    rx2 = x0 + cw + 148
    vy = y_ver + 48
    out.append(
        f'<path d="M {x0 + cw} {vy} L {rx2} {vy}" fill="none" stroke="{p["blue"]}" stroke-width="1.5" marker-end="url(#arr-blue-bp-{theme})"/>'
    )
    out.append(_rect(rx2 + 4, vy - 26, 160, 52, p["blue_soft"], p["blue"], rx=10, sw=1.2))
    out.append(_t(rx2 + 84, vy - 5, "Create pull request", p["blue_dark"] if theme == "light" else p["blue"], size=12, weight=650, anchor="middle"))
    out.append(_t(rx2 + 84, vy + 13, "separate human action", p["muted"], size=10, anchor="middle"))

    out.append(_t(w / 2, h - 18, "OFS v0.2.0 + QualityLayer Profile v1  ·  0-token transitions  ·  maxRounds hard cap", p["muted"], size=11.5, anchor="middle", mono=True))
    return _wrap(w, h, p, "QualityLayer Factory Blueprint flow diagram", "".join(out), f"bp-{theme}")


def factory_cycle(theme="light"):
    """Visual C: 'Your local software factory' Human-in-the-Loop Cycle."""
    p = PALETTE[theme]
    w, h = 1120, 610
    cx, cy, r = 560, 304, 146
    out = []

    # Subtle vertical hairline guide columns like the editorial reference
    for gx in (180, 370, 560, 750, 940):
        out.append(f'<line x1="{gx}" y1="0" x2="{gx}" y2="{h}" stroke="{p["grid"]}" stroke-width="1"/>')
    # Corner accent squares
    for qx, qy in ((26, 26), (w - 38, 26), (26, h - 38), (w - 38, h - 38)):
        out.append(_rect(qx, qy, 12, 12, p["blue"], None, rx=2, sw=0))

    # Main circular track with slight arrow break at top
    out.append(
        f'<path d="M {cx + 14} {cy - r} A {r} {r} 0 1 1 {cx - 14} {cy - r}" '
        f'fill="none" stroke="{p["text"]}" stroke-width="1.6"/>'
    )
    # Arrowhead at 12 o'clock pointing clockwise
    out.append(
        f'<path d="M {cx - 8} {cy - r - 6} L {cx + 4} {cy - r} L {cx - 8} {cy - r + 6}" '
        f'fill="none" stroke="{p["text"]}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
    )

    # Center headline
    out.append(_t(cx, cy - 28, "Your local", p["text"], size=33, weight=600, anchor="middle"))
    out.append(_t(cx, cy + 15, "software", p["text"], size=33, weight=600, anchor="middle"))
    out.append(_t(cx, cy + 58, "factory", p["text"], size=33, weight=600, anchor="middle"))

    def person_icon(ix, iy, col):
        return (
            f'<circle cx="{ix}" cy="{iy - 3}" r="3.4" fill="none" stroke="{col}" stroke-width="1.5"/>'
            f'<path d="M {ix - 6} {iy + 7} Q {ix} {iy + 1} {ix + 6} {iy + 7}" fill="none" stroke="{col}" stroke-width="1.5" stroke-linecap="round"/>'
        )

    # 3-dot amber human gate clusters on 3, 6, 9 o'clock
    for ang_dots in (
        [(cx + r - 3, cy - 24), (cx + r, cy), (cx + r - 3, cy + 24)],
        [(cx - 24, cy + r - 3), (cx, cy + r), (cx + 24, cy + r - 3)],
        [(cx - r + 3, cy - 24), (cx - r, cy), (cx - r + 3, cy + 24)],
    ):
        for dx, dy in ang_dots:
            out.append(f'<circle cx="{dx}" cy="{dy}" r="4.8" fill="{p["amber_dot"]}"/>')

    # Top person box + label
    out.append(_rect(cx - 19, 44, 38, 38, p["amber_soft"], p["amber_stroke"], rx=8, sw=1.4, dash="3 3"))
    out.append(person_icon(cx, 63, p["amber"]))
    out.append(_t(cx, 108, "New idea, bug, or trigger", p["text"], size=18, weight=550, anchor="middle"))
    out.append(_t(cx, 129, "App · Board · CLI · Jira · GitHub · Cron", p["muted"], size=11.5, anchor="middle", mono=True))

    # Stage labels around the ring
    out.append(_t(cx + 150, cy - 92, "Plan", p["text"], size=18, weight=550, anchor="start"))
    out.append(_t(cx + 148, cy + 104, "Implement", p["text"], size=18, weight=550, anchor="start"))
    out.append(_t(cx + 114, cy + 128, "0-token checks & reviews", p["muted"], size=12, weight=500, anchor="start"))
    out.append(_t(cx - 150, cy + 104, "Verify & Ship", p["text"], size=18, weight=550, anchor="end"))
    out.append(_t(cx - 150, cy - 92, "Watch & Remember", p["text"], size=18, weight=550, anchor="end"))
    out.append(_t(cx - 150, cy - 71, "PR watcher + Project Memory", p["muted"], size=12, anchor="end"))

    # Dotted amber callouts at 3, 6, 9 o'clock
    def callout(bx, by, bw, label):
        out.append(_rect(bx, by, bw, 52, p["amber_soft"], p["amber_stroke"], rx=10, sw=1.5, dash="4 3"))
        out.append(person_icon(bx + 24, by + 26, p["amber"]))
        out.append(_t(bx + 42, by + 31, label, p["amber"], size=15.5, weight=600))

    # Right callout (3 o'clock)
    out.append(f'<line x1="{cx + r + 8}" y1="{cy}" x2="{cx + r + 72}" y2="{cy}" stroke="{p["amber_stroke"]}" stroke-width="1.6" stroke-dasharray="3 4"/>')
    callout(cx + r + 74, cy - 26, 292, "Approving the Plan & visuals")

    # Bottom callout (6 o'clock)
    out.append(f'<line x1="{cx}" y1="{cy + r + 8}" x2="{cx}" y2="{cy + r + 52}" stroke="{p["amber_stroke"]}" stroke-width="1.6" stroke-dasharray="3 4"/>')
    callout(cx - 166, cy + r + 54, 332, "Reviewing code & visual proof")

    # Left callout (9 o'clock)
    out.append(f'<line x1="{cx - r - 8}" y1="{cy}" x2="{cx - r - 72}" y2="{cy}" stroke="{p["amber_stroke"]}" stroke-width="1.6" stroke-dasharray="3 4"/>')
    callout(cx - r - 74 - 270, cy - 26, 270, "Approving PR & shipping")

    return _wrap(w, h, p, "Your local software factory human-in-the-loop cycle", "".join(out), f"cycle-{theme}")


def factory_system(theme="light"):
    """Visual D: 'How QualityLayer Factories Run' End-to-End System Overview."""
    p = PALETTE[theme]
    w, h = 1280, 720
    out = []

    # Header
    out.append(_t(36, 40, "How QualityLayer Factories Run", p["text"], size=26, weight=650))
    out.append(_t(36, 62, "Work arrives from your tools, a zero-token engine drives your local agents, and you approve before anything ships.", p["muted"], size=13.5))

    # --- Top Row ---
    # 1. Work sources (left)
    out.append(_rect(36, 98, 210, 308, p["surface"], p["line"], rx=14, sw=1.2))
    out.append(_t(56, 128, "Work sources", p["text"], size=15, weight=650))
    sources = ["App & Board", "CLI", "GitHub", "Bitbucket", "Jira", "Schedules", "Webhooks"]
    for i, s in enumerate(sources):
        col = i % 2
        row = i // 2
        sx = 54 + col * 91
        sy = 148 + row * 60
        sw_ = 174 if i == 6 else 83
        out.append(_rect(sx, sy, sw_, 48, p["card"], p["line_strong"], rx=9, sw=1.0))
        out.append(_t(sx + sw_ / 2, sy + 29, s, p["text"], size=11.5, weight=550, anchor="middle"))

    # Arrow: Work sources -> Work-item flow
    out.append(f'<line x1="246" y1="210" x2="278" y2="210" stroke="{p["line_strong"]}" stroke-width="1.5" marker-end="url(#arr-sys-{theme})"/>')

    # 2. Work-item flow (center dashed container)
    out.append(_rect(282, 98, 666, 308, p["surface"], p["line_strong"], rx=14, sw=1.2, dash="5 4"))
    out.append(_t(615, 118, "WORK-ITEM FLOW", p["dim"], size=10.5, weight=700, anchor="middle", mono=True, ls="0.1em"))

    # Automations -> Zero-Token Engine
    out.append(_rect(304, 134, 146, 44, p["card"], p["line_strong"], rx=9, sw=1.1))
    out.append(_t(377, 161, "Automations", p["text"], size=12.5, weight=600, anchor="middle"))
    out.append(f'<line x1="450" y1="156" x2="480" y2="156" stroke="{p["line_strong"]}" stroke-width="1.4" marker-end="url(#arr-sys-{theme})"/>')

    out.append(_rect(484, 130, 310, 52, p["blue_soft"], p["blue"], rx=10, sw=1.3))
    out.append(_t(639, 152, "Zero-Token Engine  ·  advance()", p["blue_dark"] if theme == "light" else p["blue"], size=13, weight=650, anchor="middle"))
    out.append(_t(639, 170, "Deterministic routing · no paid LLM foreman", p["muted"], size=10.5, anchor="middle"))

    # 4 stage cards inside flow
    stages = [
        ("Plan", p["blue"], "Drafts Plan, questions", "& artifacts; you approve"),
        ("Implement", p["blue"], "Persistent local session", "+ slice proof & qlty"),
        ("Checks & Reviews", p["violet"], "0-token suite + parallel", "cross-family reviews"),
        ("Verify", p["amber_dot"], "Code diff, visual pins", "& final human review"),
    ]
    sw_c = 148
    sg = 12
    for i, (st, col, l1, l2) in enumerate(stages):
        sx = 304 + i * (sw_c + sg)
        sy = 216
        out.append(_rect(sx, sy, sw_c, 134, p["card"], p["line_strong"], rx=10, sw=1.15))
        out.append(f'<circle cx="{sx + sw_c / 2}" cy="{sy + 26}" r="11" fill="{p["surface"]}" stroke="{col}" stroke-width="1.6"/>')
        out.append(f'<circle cx="{sx + sw_c / 2}" cy="{sy + 26}" r="3.6" fill="{col}"/>')
        out.append(_t(sx + sw_c / 2, sy + 60, st, p["text"], size=13, weight=650, anchor="middle"))
        out.append(_t(sx + sw_c / 2, sy + 88, l1, p["muted"], size=10.5, anchor="middle"))
        out.append(_t(sx + sw_c / 2, sy + 104, l2, p["muted"], size=10.5, anchor="middle"))
        # Down drop from engine
        out.append(f'<line x1="{sx + sw_c / 2}" y1="182" x2="{sx + sw_c / 2}" y2="{sy - 2}" stroke="{p["line"]}" stroke-width="1.2"/>')
        if i < 3:
            out.append(f'<line x1="{sx + sw_c}" y1="{sy + 67}" x2="{sx + sw_c + sg - 2}" y2="{sy + 67}" stroke="{p["line_strong"]}" stroke-width="1.4" marker-end="url(#arr-sys-{theme})"/>')

    # Fix round loop back from Checks & Reviews -> Implement
    out.append(
        f'<path d="M 698 350 L 698 372 Q 698 380 690 380 L 546 380 Q 538 380 538 372 L 538 354" '
        f'fill="none" stroke="{p["amber_stroke"]}" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#arr-amber-sys-{theme})"/>'
    )
    out.append(_rect(575, 369, 86, 20, p["amber_soft"], p["amber_stroke"], rx=10, sw=1.0))
    out.append(_t(618, 383, "Fix round", p["amber"], size=10.5, weight=600, anchor="middle"))

    # Arrow: Work-item flow -> Human handoff
    out.append(f'<line x1="948" y1="210" x2="980" y2="210" stroke="{p["amber_stroke"]}" stroke-width="1.6" marker-end="url(#arr-amber-sys-{theme})"/>')

    # 3. Human handoff (right)
    out.append(_rect(984, 98, 264, 308, p["surface"], p["amber_stroke"], rx=14, sw=1.25))
    out.append(_t(1004, 130, "Human handoff", p["text"], size=15, weight=650))
    steps = [
        ("1", "You approve verified changes"),
        ("2", "You confirm Create PR & Jira sync"),
        ("3", "You merge the pull request"),
    ]
    for i, (num, txt) in enumerate(steps):
        sy = 158 + i * 62
        out.append(_rect(1000, sy, 232, 48, p["card"], p["line"], rx=9, sw=1.0))
        out.append(f'<circle cx="1019" cy="{sy + 24}" r="11" fill="{p["amber_soft"]}" stroke="{p["amber_stroke"]}" stroke-width="1.1"/>')
        out.append(_t(1019, sy + 28, num, p["amber"], size=11, weight=700, anchor="middle"))
        out.append(_t(1037, sy + 28, txt, p["text"], size=11, weight=550))
    out.append(_t(1116, 376, "Agents never push or merge without you.", p["muted"], size=10.8, anchor="middle"))

    # --- Bottom Row (4 pillars) ---
    by, bh = 468, 198
    pillars = [
        (36, 286, "Factory definition", "GIT-SHARED · OFS v0.2.0 + PROFILE v1",
         [("Stages & Workers", "Skills & Playbooks"), ("Automations", "Suites & Checks"), ("Benchmarks", "factory/")]),
        (340, 310, "Local execution", "YOUR CLI SUBSCRIPTIONS",
         [("Claude Code · Codex · Antigravity · Pi · Cursor", None), ("Git worktrees · no hosted runner fee", None), ("Roles resolve via Settings › Models", None)]),
        (668, 272, "QualityLayer App", "DESKTOP & BROWSER",
         [("Visual Blueprint & Split YAML", None), ("Home queue, Board & Artifacts", None), ("Real local plan limits & token usage", None)]),
        (956, 288, "Memory & Measure", "0-TOKEN SIGNALS & BENCH",
         [("Project & Personal Memory on Verify", None), ("0-token structural signal detection", None), ("Opt-in local bench + Agent refine", None)]),
    ]
    for px, pw_, title, sub, rows in pillars:
        out.append(_rect(px, by, pw_, bh, p["surface"], p["line"], rx=14, sw=1.2))
        out.append(_t(px + 20, by + 30, title, p["text"], size=14.5, weight=650))
        out.append(_t(px + 20, by + 48, sub, p["dim"], size=9.6, weight=600, mono=True, ls="0.06em"))
        for ri, (r1, r2) in enumerate(rows):
            ry = by + 64 + ri * 40
            if r2:
                half = (pw_ - 48) / 2
                out.append(_rect(px + 20, ry, half, 32, p["card"], p["line"], rx=7, sw=0.9))
                out.append(_t(px + 20 + half / 2, ry + 20, r1, p["text"], size=10.5, weight=550, anchor="middle"))
                out.append(_rect(px + 28 + half, ry, half, 32, p["card"], p["line"], rx=7, sw=0.9))
                out.append(_t(px + 28 + half + half / 2, ry + 20, r2, p["text"], size=10.5, weight=550, anchor="middle"))
            else:
                out.append(_rect(px + 20, ry, pw_ - 40, 32, p["card"], p["line"], rx=7, sw=0.9))
                out.append(_t(px + 32, ry + 20, r1, p["text"], size=10.8, weight=500))

    # Vertical arrows connecting bottom pillars <-> top row
    out.append(f'<path d="M 179 468 L 179 440 Q 179 432 187 432 L 352 432 Q 360 432 360 424 L 360 410" fill="none" stroke="{p["line_strong"]}" stroke-width="1.4" marker-end="url(#arr-sys-{theme})"/>')
    out.append(_t(272, 426, "Defines the factory", p["muted"], size=10.8, anchor="middle"))

    out.append(f'<line x1="489" y1="468" x2="489" y2="410" stroke="{p["blue"]}" stroke-width="1.5" marker-end="url(#arr-blue-sys-{theme})"/>')
    out.append(_t(548, 444, "Runs each stage", p["muted"], size=10.8))

    out.append(f'<line x1="1114" y1="406" x2="1114" y2="464" stroke="{p["line_strong"]}" stroke-width="1.4" marker-end="url(#arr-sys-{theme})"/>')
    out.append(_t(1124, 440, "Completed work", p["muted"], size=10.8))

    # Bottom feedback loop: Memory & Measure -> Factory definition
    out.append(
        f'<path d="M 1100 666 L 1100 692 Q 1100 700 1092 700 L 187 700 Q 179 700 179 692 L 179 670" '
        f'fill="none" stroke="{p["blue"]}" stroke-width="1.4" marker-end="url(#arr-blue-sys-{theme})"/>'
    )
    out.append(_rect(520, 688, 240, 22, p["bg"], p["blue"], rx=11, sw=1.0))
    out.append(_t(640, 703, "Reviewed factory refinements", p["blue_dark"] if theme == "light" else p["blue"], size=11, weight=600, anchor="middle"))

    return _wrap(w, h, p, "How QualityLayer Factories run end to end", "".join(out), f"sys-{theme}")


FACTORY_DIAGRAMS = [
    ("factory-stack", factory_stack),
    ("factory-blueprint", factory_blueprint),
    ("factory-cycle", factory_cycle),
    ("factory-system", factory_system),
]
