import type { Comparison, ComparisonSource } from "./comparisons.ts";
import { PRICE_SUMMARY } from "./pricing.ts";

type RowTuple = [topic: string, qualitylayer: string, other: string, source: number];
type SourceTuple = [label: string, url: string];

const CHECK_RESULT = "Verify records evidence for each agreed outcome. Then you read one page: what was built and how it was proven, with the code beside it.";
const VISUAL_PLAN = "One page, drawn once your agent has read the code: what changes, the screens before and after, and how it will be proven. You approve it before code.";

const ROWS_BY_SLUG: Record<string, RowTuple[]> = {
  superpowers: [
    ["Agree on the change", "Read the Plan as one page, with screens you can click, then approve it before code.", "Brainstorming proposes two or three approaches, writes a design document and is meant to build nothing until you approve it.", 2],
    ["Build it", "The Plan's steps are built test first. You see which one is in work, with the code beside it.", "A plan of two-to-five-minute tasks, each with file paths, code and verification steps, run by subagents.", 1],
    ["Check the result", "Verify records output, screenshots or files for each agreed outcome, then shows you one page with the result, and the code beside it.", "Code review against the plan blocks on critical issues; finishing a branch verifies tests and offers merge, pull request, keep or discard.", 1],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the MIT licence.", 3],
  ],
  "spec-kit": [
    ["Define the work", "Read the Plan as one page, with screens you can click; approve it before implementation.", "Create a constitution, specification, technical plan and dependency-ordered tasks.", 1],
    ["Check the artifacts", "Keep the agreed outcomes with the task through Implement and Verify.", "Use clarification, requirements checklists and cross-artifact analysis as quality checks.", 2],
    ["Check the implementation", CHECK_RESULT, "Converge assesses code against spec, plan and tasks, appending remaining work. The bug-fixing extension records verification too.", 1],
    ["Adapt the process", "Use the Standard factory with Plan, Implement and Verify, or define your own stages, checks and stops in YAML.", "Customize with extensions, presets, workflows and project-local overrides.", 1],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the MIT licence.", 4],
  ],
  openspec: [
    ["Plan a change", "Read the Plan as one page, with screens you can click, then approve it.", "Create a proposal with spec deltas, design and tasks; revise artifacts as needed.", 1],
    ["Verify the code", "Record evidence from the running program for each agreed outcome, with independent review enabled by default.", "The optional verify skill reports completeness, correctness and coherence against the artifacts.", 2],
    ["Finish the change", "Read the result page and the code beside it, then approve both at once. One button opens the pull request.", "Archive the change and sync its spec updates. Archive warns about incomplete artifacts or tasks.", 2],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the MIT licence.", 4],
  ],
  "bmad-method": [
    ["Plan the work", "One page you approve, drawn at the size of the change; Implement builds it step by step.", "Choose a planning path by size: a brief, PRD, architecture, UX documents and stories in tickets.toml.", 2],
    ["Approve", "Approve the Plan before code and the result at Verify.", "Approve the build plan or ask for changes; when the build is done, marking it done is yours.", 4],
    ["Check the result", "Verify records evidence for each agreed outcome; the page you approve names every check that failed or did not run.", "Several reviewers examine the diff in parallel; findings are sorted into patch, defer and decision needed. A separate skill generates API and end-to-end tests.", 3],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the MIT licence.", 5],
  ],
  gsd: [
    ["Agree on the change", "One page you read and approve before code.", "Discuss captures implementation decisions; a plan checker confirms plans are complete, consistent and in scope.", 2],
    ["Check the result", "Verify records evidence for each agreed outcome on the running program.", "A verifier checks requirement coverage; a walkthrough logs issues per deliverable, then plans the fixes.", 3],
    ["Ship", "Read the result page and the code beside it, then approve; QualityLayer can open and follow the pull request.", "Ship creates the pull request from the plan and verification status.", 3],
    ["Price and licence", PRICE_SUMMARY, "GSD Core is free and open source under the MIT licence.", 5],
  ],
  kiro: [
    ["Shape the specification", "One page with the screens before and after and how it works, which you approve.", "Generate requirements, design and tasks; start from requirements or a technical design.", 1],
    ["Verify behavior", "Check each agreed outcome on the running program and retain the evidence for your review.", "In the IDE, derive executable properties from specs and test generated inputs for counterexamples.", 2],
    ["Review planning", "Approve the Plan before code, then read the result page with the evidence for each outcome.", "Review spec documents with comments on exact passages. Quick Spec can generate artifacts without approval steps.", 3],
    ["Price", PRICE_SUMMARY, "Kiro Free includes 50 credits a month; paid plans cost $20 to $200 a month.", 4],
  ],
  traycer: [
    ["Plan a feature", "One page you approve, then Implement builds it step by step.", "Skills write an epic brief, core flows, a tech plan and a ticket breakdown you approve.", 2],
    ["Check the result", CHECK_RESULT, "Execution checks each batch against the plan; a review skill writes prioritized findings, and an autobuild mode iterates against a grading rubric with a separate evaluator.", 3],
    ["Follow the process", "The steps run in order, each with its approval or recorded check.", "The steps are skills you pick yourself; Traycer does not enforce them as an automatic pipeline.", 3],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the MIT licence.", 6],
  ],
  "compound-engineering": [
    ["Plan", "One page, drawn once your agent has read the code, that you approve before code.", "Brainstorm writes requirements; plan turns them into implementation-ready plans, and by default standard and deep plans stop for you to confirm the scope.", 2],
    ["Review", "Verify records evidence for each agreed outcome; you read the result page with the code beside it and approve both at once.", "By default, a report-only multi-agent review checks the diff against the plan's requirements, with P0 to P3 findings.", 3],
    ["Learn", "Lessons from each task are saved and offered to later tasks.", "A compound step writes learnings to docs/solutions for the next plan.", 1],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the MIT licence.", 4],
  ],
  "claude-code-plan-mode": [
    ["Plan", "One page, drawn once your agent has read the code: what changes, the screens before and after, and how it will be proven.", "Claude explores without editing source, then presents a text plan you can edit.", 1],
    ["Approve", "Approve the Plan before code and the result at Verify.", "Approve and start, approve with manual edit approval, or keep planning.", 1],
    ["Check the result", "Verify records evidence for each agreed outcome; then you read a second page with the result and its proof.", "Verification is separate from plan mode: tests, goals, hooks, review subagents and the bundled /verify, which builds and runs your app.", 2],
  ],
  "cursor-plan-mode": [
    ["Plan", "One page, drawn once your agent has read the code: what changes, the screens before and after, and how it will be proven.", "The agent asks questions, researches the codebase and writes a plan you edit before building.", 1],
    ["Larger work", "Implement builds the approved Plan step by step, test first; independent steps can go to subagents.", "Projects (beta): a coordinator plans and directs agents that implement and test parts in parallel.", 2],
    ["Check the result", "Verify records evidence for each agreed outcome; then you read a second page with the result and its proof before you approve.", "Bugbot, billed separately by usage, reviews pull requests for bugs, security issues and code quality.", 3],
    ["Price", PRICE_SUMMARY, "Cursor Free has limited usage; paid plans cost $8 to $200 a month as part of The X Subscription.", 4],
  ],
  "codex-plan-mode": [
    ["Plan", "One page, drawn once your agent has read the code, with screens you can click. It is a file in your repository.", "Codex reads the repository, asks clarifying questions and proposes a plan in the session.", 2],
    ["Approve", "Approve the Plan before code and the result at Verify; comment on any part of the page and your agent redraws it.", "You read the plan in the terminal session and tell Codex to implement it.", 1],
    ["Check the result", CHECK_RESULT, "Checking the result is up to you, your tests and any review step you add after plan mode.", 1],
  ],
  humanlayer: [
    ["Agree on the change", "Read the Plan as one page, with screens you can click, then approve it before code.", "Use structured planning phases and collaborative design documents.", 1],
    ["Work in your agent", "Use your coding agent, with the App for planning and review.", "Use portable RPI skills in Claude Code or Codex, or work in the HumanLayer app.", 2],
    ["Check the result", "Verify records evidence for each agreed outcome; independent review is enabled by default and can be turned off in the Standard factory.", "RPI works from local documents, with fresh sessions for its phases by default.", 2],
    ["Price and licence", PRICE_SUMMARY, "Open source under the Apache 2.0 licence. Hosted HumanLayer shut down on December 4, 2026; you run it yourself.", 3],
  ],
  "task-master": [
    ["Plan", VISUAL_PLAN, "Parse a PRD into tasks, analyze their complexity and expand the complex ones into subtasks.", 2],
    ["Build it", "Implement builds the approved Plan step by step, test first. You see which step is in work, with the code beside it.", "The next command picks a pending task whose dependencies are done, and your agent implements it.", 2],
    ["Check the result", CHECK_RESULT, "Each task carries a test strategy that describes how to verify it.", 2],
    ["Price and licence", PRICE_SUMMARY, "Free under the MIT licence with the Commons Clause, which does not allow selling it.", 3],
  ],
  cline: [
    ["Plan", VISUAL_PLAN, "Plan mode reads the code and discusses the approach. A deep planning command investigates further and writes a plan first.", 1],
    ["Approve", "Approve the Plan before code and the finished change at Verify.", "Approve each file edit and terminal command as it happens, or turn on auto-approve.", 2],
    ["Check the result", "Except on small routine tasks, an agent that did not write the code checks each agreed outcome and records evidence.", "Cline watches linter and compiler errors while it edits, and tracks its changes so you can undo them.", 2],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the Apache 2.0 licence.", 3],
  ],
  aider: [
    ["Plan", VISUAL_PLAN, "Ask mode discusses without editing. Architect mode has one model propose the change and an editor model apply it.", 1],
    ["Build it", "Implement builds the approved Plan step by step, test first.", "Aider edits the files in the chat and commits each change to git.", 3],
    ["Check the result", CHECK_RESULT, "Aider lints edited files by default. Tests run when you use /test or turn on auto test, and Aider tries to fix what fails.", 2],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the Apache 2.0 licence.", 4],
  ],
  "github-copilot-coding-agent": [
    ["Plan", VISUAL_PLAN, "Researches the repository and makes a plan in the cloud before it changes code.", 1],
    ["Check the result", CHECK_RESULT, "Runs your tests and linters and keeps session logs. GitHub notes that the logs do not replace your own review and testing.", 1],
    ["Pull request", "After you approve at Verify, QualityLayer opens the pull request with gh and follows it through checks.", "One repository, one branch and one pull request per task. You review the diff before a pull request is created, or ask for one in the prompt.", 1],
    ["Price", PRICE_SUMMARY, "The cloud agent needs a paid plan, from Pro at $10 a month; Copilot Free does not include it.", 2],
  ],
  devin: [
    ["Plan", VISUAL_PLAN, "Ask mode explores the code and scopes the task, then builds a prompt you send to an Agent session.", 2],
    ["Check the result", "Except on small routine tasks, an agent that did not write the code checks each agreed outcome and records evidence.", "After the pull request, Devin writes a short test plan for one main flow, runs it in a browser and sends a recording.", 3],
    ["Review", "You read one page with the result and how it was proven, with the code beside it, and approve before the pull request.", "Devin Review organizes the diff, flags likely bugs by confidence and syncs comments to GitHub.", 4],
    ["Price", PRICE_SUMMARY, "Devin Cloud, the cloud agent compared here, needs Pro at $20 a month or a higher plan.", 5],
  ],
  "claude-squad": [
    ["Organize the work", "One task per change, on the current branch, a new branch or a new worktree.", "One session and isolated git workspace per task, managed from a single terminal window.", 1],
    ["Check the result", "Except on small routine tasks, an agent that did not write the code checks each agreed outcome and records evidence. You approve at Verify.", "A diff tab shows each session's changes before you commit and push.", 1],
    ["Ship it", "After your approval, QualityLayer opens the pull request with gh and follows it.", "Commit and push the branch to GitHub from the menu.", 1],
    ["Price and licence", PRICE_SUMMARY, "Free, open source under the GNU AGPL v3 licence.", 2],
  ],
  conductor: [
    ["Organize the work", "One task per change, on the current branch, a new branch or a new worktree.", "One workspace per shippable unit, each with its own branch, working tree and app processes.", 2],
    ["Check the result", CHECK_RESULT, "Test in the terminal or the running app, ask an agent to review, and read the Checks tab before merging.", 2],
    ["Ship it", "After your approval, QualityLayer opens the pull request with gh and follows it.", "Conductor drafts the pull request, follows its GitHub checks, can merge it and then archives the workspace.", 2],
    ["Price", PRICE_SUMMARY, "The Mac app is free to use with your own agent subscriptions or API keys.", 3],
  ],
};

