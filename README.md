<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/brand/qualitylayer-mark.svg">
  <img src="docs/site/public/brand/qualitylayer-mark-light.svg" alt="QualityLayer" width="120">
</picture>

<h1>QualityLayer<br><sub>The software factory with you in the loop</sub></h1>

**Turn an idea into a reviewed change with your coding agent.**<br>
Approve the plan, let your agent build it, then review the result.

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

<a href="https://qualitylayer-media.max-ritter.workers.dev/overview.mp4"><img src="docs/img/watch-the-film.svg" alt="Watch the film, 4:47" width="208" height="44"></a>&nbsp;<a href="https://qualitylayer.dev/inside"><img src="docs/img/inside-qualitylayer-deep-dive.svg" alt="Inside QualityLayer, a 26-minute deep dive" width="258" height="44"></a>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-dark-v2026121702.webp">
  <img src="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-light-v2026121702.webp" alt="A billing idea moves from Board to an agent, through Plan, Implement and Verify, and into a pull request." width="804">
</picture>

<sub>Watch the [full-resolution video](https://qualitylayer-media.max-ritter.workers.dev/hero-walkthrough-v2026111301.mp4) or [try the demo](https://qualitylayer.dev/app-demo/?story&guide) in your browser. Fictional project.</sub>

</div>

---

> “With QualityLayer, developing software with agents finally feels like doing real engineering again.”
>
> *An engineer who uses QualityLayer*

| | |
| --- | --- |
| **Your agents** | Claude Code, Antigravity, Codex, Cursor, Grok, Pi, Oh My Pi, OpenCode or Copilot, with your own login. No hosted runner fee. |
| **Factories as code** | Start with Standard (`Plan → Implement → Verify`) or one of 11 blueprints, then shape stages and gates in Git-shared YAML. |
| **Building blocks** | Snap open-source checks, reviews and Plan sections from [`factory/`](https://github.com/maxritter/qualitylayer/tree/dev/factory/) into any stage. |
| **You decide** | Approve the Plan, review the result, merge. Board and Home show what needs you. |

---

<h2 id="factories">Software factories as code</h2>

A factory is a folder of YAML: stages, the agents that run them, the checks and reviews between them, and the gates where you approve. Pick a blueprint, add building blocks like Lego, and commit it next to your code. [Factories guide](https://qualitylayer.dev/docs/factories)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/factories-dark.webp">
  <img src="docs/site/public/product/factories-light.webp" alt="Factory Studio with the Standard blueprint's stages, workers and building blocks." width="1000">
</picture>

| Open source in [`factory/`](https://github.com/maxritter/qualitylayer/tree/dev/factory/) (Apache-2.0) | |
| --- | --- |
| [**Blueprints**](https://github.com/maxritter/qualitylayer/tree/dev/factory/blueprints/) | 9 factories: Standard, Delivery, Hotfix, Security hardening, Zero-downtime migration, CI flake healer, PR review, Docs and release, PR watcher |
| [**Blocks**](https://github.com/maxritter/qualitylayer/tree/dev/factory/blocks/) | Plan sections, build and verify steps |
| [**Checks**](https://github.com/maxritter/qualitylayer/tree/dev/factory/checks/) | Zero-token checks: `qlty`, `betterleaks`, `osv-scanner`, `zizmor`, `opengrep` and more |
| [**Reviews**](https://github.com/maxritter/qualitylayer/tree/dev/factory/reviews/) | Agent reviews: plan, security, independent, design and more |
| [**Stages**](https://github.com/maxritter/qualitylayer/tree/dev/factory/stages/) | Reusable stages to copy into your factory |
| [**Protocol**](https://github.com/maxritter/qualitylayer/blob/dev/factory/protocol/PROTOCOL.md) | How a block plugs in, renders and reports |

Add your own with `qualitylayer component init`, or ask your agent to write one. [Building blocks guide](https://qualitylayer.dev/docs/factories/components)

---

<h2 id="install">Install</h2>

**[Download the App](https://qualitylayer.dev/download)** for macOS, Windows or Linux. Setup installs the CLI and connects your agents. Or install from a terminal:

```bash
curl -fsSL https://qualitylayer.dev/install.sh | bash      # macOS, Linux, WSL
irm https://qualitylayer.dev/install.ps1 | iex             # Windows PowerShell
```

You’ll need Git. [Other agents](https://qualitylayer.dev/docs/agents/other) can use the CLI. To work over SSH, open **Settings › Machines**. [Install guide](https://qualitylayer.dev/docs/install)

<details>
<summary><b>Uninstall &amp; Pilot Shell 11</b></summary>

- **Uninstall** with `qualitylayer uninstall`. Your plans stay on disk. If the command is unavailable on Windows, run `& ([scriptblock]::Create((irm https://qualitylayer.dev/install.ps1))) -Uninstall`.
- **Pilot Shell 11** users can run `pilot update` or download the App. Your licence works with both. [Migration guide](https://qualitylayer.dev/docs/moving-from-pilot-shell)

</details>

### Quick start

In the App, choose **+ New → Task**, pick your repository and agent, and try:

```text
Retry failed webhooks up to three times.
```

Answer its questions, approve the plan, then review the diff and screenshots. In a terminal or IDE, ask your agent *“Using QualityLayer, retry failed webhooks up to three times.”* QualityLayer runs only when you ask for it.

[First task](https://qualitylayer.dev/docs/first-task) · [Custom factories](https://qualitylayer.dev/docs/factories) · [Chat](https://qualitylayer.dev/docs/chat)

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

<h2 id="architecture">Architecture</h2>

Everything runs on your machine: your agents, a zero-token engine, and factories and blocks in Git. [Factory schema](https://qualitylayer.dev/docs/reference/factory-schema) · [Component protocol](https://qualitylayer.dev/docs/reference/component-protocol)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/docusaurus/static/img/diagrams/factory-stack-dark.svg">
  <img src="docs/docusaurus/static/img/diagrams/factory-stack-light.svg" alt="Six-layer local-first factory stack from open-source YAML and building blocks at layer 00 to triggers and access at layer 05." width="960">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/docusaurus/static/img/diagrams/factory-blueprint-dark.svg">
  <img src="docs/docusaurus/static/img/diagrams/factory-blueprint-light.svg" alt="Blueprint showing Plan, Implement, Checks, parallel Reviews, Verify, and a separate pull request gate." width="960">
</picture>

<h2 id="features">The workflow</h2>

The Standard factory runs **Plan** → **Implement** → **Verify** → **Pull request**, with you at three gates.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/docusaurus/static/img/diagrams/factory-cycle-dark.svg">
  <img src="docs/docusaurus/static/img/diagrams/factory-cycle-light.svg" alt="Your local software factory cycle with three human gates: approving the Plan, reviewing proof, and approving the pull request." width="960">
</picture>

### 1 · Plan

Your agent reads the code and asks what only you can decide. Review the Plan, its diagrams and mockups, then approve. [Plan guide](https://qualitylayer.dev/docs/steps/plan)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/plan-dark.webp">
  <img src="docs/site/public/product/plan-light.webp" alt="Claude Code presents a billing decision, a diagram and a recommendation." width="1000">
</picture>

### 2 · Implement

Your agent writes tests first and builds in slices. QualityLayer never commits on its own. [Implement guide](https://qualitylayer.dev/docs/steps/implement)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/implement-dark.webp">
  <img src="docs/site/public/product/implement-light.webp" alt="The implementation slices beside the agent writing the next test." width="1000">
</picture>

### 3 · Verify

`ql verify` runs your checks, [code health](https://qualitylayer.dev/docs/reference/code-health) and security scans with zero model tokens. Approve the change, then confirm **Create pull request** separately. [Verify guide](https://qualitylayer.dev/docs/steps/verify)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/verify-dark.webp">
  <img src="docs/site/public/product/verify-light.webp" alt="Verify shows the changed files, review progress and approval controls." width="1000">
</picture>

**Pull request** · Your agent fixes failing checks and answers routine review comments. You merge. [Pull request guide](https://qualitylayer.dev/docs/steps/pull-request)

---

## QualityLayer App

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/board-dark.webp">
  <img src="docs/site/public/product/board-light.webp" alt="Board for a sample payments project with ideas, work assigned to agents, decisions waiting for you and shipped tasks." width="1000">
</picture>

| In the App | |
| --- | --- |
| **[Factories](https://qualitylayer.dev/docs/factories)** | Browse blueprints, edit stages visually, and bind each role to a local agent. |
| **[Board](https://qualitylayer.dev/docs/app#board)** | Rank ideas and drag a card to **With agents** to start planning. [Try Board](https://qualitylayer.dev/app-demo/#/board/pay) |
| **Needs you** | Questions and approvals on Home, or as desktop notifications. |
| **Terminal** | Follow your agent’s conversation in 56 themes or your own. |
| **[Artifacts](https://qualitylayer.dev/docs/artifacts)** | Click through mockups, point at any part to ask for a change, undo an edit. |
| **Usage &amp; Jira** | Daily costs and plan limits, Jira sync. [Settings](https://qualitylayer.dev/docs/reference/settings) |
| **Memory &amp; automations** | [Project lessons](https://qualitylayer.dev/docs/memory) across stages, sleep-safe local [Automations](https://qualitylayer.dev/docs/automations). |

**Herdr Desktop** is our recommended companion: its side panel puts tasks and artifacts beside your agent. Orca, T3 Code or any terminal or IDE work too.

Your code and task files stay on machines you control. Your agent may send context to its provider. [Files &amp; privacy](https://qualitylayer.dev/docs/reference/files#privacy)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/artifact-dark.webp">
  <img src="docs/site/public/product/artifact-light.webp" alt="A backend request diagram in QualityLayer’s artifact viewer. Fictional project." width="1000">
</picture>

---

<div align="center">

Made by [Max Ritter](https://maxritter.net) · [License](LICENSE)

</div>

[osai-verify: 8d67182dee08d42091c5]: #
