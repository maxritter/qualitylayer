<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/brand/qualitylayer-mark.svg">
  <img src="docs/site/public/brand/qualitylayer-mark-light.svg" alt="QualityLayer" width="120">
</picture>

<h1>QualityLayer<br><sub>The software factory with you in the loop</sub></h1>

**Plan, implement and verify software with your favorite coding agents.**<br>
Use the App, browser, terminal, IDE or agent app.

<a href="https://github.com/maxritter/qualitylayer/releases"><img src="https://img.shields.io/github/v/release/maxritter/qualitylayer?sort=semver&amp;style=for-the-badge&amp;label=latest&amp;color=2076c5&amp;labelColor=30363d" alt="Latest release"></a>
<a href="https://github.com/maxritter/qualitylayer/releases"><img src="https://img.shields.io/github/downloads/maxritter/qualitylayer/total?style=for-the-badge&amp;color=2076c5&amp;labelColor=30363d" alt="Downloads"></a>
<a href="https://github.com/maxritter/qualitylayer"><img src="https://img.shields.io/github/stars/maxritter/qualitylayer?style=for-the-badge&amp;color=9d6607&amp;labelColor=30363d" alt="Stars"></a>

<p>
  <a href="#install">Install</a> •
  <a href="#features">Workflow</a> •
  <a href="https://qualitylayer.dev/docs/">Docs</a> •
  <a href="https://qualitylayer.dev">Website</a> •
  <a href="https://qualitylayer.dev/docs/changelog">Changelog</a> •
  <a href="https://github.com/maxritter/qualitylayer/issues">Issues</a>
</p>

<p>
  <a href="https://qualitylayer.dev/download"><b>Download the App</b></a>&nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/os-marks-dark.svg">
    <img src="docs/img/os-marks-light.svg" alt="macOS, Windows and Linux" height="18" align="absmiddle">
  </picture>
</p>

<a href="https://qualitylayer-media.max-ritter.workers.dev/overview.mp4"><img src="docs/img/watch-the-film.svg" alt="Watch the film, 4:47" width="208" height="44"></a>&nbsp;<a href="https://qualitylayer.dev/inside"><img src="docs/img/inside-qualitylayer-deep-dive.svg" alt="Inside QualityLayer, a 26-minute deep dive" width="258" height="44"></a>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-dark-v2026121701.webp">
  <img src="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-light-v2026121701.webp" alt="The QualityLayer App walking through a fictional usage-based billing change: you answer questions, approve the Plan, and review the built change." width="804">
</picture>

