"""Getting-started and reference diagrams."""
from .primitives import T, Theme, arrow, card, diamond, lock, node, svg


def install_ill(c: Theme) -> str:
    W, H = 1000, 270
    b = [
        node(c, (0, 85, 220, 100), 'Get QualityLayer', ['Download the App,', 'or set up the browser', 'workspace with the CLI'], col='cardline'),
        arrow(c, (222, 135), (270, 135)),
        diamond(c, (300, 135), 22, fill='amberf', stroke='amber'),
        T(c, (300, 190), 'A screen?', size=13, fill='text', weight=650, anchor='middle'),
        f'<path d="M322 135 C350 135 350 55 378 55" fill="none" stroke="{c["blue"]}" stroke-width="2"/>',
        f'<path d="M322 135 C350 135 350 215 378 215" fill="none" stroke="{c["muted"]}" stroke-width="2"/>',
        T(c, (364, 44), 'yes', size=12, fill='blue', weight=600, anchor='middle'),
        T(c, (364, 236), 'no', size=12, fill='muted', weight=600, anchor='middle'),
        node(c, (380, 10, 300, 90), 'The App', ['macOS, Windows, Linux desktop', 'Sets up the command line too'], col='blue', fill='bluef'),
        node(c, (380, 170, 300, 90), 'Command line only', ['WSL2, dev containers, servers', 'Opens the App in your browser'], col='cardline'),
        arrow(c, (682, 55), (718, 55)),
        arrow(c, (682, 215), (718, 215)),
        node(c, (720, 10, 280, 90), 'Updates itself', ['The App and its command line,', 'together'], col='cardline'),
        card(c, (720, 170, 280, 90)),
        T(c, (736, 198), 'Updates by command', size=15, fill='text', weight=650),
        T(c, (736, 222), 'qualitylayer update', size=13, fill='blue', weight=500, mono=True),
    ]
    return svg((W, H), ''.join(b), 'One rule: a machine with a screen gets the App, which updates itself; WSL2, dev containers and servers get the command line and open the App in a browser')


def remote_ill(c: Theme) -> str:
    W, H = 1000, 250
    b = [
        card(c, (0, 20, 300, 210)),
        T(c, (20, 52), 'Your computer', size=15, fill='text', weight=650),
        T(c, (20, 72), 'macOS, Windows or Linux', size=13, fill='muted'),
        node(c, (20, 100, 260, 100), 'Browser', ['The App’s pages: answer,', 'read, approve'], col='blue', fill='bluef'),
        arrow(c, (532, 150), (302, 150), col='blue'),
        arrow(c, (302, 150), (532, 150), col='blue'),
        T(c, (417, 132), 'One forwarded port', size=13, fill='text', weight=650, anchor='middle'),
    ]
    for i, how in enumerate(['VS Code forwards it', 'WSL2 forwards it', 'Over SSH: ssh -L']):
        b.append(T(c, (417, 178 + i * 18), how, size=12.5, fill='muted', anchor='middle'))
    b.extend([
        card(c, (534, 20, 466, 210), stroke='blue', fill='card', dash=True, sw=1.5),
        T(c, (554, 52), 'Where your agent runs', size=15, fill='text', weight=650),
        T(c, (554, 72), 'Dev container, WSL2 or a server', size=13, fill='muted'),
        node(c, (554, 100, 200, 100), 'Your agent', ['Claude Code, Codex, Cursor,', 'Grok, Antigravity, Pi,', 'OpenCode or GitHub Copilot'], col='cardline', fill='bg'),
        node(c, (772, 100, 208, 100), 'QualityLayer', ['Command line and', 'the App’s server'], col='cardline', fill='bg'),
    ])
    return svg((W, H), ''.join(b), 'Install QualityLayer where your agent runs, in a dev container, WSL2 or on a server. Its pages open in the browser on your computer through one forwarded port')


def files_ill(c: Theme) -> str:
    W, H = 1000, 388
    b = [card(c, (0, 0, 640, 384)), T(c, (18, 30), 'docs/plans/2026-10-06-csv-export/', size=13.5, fill='text', weight=700, mono=True)]
    rows = [('artifacts/page-plan.html', 'The Plan you read and approve', 'lock'),
            ('artifacts/page-verify.html', 'The result you read and approve', 'lock'),
            ('01-plan.md', 'The exact agreement behind the Plan', 'amber'),
            ('02-implement.md', 'The steps of the build', 'amber'),
            ('03-verify.md', 'The exact result, with its checks', 'amber'),
            ('agents/', 'What only agents need: paths, commands, decisions', 'blue'),
            ('reviews/', 'What the other agents said, as written', 'blue'),
            ('records/', 'The output of every command', 'blue'),
            ('evidence/', 'Pictures and recordings', 'violet')]
    for i, (f, what, kind) in enumerate(rows):
        y = 50 + i * 34
        b.append(f'<line x1="26" y1="{y - 10}" x2="26" y2="{y + 14}" stroke="{c["line"]}"/>')
        b.append(f'<line x1="26" y1="{y + 6}" x2="38" y2="{y + 6}" stroke="{c["line"]}"/>')
        b.append(lock(c, (49, y - 1), 'muted') if kind == 'lock' else f'<circle cx="54" cy="{y + 6}" r="4.5" fill="{c[kind]}"/>')
        b.append(T(c, (74, y + 10.5), f, size=12.5, fill='text', weight=600 if kind == 'amber' else 500, mono=True))
        b.append(T(c, (622, y + 10.5), what, size=12, fill='muted', weight=400, anchor='end'))
    b.extend([
        T(c, (18, 368), 'Files in the App lists all of it.', size=12, fill='dim', weight=500),
        card(c, (660, 0, 340, 384)),
        T(c, (678, 30), 'What you can read', size=14, fill='text', weight=650),
    ])
    leg = [('lock', 'Pages stay on this computer'), ('amber', 'One document per step'),
           ('blue', 'For agents, and what they said'), ('violet', 'Evidence the checks kept')]
    for i, (k, t) in enumerate(leg):
        y = 56 + i * 30
        if k == 'lock':
            b.append(lock(c, (681, y - 7), 'muted'))
        elif k:
            b.append(f'<circle cx="686" cy="{y}" r="5" fill="{c[k]}"/>')
        b.append(T(c, (700, y + 4.5), t, size=12.5, fill='text' if k else 'muted', weight=500))
    for offset, line in [(214, 'You read the pages. One approval covers'), (234, 'the page and its document.'),
                         (268, 'The documents are plain Markdown in'), (288, 'your repository. You decide whether'),
                         (308, 'they go into Git with the change.')]:
        b.append(T(c, (678, offset), line, size=12.5, fill='muted'))
    return svg((W, H), ''.join(b), 'A task folder in docs/plans: the pages you read, which stay on this computer, one Markdown document per step, the agents’ files, reviews, command output and evidence')
