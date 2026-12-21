/** Compact 5-tab OFS v0.2.0 + QL Profile v1 YAML explorer paired with the Blueprint preview. */
import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, Blocks, FileCode2, Gauge, Layers, Zap } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import "@/styles/factory-explorer.css";

type TabId = "factory" | "stages" | "blocks" | "automations" | "benchmarks";

type ExplorerTab = {
  id: TabId;
  label: string;
  file: string;
  icon: typeof FileCode2;
  summary: string;
  code: string;
  notes: string[];
};

const TABS: ExplorerTab[] = [
  {
    id: "factory",
    label: "factory.yaml",
    file: ".qualitylayer/factories/delivery.yaml",
    icon: FileCode2,
    summary: "Standard factory defaults or your own Git-shared stages, roles and approvals.",
    code: `schemaVersion: "0.2.0"
name: Feature delivery
workerDefaults:
  model: ql/role          # binds to each teammate's local CLI

x-qualitylayer:
  profile: 1
  workspace:
    mode: worktree
  pr:
    create: { confirm: per-run }
    merge: never          # merging always stays yours`,
    notes: [
      "OFS v0.2.0 + QL Profile v1 — plain YAML committed to Git.",
      "Approval and Create pull request are separate actions.",
    ],
  },
  {
    id: "stages",
    label: "stages/",
    file: "blueprint.stages",
    icon: Layers,
    summary: "Chain Plan, Implement, Simplify, Checks, Reviews and Verify with explicit approvals.",
    code: `blueprint:
  start: { to: plan }
  stages:
    plan:
      outputs: Visual Plan and Done means
      x-qualitylayer: { surface: plan, questions: ask, memory: auto }
    implement:
      to: simplify
      x-qualitylayer: { surface: build, session: { start: fresh } }
    checks:
      x-qualitylayer: { surface: checks, suite: pre-pr, loop: { maxRounds: 5 } }
    reviews:
      x-qualitylayer: { surface: reviews, parallel: [code, security] }
    verify:
      outputs: Proof of each Done means point
      x-qualitylayer: { surface: verify, suite: pre-pr, memory: auto }`,
    notes: [
      "Deterministic advance engine runs transitions at zero tokens.",
      "Blocking findings loop back to Implement up to maxRounds.",
    ],
  },
  {
    id: "blocks",
    label: "blocks/",
    file: "qualitylayer/factory/checks/qlty/component.yaml",
    icon: Blocks,
    summary: "Open-source building blocks: 0-token checks, cross-family reviews and custom views.",
    code: `protocol: 1
kind: check
name: qlty
version: 1.0.0
title: Qlty maintainability
license: Apache-2.0
compat:
  ofs: "0.2.0"
  qlProfile: 1
engine: ql/check/qlty

# Inside a factory suite:
steps:
  - { use: project-checks, required: true, onFail: loop-to-implement }
  - { use: qlty, required: true, with: { mode: structure, failOnNew: true } }
  - { use: betterleaks, required: true, onFail: loop-to-implement }`,
    notes: [
      "Unencrypted and forkable under qualitylayer/factory/.",
      "Add project-checks, qlty, betterleaks, osv-scanner, zizmor or opengrep.",
    ],
  },
  {
    id: "automations",
    label: "automations/",
    file: "qualitylayer/factory/blueprints/watcher/factory.yaml",
    icon: Zap,
    summary: "Sleep-safe local triggers and PR watcher that stay idle when nothing changed.",
    code: `x-qualitylayer:
  profile: 1
  kind: automation
  triggers:
    localActivation: required
    missed: coalesce       # merges ticks missed while sleeping
    overlap: skip
    minPlanLeftPercent: 10 # pauses when local plan quota is low

blueprint:
  start: { to: triage }
  stages:
    triage:
      to:
        - { stage: respond, when: "Failing check or unanswered thread." }
        - { stage: review,  when: "Teammate PR awaits my review." }
        - { stage: end,     when: "Nothing requires action." }`,
    notes: [
      "Runs on your machine with no hosted runner fee.",
      "Drafts replies and fixes; asks you before pushing or posting.",
    ],
  },
  {
    id: "benchmarks",
    label: "benchmarks/",
    file: "qualitylayer factory bench",
    icon: Gauge,
    summary: "Opt-in local replay and 0-token structural signals. Never auto-mutates YAML.",
    code: `# Run an opt-in local benchmark against recorded tasks:
$ qualitylayer factory validate .qualitylayer/factories/delivery.yaml
$ qualitylayer factory bench --factory delivery

# Output: 0-token factual telemetry
# - Checks pass rate on first round
# - Fix-round count per stage
# - Diff-preview refinement suggestions (you review & commit)`,
    notes: [
      "Project memory updates explicitly during Verify.",
      "Factual local telemetry — zero vanity LLM scorers.",
    ],
  },
];

const LIST_STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export default function FactoryCodeExplorer() {
  const { theme } = useTheme();
  const [active, setActive] = useState<TabId>("factory");
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = TABS.find((tab) => tab.id === active) ?? TABS[0];

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = LIST_STEP[event.key];
    let next: number | undefined;
    if (step !== undefined) next = (index + step + TABS.length) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    setActive(TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <section id="factory-code" className="ed-section mx-wrap" aria-labelledby="fx-h">
      <div className="ed-head">
        <h2 id="fx-h">Define your factory in YAML</h2>
        <p>Start with the Standard factory. Customize stages, checks and triggers in a Git-shared file built from open-source components.</p>
      </div>
      <div className="fx-card">
        <div className="fx-tabs" role="tablist" aria-label="Factory YAML files">
          {TABS.map((tab, i) => {
            const on = tab.id === current.id;
            const Glyph = tab.icon;
            return (
              <button
                key={tab.id}
                ref={(el) => { tabRefs.current[i] = el; }}
                type="button"
                role="tab"
                id={`fx-tab-${tab.id}`}
                aria-selected={on}
                aria-controls={`fx-panel-${tab.id}`}
                tabIndex={on ? 0 : -1}
                className="fx-tab"
                onClick={() => setActive(tab.id)}
                onKeyDown={(event) => onKeyDown(event, i)}
              >
                <Glyph size={15} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
        <div className="fx-grid">
          <div className="fx-code-pane" role="tabpanel" id={`fx-panel-${current.id}`} aria-labelledby={`fx-tab-${current.id}`}>
            <div className="fx-file-bar">
              <span className="fx-file">{current.file}</span>
              <span className="fx-badge">OFS v0.2.0</span>
            </div>
            <p className="fx-summary">{current.summary}</p>
            <pre className="fx-pre"><code>{current.code}</code></pre>
            <ul className="fx-notes">
              {current.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          </div>
          <figure className="fx-preview" aria-label="Factory blueprint preview">
            <img
              src={`/img/factory-blueprint-${theme}.svg`}
              alt="Visual Blueprint showing Plan, Implement, Checks, parallel Reviews, Verify, and separate Pull Request gate."
              width={640}
              height={460}
              loading="lazy"
              decoding="async"
            />
            <figcaption className="fx-cap">
              <span>Ask your agent to generate this from your repo — inspect visually, commit to Git.</span>
              <a className="ed-link" href="/docs/factories">Factory docs<ArrowRight size={15} aria-hidden="true" /></a>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
