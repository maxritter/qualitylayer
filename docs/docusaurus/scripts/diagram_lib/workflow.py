"""The steps of a task and what follows its approval."""
from .primitives import GATES, STEPS_PR, T, Theme, arrow, diamond, svg


def _flow_cells(c: Theme, cx: list[float], bw: float, row_spec: tuple) -> list[str]:
    row_idx, label, col, y, cells = row_spec
    out = [T(c, (0, y + 28), label, size=15, fill=col, weight=700)]
    fill, stroke = ('amberf', 'amberl') if row_idx == 0 else ('card', 'cardline')
    for i, s in enumerate(cells):
        x = cx[i] - bw / 2
        if s is None:
            out.append(f'<rect x="{x}" y="{y}" width="{bw}" height="44" rx="10" fill="none" stroke="{c["off"]}" stroke-dasharray="4 4"/>')
            out.append(T(c, (cx[i], y + 27), 'Nothing to do', size=11.5, fill='dim', weight=500, anchor='middle'))
        else:
            out.append(f'<rect x="{x}" y="{y}" width="{bw}" height="44" rx="10" fill="{c[fill]}" stroke="{c[stroke]}"/>')
            out.append(T(c, (cx[i], y + 27), s, size=11.5, fill='text', weight=500, anchor='middle'))
    return out


def flow(c: Theme) -> str:
    """The three steps and the pull request: where you read a page, and what agents do between."""
    steps = STEPS_PR
    W, H = 1000, 280
    x0, cw, bw = 130, 216, 196
    cx = [x0 + i * cw + cw / 2 for i in range(len(steps))]
    b = [f'<line x1="{cx[0]}" y1="62" x2="{cx[-1]}" y2="62" stroke="{c["line"]}" stroke-width="2"/>']
    for i, (n, col) in enumerate(steps):
        b.append(T(c, (cx[i], 30), n, size=15, fill='text', weight=700, anchor='middle'))
        b.append(diamond(c, (cx[i], 62), 10) if n in GATES else f'<circle cx="{cx[i]}" cy="62" r="10" fill="{c[col]}"/>')
    you = ['Read the page, approve', None, 'Read the page, approve', 'Merge it']
    agent = ['Asks, then draws the Plan', 'Builds, test first', 'Checks, draws the result', 'Fixes checks, drafts replies']
    b.extend(_flow_cells(c, cx, bw, (0, 'You', 'amber', 100, you)))
    b.extend(_flow_cells(c, cx, bw, (1, 'Your agent', 'blue', 166, agent)))
    ly = H - 8
    b.append(diamond(c, (x0 + 8, ly - 5), 6))
    b.append(T(c, (x0 + 24, ly), 'You approve here', size=13, fill='muted'))
    b.append(f'<circle cx="{x0 + 178}" cy="{ly - 5}" r="7" fill="{c["blue"]}"/>')
    b.append(T(c, (x0 + 192, ly), 'Your agent works on its own', size=13, fill='muted'))
    return svg((W, H), ''.join(b), 'The steps of a QualityLayer task: Plan, Implement, Verify and the pull request. You read and approve one page in Plan, before any code, and one in Verify, and you merge the pull request; your agent does the work between')



def pull_request_ill(c: Theme) -> str:
    """After Verify: you confirm the files and branch to publish on GitHub. QualityLayer follows it and brings back what waits; you merge."""
    W, H = 1000, 316
    b = []
    top = [(0, 'After approval', ['Press Create pull', 'request in the header'], 'amber', 'amberf'),
           (207, 'Confirm the PR', ['Check the files and', 'branch before you push'], 'blue', 'bluef'),
           (414, 'QualityLayer follows it', ['Checks and comments,', 'every two minutes'], 'cardline', 'card'),
           (621, 'You merge it', ['On GitHub, your own way.', 'QualityLayer never merges'], 'amber', 'amberf'),
           (828, 'The task closes', ['Its documents and its', 'cost stay in your repo'], 'violet', 'card')]
    for x, title, sub, col, fill in top:
        sw = 1 if col == 'cardline' else 1.8
        b.append(f'<rect x="{x}" y="20" width="172" height="84" rx="12" fill="{c[fill]}" stroke="{c[col]}" stroke-width="{sw}"/>')
        b.append(T(c, (x + 14, 46), title, size=14, fill='text', weight=650))
        for i, line in enumerate(sub):
            b.append(T(c, (x + 14, 68 + i * 17), line, size=12, fill='muted'))
    for x in (172, 379, 586, 793):
        b.append(arrow(c, (x + 2, 62), (x + 33, 62)))
    loop = [(207, 'Review comments', ['A reviewer asks for', 'a change'], 'amber', 'amberf'),
            (414, 'Open the task', ['Review the feedback', 'beside your agent'], 'blue', 'bluef'),
            (621, 'Push the fix', ['Review the fix, then', 'push it to the branch'], 'amber', 'amberf')]
    for x, title, sub, col, fill in loop:
        b.append(f'<rect x="{x}" y="166" width="172" height="84" rx="12" fill="{c[fill]}" stroke="{c[col]}" stroke-width="1.8"/>')
        b.append(T(c, (x + 14, 192), title, size=14, fill='text', weight=650, mono=title.startswith('/')))
        for i, line in enumerate(sub):
            b.append(T(c, (x + 14, 214 + i * 17), line, size=12, fill='muted'))
    b.extend([
        arrow(c, (381, 208), (412, 208)),
        arrow(c, (588, 208), (619, 208)),
        f'<path d="M470 106 V126 H293 V164" fill="none" stroke="{c["muted"]}" stroke-width="1.8"/>',
        f'<path d="M288 157 l5 7 l5 -7" fill="none" stroke="{c["muted"]}" stroke-width="1.8"/>',
        f'<path d="M707 166 V140 H560 V108" fill="none" stroke="{c["muted"]}" stroke-width="1.8" stroke-dasharray="4 4"/>',
        f'<path d="M555 115 l5 -7 l5 7" fill="none" stroke="{c["muted"]}" stroke-width="1.8"/>',
        T(c, (207, 282), 'You push fixes for review comments. Your agent can fix a failing check and push the change.', size=12, fill='dim'),
        T(c, (207, 300), 'GitHub then runs the checks again, and QualityLayer keeps following.', size=12, fill='dim'),
    ])
    return svg((W, H), ''.join(b), 'After approval, review the files and branch and confirm the pull request. QualityLayer follows the checks and reviews. You push fixes for review comments and merge on GitHub.')