const SOURCES_BY_SLUG: Record<string, SourceTuple[]> = {
  superpowers: [
    ["Superpowers repository, skills and supported agents", "https://github.com/obra/superpowers"],
    ["Superpowers v7.0.1 release notes", "https://github.com/obra/superpowers/releases/tag/v7.0.1"],
    ["Superpowers licence (MIT)", "https://github.com/obra/superpowers/blob/main/LICENSE"],
  ],
  "spec-kit": [
    ["Spec Kit repository and available processes", "https://github.com/github/spec-kit"],
    ["Spec Kit commands, checklists and convergence", "https://github.github.io/spec-kit/reference/agentic-sdd.html"],
    ["Spec Kit supported coding agents", "https://github.github.io/spec-kit/integrations/index.html"],
    ["Spec Kit licence (MIT)", "https://github.com/github/spec-kit/blob/main/LICENSE"],
  ],
  openspec: [
    ["OpenSpec repository and change workflow", "https://github.com/Fission-AI/OpenSpec"],
    ["OpenSpec skills, verify and archive behavior", "https://openspec.dev/docs/skills"],
    ["OpenSpec supported tools", "https://openspec.dev/docs/supported-tools"],
    ["OpenSpec licence (MIT)", "https://github.com/Fission-AI/OpenSpec/blob/main/LICENSE"],
  ],
  "bmad-method": [
    ["BMAD Method repository", "https://github.com/bmad-code-org/BMAD-METHOD"],
    ["BMAD: choose a planning path", "https://docs.bmad-method.org/plan/choose-a-planning-path/"],
    ["BMAD: review a change", "https://docs.bmad-method.org/build/review-a-change/"],
    ["BMAD: build your first change", "https://docs.bmad-method.org/start/build-your-first-change/"],
    ["BMAD Method licence (MIT)", "https://github.com/bmad-code-org/BMAD-METHOD/blob/main/LICENSE"],
  ],
  gsd: [
    ["GSD Core repository and supported agents", "https://github.com/open-gsd/gsd-core"],
    ["GSD Core: the phase loop", "https://github.com/open-gsd/gsd-core/blob/main/docs/explanation/the-phase-loop.md"],
    ["GSD Core: verify and ship", "https://github.com/open-gsd/gsd-core/blob/main/docs/how-to/verify-and-ship.md"],
    ["The archived Get Shit Done repository", "https://github.com/gsd-build/get-shit-done"],
    ["GSD Core licence (MIT)", "https://github.com/open-gsd/gsd-core/blob/next/LICENSE"],
  ],
  kiro: [
    ["Kiro Feature Specs and workflow variants", "https://kiro.dev/docs/specs/feature-specs/"],
    ["Kiro correctness and property-based testing", "https://kiro.dev/docs/specs/correctness/"],
    ["Kiro specs, supported surfaces and review", "https://kiro.dev/docs/specs/"],
    ["Kiro pricing", "https://kiro.dev/pricing/"],
  ],
  traycer: [
    ["Traycer docs and supported agents", "https://docs.traycer.ai/index.md"],
    ["Traycer: plan a feature", "https://docs.traycer.ai/guides/plan-a-feature.md"],
    ["Traycer: artifact workflow", "https://docs.traycer.ai/concepts/artifact-workflow.md"],
    ["Traycer pricing", "https://docs.traycer.ai/account/pricing.md"],
    ["Traycer artifact version history", "https://docs.traycer.ai/panels/artifacts/version-history.md"],
    ["Traycer repository licence (MIT)", "https://github.com/traycerai/traycer/blob/main/LICENSE"],
  ],
  "compound-engineering": [
    ["Compound Engineering repository", "https://github.com/EveryInc/compound-engineering-plugin"],
    ["Compound Engineering: ce-plan", "https://github.com/EveryInc/compound-engineering-plugin/blob/main/docs/guides/ce-plan.md"],
    ["Compound Engineering: ce-code-review", "https://github.com/EveryInc/compound-engineering-plugin/blob/main/docs/guides/ce-code-review.md"],
    ["Compound Engineering licence (MIT)", "https://github.com/EveryInc/compound-engineering-plugin/blob/main/LICENSE"],
  ],
  "claude-code-plan-mode": [
    ["Claude Code permission modes (plan mode)", "https://code.claude.com/docs/en/permission-modes"],
    ["Claude Code best practices", "https://code.claude.com/docs/en/best-practices"],
  ],
  "cursor-plan-mode": [
    ["Cursor plan mode", "https://cursor.com/docs/agent/planning"],
    ["Cursor: introducing Projects", "https://cursor.com/blog/projects"],
    ["Cursor Bugbot", "https://cursor.com/docs/bugbot"],
    ["Cursor pricing and plans", "https://cursor.com/help/account-and-billing/pricing"],
  ],
  "codex-plan-mode": [
    ["OpenAI Codex developer commands (/plan)", "https://learn.chatgpt.com/docs/developer-commands"],
    ["OpenAI Codex plan mode instructions", "https://github.com/openai/codex/blob/main/codex-rs/collaboration-mode-templates/templates/plan.md"],
  ],
  humanlayer: [
    ["HumanLayer product, collaboration and agent support", "https://www.humanlayer.dev/"],
    ["HumanLayer portable skills and RPI", "https://github.com/humanlayer/skills#rpi"],
    ["Hosted HumanLayer is shutting down; HumanLayer stays open source", "https://humanlayer.dev/shutdown"],
  ],
  "task-master": [
    ["Task Master repository, setup and supported editors", "https://github.com/eyaltoledano/claude-task-master"],
    ["Task Master task structure and commands", "https://docs.task-master.dev/capabilities/task-structure"],
    ["Task Master licence (MIT with Commons Clause)", "https://github.com/eyaltoledano/claude-task-master/blob/main/LICENSE"],
  ],
  cline: [
    ["Cline Plan and Act modes", "https://docs.cline.bot/features/plan-and-act"],
    ["Cline repository, approvals and where it runs", "https://github.com/cline/cline"],
    ["Cline licence (Apache 2.0)", "https://github.com/cline/cline/blob/main/LICENSE"],
  ],
  aider: [
    ["Aider chat modes", "https://aider.chat/docs/usage/modes.html"],
    ["Aider linting and testing", "https://aider.chat/docs/usage/lint-test.html"],
    ["Aider repository and features", "https://github.com/Aider-AI/aider"],
    ["Aider licence (Apache 2.0)", "https://github.com/Aider-AI/aider/blob/main/LICENSE.txt"],
  ],
  "github-copilot-coding-agent": [
    ["About GitHub Copilot cloud agent", "https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent"],
    ["GitHub Copilot plans and pricing", "https://github.com/features/copilot/plans"],
  ],
  devin: [
    ["Introducing Devin", "https://docs.devin.ai/get-started/devin-intro"],
    ["Devin: your first session, Ask and Agent modes", "https://docs.devin.ai/get-started/first-run"],
    ["Devin testing and video recordings", "https://docs.devin.ai/work-with-devin/testing-and-recordings"],
    ["Devin Review", "https://docs.devin.ai/work-with-devin/devin-review"],
    ["Devin plans and pricing", "https://devin.ai/pricing"],
  ],
  "claude-squad": [
    ["Claude Squad repository", "https://github.com/smtg-ai/claude-squad"],
    ["Claude Squad licence (AGPL-3.0)", "https://github.com/smtg-ai/claude-squad/blob/main/LICENSE.md"],
  ],
  conductor: [
    ["Conductor documentation", "https://docs.conductor.build"],
    ["Conductor workflow", "https://docs.conductor.build/workflow"],
    ["Conductor harnesses and pricing", "https://www.conductor.build/docs/reference/harnesses"],
  ],
};

export function comparisonRows(slug: string): Comparison["rows"] {
  return (ROWS_BY_SLUG[slug] ?? []).map(([topic, qualitylayer, other, source]) => ({
    topic,
    qualitylayer,
    other,
    source,
  }));
}

export function comparisonSources(slug: string): ComparisonSource[] {
  return (SOURCES_BY_SLUG[slug] ?? []).map(([label, url]) => ({ label, url }));
}
