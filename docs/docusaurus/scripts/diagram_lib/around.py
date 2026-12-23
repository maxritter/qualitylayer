"""Other agents, and the first task from start to merge."""
from .primitives import T, Theme, arrow, card, curve, diamond, node, svg


def agents_other_ill(c: Theme) -> str:
    W, H = 1000, 250
    b = [
        node(c, (0, 60, 250, 130), 'Another coding agent', ['Any agent that can run', 'shell commands'], col='cardline'),
        curve(c, (252, 100), (330, 60), col='line'),
        curve(c, (252, 150), (330, 190), col='line'),
        node(c, (332, 20, 300, 80), 'The command line', ['qualitylayer on the agent’s PATH', 'The App sets this up for you'], col='blue', fill='bluef'),
        node(c, (332, 150, 300, 80), 'One prompt from the App', ['+ New, then In my own agent', 'copies the prompt for your agent'], col='blue', fill='bluef'),
        curve(c, (634, 60), (700, 120), col='blue'),
        curve(c, (634, 190), (700, 130), col='blue'),
        node(c, (702, 70, 298, 110), 'The same steps', ['It asks for the next step and records', 'the checks. You decide in the App.'], col='amber', fill='amberf'),
    ]
    return svg((W, H), ''.join(b), 'Connecting another coding agent: any agent that runs shell commands needs the qualitylayer command on its path and one prompt from the App; then it follows the same steps and you decide in the App')


def agents_mix_ill(c: Theme) -> str:
    W, H = 1000, 110
    b = [
        node(c, (0, 0, 235, H), 'Plan with Claude Code', ['Asks you, reads the code,', 'draws the Plan'], col='blue', fill='bluef'),
        arrow(c, (237, H / 2), (273, H / 2)),
        node(c, (275, 0, 190, H), 'You approve', ['the Plan in the App'], col='amber', fill='amberf'),
        arrow(c, (467, H / 2), (503, H / 2)),
        node(c, (505, 0, 235, H), 'Build with your agent', ['Another agent, for example', 'one on a local model'], col='blue', fill='bluef'),
        arrow(c, (742, H / 2), (778, H / 2)),
        node(c, (780, 0, 220, H), 'Same checks', ['QualityLayer runs them,', 'then you approve', 'the finished change'], col='violet', fill='violetf'),
    ]
    return svg((W, H), ''.join(b), 'Plan with Claude Code, approve the Plan in the App, build with another agent such as one on a local model, then QualityLayer runs the same checks and you approve the finished change')


def firsttask_ill(c: Theme) -> str:
    """The first task left to right: three moves in Plan, the agents' Implement and Verify, then the merge."""
    w, gap, y, h = 134, 18, 44, 156
    W, H = 6 * w + 5 * gap, 240
    moves = [('amber', 'You', 'Describe', ['the change'], False),
             ('amber', 'You', 'Answer', ['the questions'], False),
             ('amber', 'You', 'Read', ['the Plan page', 'and approve'], True),
             ('blue', 'Agents', 'Implement', ['build it', 'test first'], False),
             ('violet', 'Agents, you', 'Verify', ['agents check,', 'you read', 'and approve'], True),
             ('blue', 'You', 'Merge', ['the pull', 'request'], False)]
    fills = {'amber': 'amberf', 'blue': 'bluef', 'violet': 'violetf'}
    b = []
    for name, col, first, last in [('Plan', 'amber', 0, 2), ('Implement', 'blue', 3, 3), ('Verify', 'violet', 4, 4), ('Pull request', 'blue', 5, 5)]:
        x1, x2 = first * (w + gap), last * (w + gap) + w
        b.append(f'<line x1="{x1}" y1="26" x2="{x2}" y2="26" stroke="{c[col]}" stroke-width="3" stroke-linecap="round"/>')
        b.append(T(c, ((x1 + x2) / 2, 16), name, size=16, fill=col, weight=700, anchor='middle'))
    for i, (col, who, title, lines, gate) in enumerate(moves):
        x = i * (w + gap)
        b.append(card(c, (x, y, w, h), stroke=col, fill=fills[col], sw=2))
        b.append(T(c, (x + 16, y + 30), who, size=14, fill=col, weight=700))
        if gate:
            b.append(diamond(c, (x + w - 17, y + 25), 7))
        b.append(T(c, (x + 16, y + 66), title, size=19, fill='text', weight=700))
        for k, line in enumerate(lines):
            b.append(T(c, (x + 16, y + 94 + k * 21), line, size=15, fill='muted'))
        if i < 5:
            b.append(arrow(c, (x + w + 3, y + h / 2), (x + w + gap - 3, y + h / 2)))
    ly = H - 8
    b.append(diamond(c, (8, ly - 5), 6))
    b.append(T(c, (24, ly), 'Your approval', size=15, fill='muted'))
    return svg((W, H), ''.join(b), 'Your first task: in Plan you describe the change, answer the questions, then read and approve one page; agents implement it test first; in Verify agents check it, then you read a second page and approve; you merge the pull request')
