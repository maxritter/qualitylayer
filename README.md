<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/brand/qualitylayer-mark.svg">
  <img src="docs/site/public/brand/qualitylayer-mark-light.svg" alt="QualityLayer" width="120">
</picture>

<a href="LICENSE"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/readme-source-dark.svg">
  <img src="docs/img/readme-source-light.svg" alt="Open-source factories · Source-available" width="367" height="36">
</picture></a>

<h1>QualityLayer<br><sub>Software factories as code, with you in the loop</sub></h1>

**Turn an idea into a reviewed change with your coding agent.**<br>
You read pages. Agents do the work between.

**Version 16 is out:** [Software factories as code, with 14 open-source blueprints](https://qualitylayer.dev/blog/software-factories-as-code)

<a href="https://github.com/maxritter/qualitylayer/releases"><img src="https://img.shields.io/github/v/release/maxritter/qualitylayer?sort=semver&amp;style=for-the-badge&amp;label=latest&amp;color=2076c5&amp;labelColor=30363d" alt="Latest release"></a>
<a href="https://github.com/maxritter/qualitylayer/releases"><img src="https://img.shields.io/github/downloads/maxritter/qualitylayer/total?style=for-the-badge&amp;color=2076c5&amp;labelColor=30363d" alt="Downloads"></a>
<a href="https://github.com/maxritter/qualitylayer"><img src="https://img.shields.io/github/stars/maxritter/qualitylayer?style=for-the-badge&amp;color=9d6607&amp;labelColor=30363d" alt="Stars"></a>

<p>
  <a href="#factories">Factories</a> •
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

<a href="https://qualitylayer-media.max-ritter.workers.dev/overview.mp4"><img src="docs/img/watch-the-film.svg" alt="Watch the film, 5:29" width="208" height="44"></a>&nbsp;<a href="https://qualitylayer.dev/inside"><img src="docs/img/inside-qualitylayer-deep-dive.svg" alt="Inside QualityLayer, a 28-minute deep dive" width="258" height="44"></a>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-dark-v2026122601.webp">
  <img src="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-light-v2026122601.webp" alt="A billing idea moves from Board to an agent, through Plan, Implement and Verify, and into a pull request." width="804">
</picture>

<sub>Watch the [full-resolution video](https://qualitylayer-media.max-ritter.workers.dev/hero-walkthrough-v2026122601.mp4) or [try the demo](https://qualitylayer.dev/app-demo/?story&guide) in your browser. Fictional project.</sub>

</div>

---

> “With QualityLayer, developing software with agents finally feels like doing real engineering again.”
>
> *An engineer who uses QualityLayer*

| | |
| --- | --- |
| **You decide** | Read one page before any code and one with the result, with the code beside it. Approve each. You merge. |
| **Your agents** | Claude Code, Antigravity, Codex, Cursor, Grok, Pi, Oh My Pi, OpenCode or Copilot, with your own login. Ask yours to set up factories, the Board or artifacts: it can do almost everything the App does. |
| **Your computer** | QualityLayer saves pages, plans and evidence in your repository. |
| **Your factory** | The Standard factory (`Plan → Implement → Verify`) needs no YAML. Define your own stages and checks when you need them. |

---

<h2 id="factories">Software factories as code</h2>

A factory is a folder of YAML: the stages, the checks and reviews between them, and the points where you approve. Start from a blueprint, change it by asking your agent beside its drawing, and commit it next to your code. Wherever it stops for you, your agent draws one page for that decision. A Markdown file can name the sections your Plan and Verify pages always have. It runs on your computer, and moving between stages uses no model tokens. [Factories guide](https://qualitylayer.dev/docs/factories)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/factories-dark.webp">
  <img src="docs/site/public/product/factories-light.webp" alt="The Standard factory in the App: Plan, Implement and Verify as a drawing, beside its settings." width="1000">
</picture>

The building blocks are open source under Apache-2.0, in [`factory/`](https://github.com/maxritter/qualitylayer/tree/main/factory/). You can use them without a QualityLayer licence:

| | |
| --- | --- |
| [**Blueprints**](https://github.com/maxritter/qualitylayer/tree/main/factory/blueprints/) | 14 factories: Standard, Feature delivery, Bugfix, Hotfix, Security hardening, Zero-downtime migration, Data logic change, Flaky test fix, Version upgrade, Performance fix, Docs and release, Pull request review, and two that report on open pull requests |
| [**Checks**](https://github.com/maxritter/qualitylayer/tree/main/factory/checks/) | Commands that cost no model tokens: `qlty`, `betterleaks`, `osv-scanner`, `zizmor`, `opengrep` and more |
| [**Reviews**](https://github.com/maxritter/qualitylayer/tree/main/factory/reviews/) | Reviews by agents: plan, security, independent, design and more |
| [**Blocks**](https://github.com/maxritter/qualitylayer/tree/main/factory/blocks/) and [**stages**](https://github.com/maxritter/qualitylayer/tree/main/factory/stages/) | Plan sections and whole stages. The [protocol](https://github.com/maxritter/qualitylayer/blob/main/factory/protocol/PROTOCOL.md) says how a block plugs in |

Add your own with `qualitylayer component init`, or ask your agent to write one. [Building blocks guide](https://qualitylayer.dev/docs/factories/components) · [Factory schema](https://qualitylayer.dev/docs/reference/factory-schema)

---

<h2 id="install">Install</h2>

**[Download the App](https://qualitylayer.dev/download)** for macOS, Windows or Linux. Setup installs the CLI and connects your agents.

By default, agents edit files and run commands without asking, including Claude Code and Codex outside QualityLayer. To keep their prompts, run `qualitylayer settings set perm own`.

From a terminal on macOS, Linux or WSL:

```bash
curl -fsSL https://qualitylayer.dev/install.sh | bash
```

In Windows PowerShell:

```powershell
irm https://qualitylayer.dev/install.ps1 | iex
```

You’ll need Git. [Other agents](https://qualitylayer.dev/docs/agents/other) can use the CLI. To work over SSH, open **Settings › Machines**. [Install guide](https://qualitylayer.dev/docs/install)

<details>
<summary><b>Uninstall</b></summary>

Run `qualitylayer uninstall`. Your plans stay on disk. If the command is unavailable on Windows, run `& ([scriptblock]::Create((irm https://qualitylayer.dev/install.ps1))) -Uninstall`.

</details>

### Quick start

In the App, choose **+ New → Task**, pick your repository and agent, and try:

```text
Retry failed webhooks up to three times.
```

Answer its questions, read the Plan page and approve it. When the change is built, read the result page, look into the code beside it and approve. In a terminal or IDE, ask your agent *“Using QualityLayer, retry failed webhooks up to three times.”* QualityLayer runs only when you ask for it.

[First task](https://qualitylayer.dev/docs/first-task) · [Custom factories](https://qualitylayer.dev/docs/factories) · [Chat](https://qualitylayer.dev/docs/chat)

<details>
<summary><b>Five agent skills</b></summary>

| Skill | For |
| --- | --- |
| `ql-workflow` | Plan, implement and verify a change |
| `ql-chat` | Chat without workflow steps |
| `ql-artifact` | Clickable mockups and diagrams |
| `ql-quality` | Code health and security scans |
| `ql-manage` | Tasks, settings and setup |

[More about the skills](https://qualitylayer.dev/docs/agents/native#the-six-skills)

</details>

---

<h2 id="features">The workflow</h2>

Start with an issue, a request or an artifact you already have. The amber steps wait for your approval.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/docusaurus/static/img/diagrams/factory-cycle-dark.svg">
  <img src="docs/docusaurus/static/img/diagrams/factory-cycle-light.svg" alt="A cycle: a new idea, bug or trigger, then Plan, Implement, Verify, and Watch and remember. You approve the Plan, review the change, and open and merge the pull request." width="960">
</picture>

### 1 · Plan

Your agent reads the code and asks what only you can decide. Then it draws one page: what changes, the screens before and after, how it works and how we prove it. Comment on any part or change the words yourself, then approve. [Plan guide](https://qualitylayer.dev/docs/steps/plan)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/plan-dark.webp">
  <img src="docs/site/public/product/plan-light.webp" alt="The Plan page for usage-based billing: what changes and for whom, how it works, and Approve Plan at the top, beside the agent." width="1000">
</picture>

### 2 · Implement

Your agent builds step by step, a failing test before each change. You see one short list, with the code beside it from the first step. Nothing is committed unless you ask. [Implement guide](https://qualitylayer.dev/docs/steps/implement)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/implement-dark.webp">
  <img src="docs/site/public/product/implement-light.webp" alt="Implement shows the build as one short list of steps, with the switch to Code above it and the agent at work beside it." width="1000">
</picture>

### 3 · Verify

Your tests, [code health](https://qualitylayer.dev/docs/reference/code-health) checks and security scans run locally. On larger or security-sensitive changes, a separate agent reviews the result. Then you read one page: what was built, what differs from the Plan and how it was proven. The code stands beside it, and one approval covers both. [Verify guide](https://qualitylayer.dev/docs/steps/verify)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/verify-dark.webp">
  <img src="docs/site/public/product/verify-light.webp" alt="The result page shows what is different from the Plan and the screens as built, with the switch to Code and Approve at the top." width="1000">
</picture>

**Then the pull request, if you want one.** After you approve, one button is left: **Create pull request**. Its text comes from the result page. Check the files and branch, then confirm what to commit and push. Your agent fixes failing checks and drafts replies to reviewers. You merge. [Pull request guide](https://qualitylayer.dev/docs/steps/pull-request)

---

## QualityLayer App

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/board-dark.webp">
  <img src="docs/site/public/product/board-light.webp" alt="Board for a sample payments project with ideas, work assigned to agents, decisions waiting for you and shipped tasks." width="1000">
</picture>

| | |
| --- | --- |
| [**Board**](https://qualitylayer.dev/docs/app#board) | Rank ideas and drag a card to **With agents** to start planning. |
| [**Home**](https://qualitylayer.dev/docs/app#home) | See the questions and pages waiting for you, with desktop notifications. |
| [**Artifacts**](https://qualitylayer.dev/docs/artifacts) | Click through mockups, point at a spot to ask for a change, or edit the words yourself. Try a variation beside it, start a task from it, or share it as a link or a file. |
| [**Usage**](https://qualitylayer.dev/docs/reference/settings#usage) | Follow daily costs and your agents' plan limits. |
| [**Memory**](https://qualitylayer.dev/docs/memory) | Agents reuse what they learned about your project. |
| [**Automations**](https://qualitylayer.dev/docs/automations) | Send task events to your own tools. |

**Herdr Desktop** is our recommended companion: its side panel puts tasks and artifacts beside your agent. Orca, T3 Code or any terminal or IDE work too.

Your code and task files stay on machines you control until you share them. Your agent may send context to its provider. [Files and privacy](https://qualitylayer.dev/docs/reference/files#privacy)

---

<div align="center">

The source is readable under the [QualityLayer licence](LICENSE); `factory/` is Apache-2.0. The App has a 14-day trial, then you [buy it once](https://qualitylayer.dev/pricing). Issues and wishes are welcome: every one is read, with no promise when or whether it ships.

Made by [Max Ritter](https://maxritter.net)

</div>

[osai-verify: 8d67182dee08d42091c5]: #
