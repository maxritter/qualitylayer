/**
 * A factory's YAML in four parts beside its Blueprint.
 * Each snippet is valid as printed.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowRight, Blocks, FileCode2, Layers, Zap } from "lucide-react";
import { ScrollPre } from "@ql/ui/components/ui/scroll-stop";
import { useTheme } from "@/hooks/useTheme";
import { listTarget } from "@/lib/list-keys";
import "@/styles/factory-explorer.css";

type TabId = "factory" | "stages" | "blocks" | "automations";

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
    label: "Factory",
    file: ".qualitylayer/factories/delivery/factory.yaml",
    icon: FileCode2,
    summary: "This replaces Feature delivery’s seven pre-PR checks with the two below.",
    code: `schemaVersion: "0.2.0"
name: Team delivery
repositories: []
workerDefaults:
  model: ql/role          # each person's own agent

x-qualitylayer:
  profile: 1
  kind: task
  pr:
    merge: never          # merging always stays yours
  checks:
    suites:
      pre-pr:
        steps:
          - use: project-checks
          - use: osv-scanner
            when: { changed: ["**/package-lock.json"] }

blueprint:
  extends: ql/blueprint/delivery`,
    notes: [
      "The dependency scan runs only when package-lock.json changes.",
      "Everyone who pulls the repository gets the same factory.",
    ],
  },
  {
    id: "stages",
    label: "Stages",
    file: ".qualitylayer/factories/delivery/factory.yaml",
    icon: Layers,
    summary: "Each stage says what it produces, what checks it and what comes next.",
    code: `blueprint:
  start: { to: plan }
  stages:
    plan:
      outputs: The Plan as one page
      gates:
        plan:
          prompt: Review what changes and how it works.
      x-qualitylayer: { surface: plan, memory: auto }
    implement:
      to: simplify
      x-qualitylayer: { surface: build, memory: auto }
    checks:
      x-qualitylayer:
        surface: checks
        suite: pre-pr
        loop: { maxRounds: 5 }
    reviews:
      x-qualitylayer:
        surface: reviews
        parallel: [code, security]
    verify:
      outputs: The result, and how it was proven
      x-qualitylayer: { surface: verify, suite: pre-pr }`,
    notes: [
      "The prompt says what you review there. Your agent draws the page for it.",
      "QualityLayer runs the checks itself; fresh agents do the reviews.",
      "A blocking finding goes back to Implement, at most maxRounds times.",
    ],
  },
  {
    id: "blocks",
    label: "Building blocks",
    file: ".qualitylayer/factories/delivery/factory.yaml",
    icon: Blocks,
    summary: "These lists replace the checks and parallel reviews. Keep the entries you still need.",
    code: `x-qualitylayer:
  checks:
    suites:
      pre-pr:
        steps:
          - { use: project-checks, onFail: loop-to-implement }
          - { use: qlty, with: { failOnNew: true } }
          - { use: betterleaks, onFail: loop-to-implement }
  reviews:
    sql:
      component: ql/review/sql-query-plan
      when: { changed: ["**/migrations/**", "**/*.sql"] }

blueprint:
  stages:
    reviews:
      x-qualitylayer: { parallel: [code, security, adversarial, sql] }`,
    notes: [
      "The SQL review runs only when a migration or query changed.",
      "Every block is open source (Apache-2.0): copy one and change it.",
    ],
  },
  {
    id: "automations",
    label: "Automations",
    file: ".qualitylayer/factories/watcher/factory.yaml",
    icon: Zap,
    summary: "Pull request watcher checks your open pull requests every five minutes.",
    code: `x-qualitylayer:
  profile: 1
  kind: automation
  triggers:
    localActivation: required
    dispatchMode: run-log  # a report under Runs, no Task
    missed: coalesce       # merges ticks missed while sleeping
    overlap: skip
    minPlanLeftPercent: 10 # pauses when local plan quota is low

blueprint:
  start: { to: triage }
  stages:
    triage:
      worker: lead
      prompt: { file: stages/triage.md }
      outputs: What changed, and what needs you
      to: end
      x-qualitylayer: { surface: stage, memory: read-only }`,
    notes: [
      "Turn on the watcher separately on each computer.",
      "It only reads. You push, reply and merge.",
    ],
  },
];


export default function FactoryCodeExplorer() {
  const { theme } = useTheme();
  const [active, setActive] = useState<TabId>("factory");
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const watcher = active === "automations";
  const current = TABS.find((tab) => tab.id === active) ?? TABS[0];

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = listTarget(event.key, index, TABS.length);
    if (next === undefined) return;
    event.preventDefault();
    setActive(TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <section id="factory-code" className="ed-section mx-wrap" aria-labelledby="fx-h">
      <div className="ed-head">
        <h2 id="fx-h">Define your factory in YAML</h2>
        <p>A factory defines the steps, the checks and where it stops for you. Standard needs no YAML. For your own, start from one of 16 blueprints, change its stages and share it in Git. Those marked Preview are still being tested.</p>
      </div>
      <div className="fx-card">
        <div className="fx-tabs" role="tablist" aria-label="Parts of a factory">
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
              <span className="fx-badge">Open Factory Spec</span>
            </div>
            <p className="fx-summary">{current.summary}</p>
            <ScrollPre key={current.id} className="fx-pre" name={current.file}><code>{current.code}</code></ScrollPre>
            <ul className="fx-notes">
              {current.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          </div>
          <figure className="fx-preview" aria-label="Factory blueprint preview">
            {watcher ? (
              <div className="fx-watcher">
                <strong>Every five minutes</strong>
                <ArrowDown aria-hidden="true" />
                <strong>Check your open pull requests</strong>
                <span>No changes? The watcher stops here.</span>
                <ArrowDown aria-hidden="true" />
                <strong>Read the report in Runs</strong>
                <span>No task opens. Nothing is posted.</span>
              </div>
            ) : (
              <img
                src={`/img/factory-blueprint-${theme}.svg`}
                alt="The factory's Blueprint: Start, Plan with your approval, Implement, Checks and reviews with a way back for fixes, Verify with your approval, then the pull request."
                width={760}
                height={684}
                loading="lazy"
                decoding="async"
              />
            )}
            <figcaption className="fx-cap">
              <span>{watcher ? "Pull request watcher" : "Feature delivery"}</span>
              <a className="ed-link" href={watcher ? "/docs/factories/triggers" : "/docs/factories"}>Factory docs<ArrowRight size={15} aria-hidden="true" /></a>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
