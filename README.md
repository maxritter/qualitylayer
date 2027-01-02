<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/brand/qualitylayer-mark.svg">
  <img src="docs/site/public/brand/qualitylayer-mark-light.svg" alt="QualityLayer" width="120">
</picture>

<p><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/readme-source-dark.svg">
  <img src="docs/img/readme-source-light.svg" alt="Open-source factories · Source-available" width="367" height="36">
</picture></p>

<h1>QualityLayer<br><sub>Software factories as code, with you in the loop</sub></h1>

**A software factory that runs locally, on top of the coding agents and subscriptions you already have.**<br>
You approve the plan and the result. Your agents write, test and review the code in between.

<p><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/agents-dark.svg">
  <img src="docs/img/agents-light.svg" alt="Works with Claude Code, Antigravity, Codex, Cursor, Pi, Oh My Pi, OpenCode, Grok and GitHub Copilot" width="584" height="86">
</picture></p>

**Version 16 is out:** [Software factories as code, with open-source blueprints](https://qualitylayer.dev/blog/software-factories-as-code)

<a href="https://github.com/maxritter/qualitylayer/releases"><img src="https://img.shields.io/github/v/release/maxritter/qualitylayer?sort=semver&amp;style=for-the-badge&amp;label=latest&amp;color=2076c5&amp;labelColor=30363d" alt="Latest release"></a>
<a href="https://github.com/maxritter/qualitylayer/releases"><img src="https://img.shields.io/github/downloads/maxritter/qualitylayer/total?style=for-the-badge&amp;color=2076c5&amp;labelColor=30363d" alt="Downloads"></a>
<a href="https://github.com/maxritter/qualitylayer"><img src="https://img.shields.io/github/stars/maxritter/qualitylayer?style=for-the-badge&amp;color=9d6607&amp;labelColor=30363d" alt="Stars"></a>

<p>
  <a href="#install">Install</a> •
  <a href="#factories">Factories</a> •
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

<a href="https://qualitylayer-media.max-ritter.workers.dev/overview-v2026122701.mp4"><img src="docs/img/watch-the-film.svg" alt="Watch the film, 5:29" width="208" height="44"></a>&nbsp;<a href="https://qualitylayer.dev/inside"><img src="docs/img/inside-qualitylayer-deep-dive.svg" alt="Inside QualityLayer, a 28-minute deep dive" width="258" height="44"></a>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-dark-v2027010201.webp">
  <img src="https://qualitylayer-media.max-ritter.workers.dev/readme-walkthrough-light-v2027010201.webp" alt="A software factory as code: two lines add checks and a security review, then a payments task runs on it through Plan, Implement and Verify into a pull request." width="804">
</picture>

<sub>Watch the [full-resolution video](https://qualitylayer-media.max-ritter.workers.dev/hero-walkthrough-v2027010201.mp4) or [try the demo](https://qualitylayer.dev/app-demo/?story&guide) in your browser. Fictional project.</sub>

</div>

---

<h2 id="install">Install</h2>

**[Download the App](https://qualitylayer.dev/download)**, or install it from a terminal. Setup connects your agents.

macOS, Linux or WSL:

```bash
curl -fsSL https://qualitylayer.dev/install.sh | bash
```

Windows PowerShell:

```powershell
irm https://qualitylayer.dev/install.ps1 | iex
```

Then choose **+ New → Task** in the App, or ask your agent. QualityLayer runs only when you ask for it:

```text
Using QualityLayer, add a dark mode that follows the system setting.
```

**Work where you like:** in the QualityLayer App, your own terminal or IDE, or the app of your agent, such as Claude Code, Codex or Antigravity. We recommend [Herdr Desktop](https://herdr.dev/) as a companion: its [side panel](https://qualitylayer.dev/docs/work-in-your-agent#herdr) puts tasks and artifacts beside your agent. [Orca](https://orca.dev/), [T3 Code](https://t3.codes/) and others work just as well.

[Install guide](https://qualitylayer.dev/docs/install) · [First task](https://qualitylayer.dev/docs/first-task) · [Permissions](https://qualitylayer.dev/docs/reference/settings#permissions) · [Privacy](https://qualitylayer.dev/docs/reference/files#privacy) · [Agent skills](https://qualitylayer.dev/docs/agents/native#the-six-skills) · [Uninstall](https://qualitylayer.dev/docs/install#uninstall)

---

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/readme-facts-dark.svg">
  <img src="docs/img/readme-facts-light.svg" alt="You decide: approve one page before any code and one with the result, then merge. Works right away: Plan, Implement and Verify need no YAML, and you can define your own factory. Stays in your repository: plans, pages and evidence are files beside your code." width="940">
</picture>

---

<h2 id="factories">Software factories as code</h2>

A factory is a YAML file in your repository, or on your computer for every repository. It names the stages, checks, reviews and your approvals, and can let your agent choose the way. [Factories guide](https://qualitylayer.dev/docs/factories)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/factories-dark.webp">
  <img src="docs/site/public/product/factories-light.webp" alt="The Standard factory in the App: Plan, Implement and Verify as a drawing, beside its settings." width="1000">
</picture>

The building blocks are open source under Apache-2.0, in [`factory/`](https://github.com/maxritter/qualitylayer/tree/main/factory/). They need no licence:

| | |
| --- | --- |
| [**Blueprints**](https://github.com/maxritter/qualitylayer/tree/main/factory/blueprints/) | [Ready factories](https://qualitylayer.dev/docs/factories#blueprints) for one kind of work, such as [Bugfix](https://qualitylayer.dev/docs/factories/blueprints/bugfix) or [Dependency updates](https://qualitylayer.dev/docs/factories/blueprints/dependency-updates) |
| [**Checks**](https://github.com/maxritter/qualitylayer/tree/main/factory/checks/) | Commands that cost no model tokens: [`qlty`](https://github.com/qltysh/qlty), [`betterleaks`](https://github.com/betterleaks/betterleaks), [`osv-scanner`](https://github.com/google/osv-scanner), [`zizmor`](https://github.com/zizmorcore/zizmor), [`opengrep`](https://github.com/opengrep/opengrep) and more |
| [**Reviews**](https://github.com/maxritter/qualitylayer/tree/main/factory/reviews/) | Reviews by agents: plan, security, independent, design and more |
| [**Blocks**](https://github.com/maxritter/qualitylayer/tree/main/factory/blocks/) and [**stages**](https://github.com/maxritter/qualitylayer/tree/main/factory/stages/) | Plan sections and whole stages. The [protocol](https://github.com/maxritter/qualitylayer/blob/main/factory/protocol/PROTOCOL.md) says how a block plugs in |

Add your own with `qualitylayer component init` or your agent. [Building blocks guide](https://qualitylayer.dev/docs/factories/components) · [Factory schema](https://qualitylayer.dev/docs/reference/factory-schema)

---

<h2 id="features">The workflow</h2>

Start with an issue, a request or an artifact you already have. The amber steps wait for your approval.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/docusaurus/static/img/diagrams/factory-cycle-dark.svg">
  <img src="docs/docusaurus/static/img/diagrams/factory-cycle-light.svg" alt="A cycle: a new idea, bug or trigger, then Plan, Implement, Verify, and Watch and remember. You approve the Plan, review the change, and open and merge the pull request." width="960">
</picture>

### 1 · Plan

Your agent asks what only you can decide, then draws one page that shows everything that will change. Try the screens, open a diagram where there is one, and approve. [Plan guide](https://qualitylayer.dev/docs/steps/plan)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/plan-dark.webp">
  <img src="docs/site/public/product/plan-light.webp" alt="The Plan page for &quot;No double charges&quot;: what happens today and after the change when the bank does not answer, and Approve Plan at the top, beside the agent." width="1000">
</picture>

### 2 · Implement

Your agent splits the plan into slices that can be tried on their own, then builds and tests each one. You see every slice with its tasks and what it works on now, and you can look into the code at any time. [Implement guide](https://qualitylayer.dev/docs/steps/implement)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/implement-dark.webp">
  <img src="docs/site/public/product/implement-light.webp" alt="Implement shows the slices with their tasks, what is done and what the agent works on now, beside the files it changed and the agent." width="1000">
</picture>

### 3 · Verify

Your tests, [code health](https://qualitylayer.dev/docs/reference/code-health) checks and security scans run locally, and a separate agent reviews larger changes. You approve one page that reads like the pull request: real screenshots, what was tested and what the reviews found. [Verify guide](https://qualitylayer.dev/docs/steps/verify)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/verify-dark.webp">
  <img src="docs/site/public/product/verify-light.webp" alt="The result page shows what people can do now with real screenshots, then what was tested, with Approve result at the top." width="1000">
</picture>

**Then the pull request, if you want one.** Your agent fixes failing checks and drafts replies to reviewers. You merge. [Pull request guide](https://qualitylayer.dev/docs/steps/pull-request)

---

## QualityLayer App

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/public/product/board-dark.webp">
  <img src="docs/site/public/product/board-light.webp" alt="Board for a sample payments project with ideas, work assigned to agents, decisions waiting for you and shipped tasks." width="1000">
</picture>

| | |
| --- | --- |
| [**Board**](https://qualitylayer.dev/docs/app#board) | Rank ideas, answer on a card and start it. [Big changes](https://qualitylayer.dev/docs/app#large-change) ship in parts. |
| [**Home**](https://qualitylayer.dev/docs/app#home) | See the questions and pages waiting for you, with desktop notifications. |
| [**Artifacts**](https://qualitylayer.dev/docs/artifacts) | Click through a mockup, change it, share it or start a task from it. |
| [**Triggers**](https://qualitylayer.dev/docs/factories/triggers) | Start a factory on a schedule or when GitHub calls for it: a labelled issue, a red check, a push. |
| [**Usage**](https://qualitylayer.dev/docs/reference/settings#usage) | Follow daily costs and your agents' plan limits. |
| [**Memory**](https://qualitylayer.dev/docs/memory) | Agents reuse what they learned about your project. |
| [**Automations**](https://qualitylayer.dev/docs/automations) | Send task events to your own tools. |

---

<div align="center">

[Licence](LICENSE) · [Factories under Apache-2.0](https://github.com/maxritter/qualitylayer/tree/main/factory/) · [Pricing](https://qualitylayer.dev/pricing) · [Issues and ideas](https://github.com/maxritter/qualitylayer/issues)

Made by [Max Ritter](https://maxritter.net)

</div>

[osai-verify: 8d67182dee08d42091c5]: #
