<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/brand/qualitylayer-mark.svg">
  <img src="docs/site/public/brand/qualitylayer-mark-light.svg" alt="QualityLayer" width="120">
</picture>

<h1>QualityLayer<br><sub>The software factory with you in the loop</sub></h1>

**Plan, implement and verify software with your favorite coding agents.**<br>
Work side by side in the App or browser, or in your own agent: terminal, IDE or agent app.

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
  <source media="(prefers-color-scheme: dark)" srcset="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-dark-v2026112301.webp">
  <img src="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-light-v2026112301.webp" alt="The QualityLayer App walking through a fictional usage-based billing change: you answer questions, approve the Plan, and review the built change." width="804">
</picture>

<sub>Watch the [full-resolution video](https://qualitylayer-media.max-ritter.workers.dev/hero-walkthrough-v2026111301.mp4) or [try the demo](https://qualitylayer.dev/app-demo/?story&guide) in your browser. Fictional project.</sub>

</div>

---

## Why QualityLayer

> “With QualityLayer, developing software with agents finally feels like doing real engineering again.”
>
> *An engineer who uses QualityLayer*

| You get | How it works |
| --- | --- |
| **Your own agent and plan** | Use Claude Code, Codex, Cursor and more with your existing login or API key. |
| **A design you can review** | Ask your agent about diagrams and clickable screens, then approve the Plan before code changes. |
| **Small, tested changes** | Your agent writes tests before code and hands independent parts to other agents when useful. |
| **An independent check** | With independent review on, a separate agent checks the running change against your request before you review it. |
| **Your own requirements** | Add checks, tools or skills to any step. Your agent records what ran, what did not, and why. [Step checks](https://qualitylayer.dev/docs/reference/settings#step-checks). |
| **Your own automations** | Send task events to a URL or a command, and read or start tasks from a script. [Automations](https://qualitylayer.dev/docs/automations). |
| **Visible decisions and effort** | Read decisions and results in your repository; see time, model usage value and cost estimates in the App. |

---

<h2 id="install">Getting started</h2>

### Prerequisites

- **A coding agent**, installed and signed in with your subscription or API key: Claude Code, Codex, Cursor, Grok, Antigravity, Pi, OpenCode or GitHub Copilot. [Other agents](https://qualitylayer.dev/docs/agents/other) connect through the CLI.
- **Git** and a repository.

### Installation

**[Download the App](https://qualitylayer.dev/download)** and open it. Setup automatically installs the `qualitylayer` command ([commands](https://qualitylayer.dev/docs/reference/commands)) and connects your agents. On a server, in WSL or in a container:

```bash
curl -fsSL https://qualitylayer.dev/install.sh | bash      # macOS, Linux, WSL
irm https://qualitylayer.dev/install.ps1 | iex             # Windows PowerShell
```

The App updates itself; without it, run `qualitylayer update`. To work on a Linux or macOS machine you reach over ssh, add it under **Settings › Machines**: the App installs QualityLayer there and lets you set up its agents and projects. [Installation guide](https://qualitylayer.dev/docs/install).

<details>
<summary><b>Uninstalling</b></summary>

`qualitylayer uninstall` undoes what the installer changed; your plans stay. On Windows, even when the App is gone:

```powershell
& ([scriptblock]::Create((irm https://qualitylayer.dev/install.ps1))) -Uninstall
```

</details>

<details>
<summary><b>Coming from Pilot Shell 11</b></summary>

Run `pilot update` or download the App. An active Pilot Shell licence works with both products; older purchases may need help moving over. [Migration and memory import](https://qualitylayer.dev/docs/moving-from-pilot-shell).

</details>

### First steps

In the App or browser, choose **+**, then **Task** (Feature or Bugfix), **Chat** or **Review**. Pick your repository and agent, and describe what you need:

```text
Plan retries for failed webhooks and stop after a few tries.
```

1. Answer questions and ask your agent to revise the Plan — in the App or directly in your agent's chat (first answer wins).
2. Approve the Plan (or pick **Verify only** / **Autonomous** cadence in Settings › Workflow). Your agent builds and checks the change without wait loops or auto-commits.
3. Review the code, compare screens (**Before / Split / Side-by-Side / After**) with click-to-pin annotations, then approve. Sync decisions and release notes to a linked Jira ticket in one click.

Prefer your terminal, IDE or agent app? Choose **In my own agent**, or ask there: “Using QualityLayer, plan retries for failed webhooks.” Other agents use the CLI ([supported agents](https://qualitylayer.dev/docs/agents/native)). **Chat** skips the workflow steps ([Chat guide](https://qualitylayer.dev/docs/chat)). **Review** checks a pull request or branch that already exists ([Review guide](https://qualitylayer.dev/docs/steps/verify#review-only)). QualityLayer runs only when you ask for it. [Your first task](https://qualitylayer.dev/docs/first-task).

### Skills your agent gets

Setup adds these skills. Ask in plain words, in any language.

| Skill | For | You say |
| --- | --- | --- |
| `ql-workflow` | Plan, implement and verify a change | “Using QualityLayer, add rate limits to the export API.” |
| `ql-chat` | Chat without workflow steps | “Using QualityLayer, chat about the billing refactor.” |
| `ql-artifact` | Designs, diagrams and pages | “Open the settings design in my browser.” |
| `ql-quality` | Code health and security scans | “Scan this repository for leaked secrets.” |
| `ql-manage` | Tasks, settings and setup | “Show my open tasks.” |

[More about the skills](https://qualitylayer.dev/docs/agents/native#the-six-skills)

---

<h2 id="features">The workflow</h2>

Three steps, configurable approval cadence (**Plan + Verify** by default, or **Verify only** / **Autonomous**). Both the App and your agent's chat accept answers and approvals interchangeably; each step is one page in the App and one Markdown file in your repository, and existing plans start at Plan.

```text
             You ask
                ▼
             [ Plan ]         questions, diagrams, screens
                ▼
    ══ You approve the Plan ══
                ▼
          [ Implement ] ◀───────────────────────────────────────┐
                ▼                                               │
            [ Checks ]        tests, types, lint, scans         │
                ▼                                               │ fix
      [ Independent review ]  security, design, second opinion  │
                ├── a point fails ──────────────────────────────┤
                ▼ every point passes                            │
   ══ You review and approve ══                                 │
                ▼                                               │
         [ Pull request ] ── a check fails ─────────────────────┘
                ▼
            You merge
```

### 1 · Plan, approved by you

Your agent reads the code, asks what only you can answer and writes a flexible visual Plan folder (`plan.md`, raw `.html` mockups and `.mmd` diagrams — no rigid schema rejections). Compare revisions after feedback. Bugs are reproduced and diagnosed here. [Plan guide](https://qualitylayer.dev/docs/steps/plan)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/plan-dark.webp">
  <img src="docs/site/public/product/plan-light.webp" alt="The Plan in the App: a billing decision with its diagram and a recommended choice, beside Claude Code. Fictional project." width="1000">
</picture>

### 2 · Implement, by your agents

Your agent builds the approved Plan test first and delegates independent work when useful. QualityLayer never auto-commits — you keep full control of Git while Verify and Review read `git diff <base>...HEAD`, your working tree and untracked files. [Implement guide](https://qualitylayer.dev/docs/steps/implement)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/implement-dark.webp">
  <img src="docs/site/public/product/implement-light.webp" alt="The build board in the App: slices with dependencies and task cards, finished slices done, beside the session writing the next failing test. Fictional project." width="1000">
</picture>

### 3 · Verify, then approved by you

Deterministic `ql verify` runs your project checks, diff-scoped security scans (Betterleaks, OSV-Scanner, zizmor, OpenGrep), [code health](https://qualitylayer.dev/docs/reference/code-health) (Qlty, plus optional Sonar or `tla-ts`) with zero model tokens; then an independent reviewer checks every point. Review the code, compare screens (**Before / Split / Side-by-Side / After**) and pin annotations directly on built screens. [Verify guide](https://qualitylayer.dev/docs/steps/verify)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/verify-dark.webp">
  <img src="docs/site/public/product/verify-light.webp" alt="Verify in the App: the summary, ordered slice stack with viewed progress, and final approval for the billing change. Fictional project." width="1000">
</picture>

**Then the pull request.** Your agent fixes failing checks and routine review threads from people who can write to the repository; others wait for you. The task stays open until you merge. [Pull request guide](https://qualitylayer.dev/docs/steps/pull-request)

## QualityLayer App

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/home-dark.webp">
  <img src="docs/site/public/product/home-light.webp" alt="Home in the App: the tasks that need you and the ones running, with their steps. Fictional project." width="1000">
</picture>

| In the App | What you can do |
| --- | --- |
| **Inbox-first workspace** | Top-bar amber beacon, inline **Needs you** banner and confirmed-only OS notifications (click to focus) show what waits on you without noise. |
| **Conversation and uncapped terminal** | Switch between Conversation and an uncapped embedded terminal with one-click **Expand / Restore**, beside your task or artifact. |
| **Visual compare and artifacts** | Inspect HTML mockups and Mermaid diagrams with **Before / Split / Side-by-Side / After** compare and click-to-pin annotations. [Artifacts guide](https://qualitylayer.dev/docs/artifacts). |
| **Deterministic checks and review** | Run 0-token `ql verify` across committed, working-tree and untracked changes, review diffs and ask your agent about any line. |
| **Agent controls, usage and Jira** | Switch agents, choose model, effort and permissions; track plan limits and daily costs in the App or macOS menu bar, and sync with Jira. [Settings](https://qualitylayer.dev/docs/reference/settings). |
| **Local memory and team sharing** | Reuse [project lessons](https://qualitylayer.dev/docs/memory) locally or over Git, and share encrypted Plans and Reviews with teammates. |

QualityLayer keeps tasks, Chats, artifacts and memories on machines you control. Your coding agent uses its own provider. [Files and privacy](https://qualitylayer.dev/docs/reference/files#privacy).

[Read about the App](https://qualitylayer.dev/docs/app)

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