<sub>Watch the [full-resolution video](https://qualitylayer-media.max-ritter.workers.dev/hero-walkthrough-v2026111301.mp4) or [try the demo](https://qualitylayer.dev/app-demo/?story&guide) in your browser. Fictional project.</sub>

</div>

---

> “With QualityLayer, developing software with agents finally feels like doing real engineering again.”
>
> *An engineer who uses QualityLayer*

| | |
| --- | --- |
| **Your own agents** | Claude Code, Antigravity, Codex, Cursor, Grok, Pi, Oh My Pi, OpenCode, Copilot — using your existing login or API key. |
| **Visual planning** | Review `plan.md`, HTML mockups and Mermaid diagrams before any code changes. |
| **Deterministic checks** | Zero-token `ql verify` runs tests, lint, security scans and code health across your live diff — no auto-commits. |
| **Inbox-first App** | Uncapped terminal dock, **Needs you** beacon, visual Before/After compare, usage tracking and Jira sync. |

---

<h2 id="install">Install</h2>

**[Download the App](https://qualitylayer.dev/download)** (macOS, Windows, Linux) — Setup installs the `qualitylayer` CLI and connects your agents. For servers, WSL or containers:

```bash
curl -fsSL https://qualitylayer.dev/install.sh | bash      # macOS, Linux, WSL
irm https://qualitylayer.dev/install.ps1 | iex             # Windows PowerShell
```

Requires Git and a signed-in coding agent ([other agents](https://qualitylayer.dev/docs/agents/other) use the CLI). Add SSH machines in **Settings › Machines**. [Install guide](https://qualitylayer.dev/docs/install)

<details>
<summary><b>Uninstall &amp; Pilot Shell 11</b></summary>

- **Uninstall:** `qualitylayer uninstall` (plans stay). Windows fallback: `& ([scriptblock]::Create((irm https://qualitylayer.dev/install.ps1))) -Uninstall`
- **Pilot Shell 11:** Run `pilot update` or download the App. Existing licences work with both. [Migration guide](https://qualitylayer.dev/docs/moving-from-pilot-shell)

</details>

### Quick start

In the App or browser, choose **+ New**, then **Task** (Feature or Bugfix), **Chat** or **Review**. Pick your repository and agent, and describe what you need:

```text
Plan retries for failed webhooks and stop after a few tries.
```

1. Answer questions in the App or your agent's chat (first answer wins).
2. Approve the Plan (or pick **Verify only** / **Autonomous** cadence in Settings › Workflow). Your agent builds and checks the change without wait loops or auto-commits.
3. Review the diff and visual compare (**Before / Split / Side-by-Side / After**), pin annotations, and approve.

Prefer your own terminal, IDE or agent workspace? Say: *“Using QualityLayer, plan retries for failed webhooks.”* QualityLayer runs only when you ask for it. **Herdr Desktop** is the recommended companion: its mod system runs QualityLayer's side panel beside your agent with active tasks, per-project artifacts, the tasks board and project memory. QualityLayer also works in Orca, T3 Code or any other terminal or IDE. [First task](https://qualitylayer.dev/docs/first-task) · [Chat](https://qualitylayer.dev/docs/chat) · [Review](https://qualitylayer.dev/docs/steps/verify#review-only)

<details>
<summary><b>Five agent skills</b></summary>

| Skill | For |
| --- | --- |
| `ql-workflow` | Plan, implement and verify a change |
| `ql-chat` | Free-form chat without workflow steps |
| `ql-artifact` | Interactive HTML mockups and diagrams |
| `ql-quality` | Code health and security scans |
| `ql-manage` | Tasks, settings and setup |

[More about the skills](https://qualitylayer.dev/docs/agents/native#the-six-skills)

</details>

---

<h2 id="features">The workflow</h2>

**Plan** *(you approve)* → **Implement** *(test first)* → **Verify** *(checks + review, you approve)* → **Pull request** *(you merge)*

### 1 · Plan

Your agent reads the code, asks only what you must decide, and writes a visual folder (`plan.md`, `.html` mockups, `.mmd` diagrams). [Plan guide](https://qualitylayer.dev/docs/steps/plan)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/plan-dark.webp">
  <img src="docs/site/public/product/plan-light.webp" alt="The Plan in the App: a billing decision with its diagram and a recommended choice, beside Claude Code. Fictional project." width="1000">
</picture>

### 2 · Implement

Your agent works through an icon-first checklist test first. QualityLayer never auto-commits — you keep full control of Git. [Implement guide](https://qualitylayer.dev/docs/steps/implement)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/implement-dark.webp">
  <img src="docs/site/public/product/implement-light.webp" alt="Implement in the App: an icon-first build checklist with finished items done, beside the session writing the next failing test. Fictional project." width="1000">
</picture>

### 3 · Verify

Zero-token `ql verify` runs repo checks, [code health](https://qualitylayer.dev/docs/reference/code-health), and optional diff-scoped security scans (Betterleaks, OSV, zizmor, OpenGrep) across committed, working-tree and untracked changes, with optional independent review. Compare screens (**Before / Split / Side-by-Side / After**), pin annotations, and approve. [Verify guide](https://qualitylayer.dev/docs/steps/verify)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/verify-dark.webp">
  <img src="docs/site/public/product/verify-light.webp" alt="Verify in the App: the summary, change groups with viewed progress, visual Before/After compare, and final approval for the billing change. Fictional project." width="1000">
</picture>

**Pull request:** Your agent handles failing checks and routine review threads; you merge. [Pull request guide](https://qualitylayer.dev/docs/steps/pull-request)

---

## QualityLayer App

<picture>
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/site/public/product/board-phone-dark.webp">
  <source media="(max-width: 640px)" srcset="docs/site/public/product/board-phone-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/board-dark.webp">
  <img src="docs/site/public/product/board-light.webp" alt="Board for a sample payments project with ideas, work assigned to agents, decisions waiting for you and shipped tasks. On phones, the invoice idea with feedback and its planning agent." width="1000">
</picture>

| In the App | |
| --- | --- |
| **[Board](https://qualitylayer.dev/docs/app#board)** | Group feedback into ideas, rank them and drag a card to **With agents** to start planning. [Try Board](https://qualitylayer.dev/app-demo/#/board/pay) |
| **Inbox &amp; beacon** | Top-bar amber beacon, inline **Needs you** banner and confirmed-only OS notifications. |
| **Uncapped terminal** | Conversation and embedded terminal with **Expand / Restore**. Choose from 56 themes or import your own. |
| **Visual artifacts** | Clickable mockups, Mermaid diagrams, 4-mode compare and click-to-pin annotations. [Artifacts](https://qualitylayer.dev/docs/artifacts) |
| **Usage &amp; Jira** | Plan limits (Claude Code, Antigravity, Codex, Copilot), daily cost and one-click Jira sync. [Settings](https://qualitylayer.dev/docs/reference/settings) |
| **Memory &amp; sharing** | Local [project lessons](https://qualitylayer.dev/docs/memory) and encrypted team sharing. [Automations](https://qualitylayer.dev/docs/automations) |

Everything stays on machines you control; your coding agent uses its own provider. [The App](https://qualitylayer.dev/docs/app) · [Files &amp; privacy](https://qualitylayer.dev/docs/reference/files#privacy)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/artifact-dark.webp">
  <img src="docs/site/public/product/artifact-light.webp" alt="A backend request diagram in QualityLayer’s artifact viewer. Fictional project." width="1000">
</picture>

---

<div align="center">

**Quality by design.** The software factory with you in the loop.

Made by [Max Ritter](https://maxritter.net) · [License](LICENSE)

</div>

[osai-verify: 8d67182dee08d42091c5]: #
