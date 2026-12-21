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
| **Your agents** | Use Claude Code, Antigravity, Codex, Cursor, Grok, Pi, Oh My Pi, OpenCode or Copilot with your existing login or API key. No hosted runner fee. |
| **Standard or custom YAML** | Start with the Standard factory (`Plan → Implement → Verify`), or define your team’s stages and gates in Git-shared YAML (`OFS v0.2.0`). |
| **Open building blocks** | Snap open-source 0-token checks (`qlty`, security scans), cross-family reviews and custom views from [`factory-components/`](https://github.com/maxritter/qualitylayer/tree/dev/factory-components) into any factory. |
| **Project overview** | Prioritize ideas on **Board**. Open **Home** to see which tasks need your answer or approval. |

---

<h2 id="install">Install</h2>

**[Download the App](https://qualitylayer.dev/download)** for macOS, Windows or Linux. Setup installs the CLI and connects your agents. To install from a terminal, run the command for your system.

```bash
curl -fsSL https://qualitylayer.dev/install.sh | bash      # macOS, Linux, WSL
irm https://qualitylayer.dev/install.ps1 | iex             # Windows PowerShell
```

You’ll need Git. Setup installs a coding agent or signs you in to one, now or later. [Other agents](https://qualitylayer.dev/docs/agents/other) can use the CLI. To work over SSH, open **Settings › Machines**. [Install guide](https://qualitylayer.dev/docs/install)

<details>
<summary><b>Uninstall &amp; Pilot Shell 11</b></summary>

- **Uninstall** with `qualitylayer uninstall`. Your plans stay on disk. If the command is unavailable on Windows, run `& ([scriptblock]::Create((irm https://qualitylayer.dev/install.ps1))) -Uninstall`.
- **Pilot Shell 11** users can run `pilot update` or download the App. Your licence works with both. [Migration guide](https://qualitylayer.dev/docs/moving-from-pilot-shell)

</details>

### Quick start

In the App or browser, choose **+ New → Task**. Pick your repository and agent, then try this request.

```text
Retry failed webhooks up to three times.
```

1. Answer questions in the App or chat.
2. Approve the plan. Your agent builds and tests the change.
3. Review the diff and screenshots. Ask for changes or approve.

In a terminal or IDE, ask your agent *“Using QualityLayer, retry failed webhooks up to three times.”* QualityLayer runs only when you ask for it.

[First task](https://qualitylayer.dev/docs/first-task) · [Custom factories](https://qualitylayer.dev/docs/factories) · [Open components](https://qualitylayer.dev/docs/factories/components) · [Chat](https://qualitylayer.dev/docs/chat)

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

**Standard factory:** **Plan** → **Implement** → **Verify** → **Pull request**. Customize stages, checks and triggers in YAML. [Custom factories guide](https://qualitylayer.dev/docs/factories)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maxritter/qualitylayer/dev/docs/site/public/img/factory-cycle-dark.svg">
  <img src="https://raw.githubusercontent.com/maxritter/qualitylayer/dev/docs/site/public/img/factory-cycle-light.svg" alt="Your local software factory cycle with three human gates: approving the Plan, reviewing proof, and approving the pull request." width="960">
</picture>

### 1 · Plan

Your agent reads the code and asks about decisions that need your input. Review the Plan, its diagrams and mockups before you approve. [Plan guide](https://qualitylayer.dev/docs/steps/plan)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/plan-dark.webp">
  <img src="docs/site/public/product/plan-light.webp" alt="Claude Code presents a billing decision, a diagram and a recommendation." width="1000">
</picture>

### 2 · Implement

Your agent writes tests first and works through structured slices. QualityLayer never commits automatically. [Implement guide](https://qualitylayer.dev/docs/steps/implement)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/implement-dark.webp">
  <img src="docs/site/public/product/implement-light.webp" alt="The implementation slices beside the agent writing the next test." width="1000">
</picture>

### 3 · Verify

`ql verify` runs your project’s checks, [code health checks](https://qualitylayer.dev/docs/reference/code-health) and optional security scans with zero model tokens. Approve the finished change, then confirm **Create pull request** separately. [Verify guide](https://qualitylayer.dev/docs/steps/verify)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/verify-dark.webp">
  <img src="docs/site/public/product/verify-light.webp" alt="Verify shows the changed files, review progress and approval controls." width="1000">
</picture>

**Pull request** · Your agent fixes failing checks and responds to routine review comments. You merge. [Pull request guide](https://qualitylayer.dev/docs/steps/pull-request)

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
| **[Factories](https://qualitylayer.dev/docs/factories)** | Switch between the Standard factory and Git-shared YAML factories, inspect the visual Blueprint, and bind teammates’ own local agents per role. |
| **[Board](https://qualitylayer.dev/docs/app#board)** | Group feedback into ideas, rank them, pick this computer or a paired machine, and drag a card to **With agents** to start planning. [Try Board](https://qualitylayer.dev/app-demo/#/board/pay) |
| **Needs you** | Find questions and approvals on Home or get desktop notifications. |
| **Terminal** | Follow your agent’s conversation and expand the terminal when you need it. Choose from 56 themes or import your own. |
| **[Artifacts](https://qualitylayer.dev/docs/artifacts)** | Try clickable mockups, inspect diagrams, point at any part to ask for a change, and undo an edit you don't want. |
| **Usage &amp; Jira** | Track daily costs and plan limits, or sync tasks with Jira. [Settings](https://qualitylayer.dev/docs/reference/settings) |
| **Memory &amp; automations** | Keep [project lessons](https://qualitylayer.dev/docs/memory) fresh across stages or export them to Git. Run sleep-safe local triggers with [Automations](https://qualitylayer.dev/docs/automations). |

**Herdr Desktop** is our recommended companion. Its side panel puts your tasks and artifacts beside your agent, so you answer and approve without leaving it. You can also use Orca, T3 Code or any terminal or IDE.

Your code and task files stay on machines you control. Your agent may send context to its provider. [The App](https://qualitylayer.dev/docs/app) · [Files &amp; privacy](https://qualitylayer.dev/docs/reference/files#privacy)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/artifact-dark.webp">
  <img src="docs/site/public/product/artifact-light.webp" alt="A backend request diagram in QualityLayer’s artifact viewer. Fictional project." width="1000">
</picture>

### Architecture

Open Factory Spec v0.2.0 and unencrypted building blocks in [`factory-components/`](https://github.com/maxritter/qualitylayer/tree/dev/factory-components). [Factory schema](https://qualitylayer.dev/docs/reference/factory-schema) · [Component protocol](https://qualitylayer.dev/docs/reference/component-protocol)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maxritter/qualitylayer/dev/docs/site/public/img/factory-stack-dark.svg">
  <img src="https://raw.githubusercontent.com/maxritter/qualitylayer/dev/docs/site/public/img/factory-stack-light.svg" alt="Six-layer local-first factory stack from open-source YAML and components at layer 00 to triggers and access at layer 05." width="960">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maxritter/qualitylayer/dev/docs/site/public/img/factory-blueprint-dark.svg">
  <img src="https://raw.githubusercontent.com/maxritter/qualitylayer/dev/docs/site/public/img/factory-blueprint-light.svg" alt="Editorial Blueprint showing Plan, Implement, Checks, parallel Reviews, Verify, and separate Pull Request gate." width="960">
</picture>

---

<div align="center">

Made by [Max Ritter](https://maxritter.net) · [License](LICENSE)

</div>

[osai-verify: 8d67182dee08d42091c5]: #
