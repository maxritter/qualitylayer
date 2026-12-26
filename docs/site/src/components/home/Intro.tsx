/** After the hero: the agents QualityLayer works with, the models you already pay for, the skills it adds and where it runs. */
import type { LucideIcon } from "lucide-react";
import { ArrowLeft, ArrowRight, FileText, KeyRound, Laptop, MessageCircle, Palette, ShieldCheck, SquareTerminal, Workflow } from "lucide-react";
import type { NativeAgent } from "@ql/core/agents/ids";
import { AGENT_LOGOS } from "@ql/ui/kit/marks/agent-logos";
import { SHOWN_AGENTS } from "@/lib/shown-agents";

type Chip = [label: string, icon: string];


/** An agent's own logo, drawn as the App's AgentMark draws it; only the drawings are imported, not the agent registry. */
const Logo = ({ agent }: { agent: NativeAgent }) => {
  const logo = AGENT_LOGOS[agent];
  return (
    <span className="mx-logo" data-agent={agent} aria-hidden="true">
      <svg viewBox={logo.viewBox} focusable="false">
        {logo.paths.map((path) => <path key={path.d} d={path.d} fill="currentColor" fillRule={path.fillRule} opacity={path.soft ? 0.32 : undefined} />)}
      </svg>
    </span>
  );
};

const MODELS: Chip[] = [
  ["Opus 5.6", "cpu"],
  ["Sonnet 5.6", "cpu"],
  ["Fable 5.2", "cpu"],
  ["Haiku 5.5", "cpu"],
  ["GPT-6.3 Astra", "cpu"],
  ["Grok 4.7", "cpu"],
  ["Gemini 4 Neon", "cpu"],
];

/** From where you work to the files you keep: what QualityLayer connects, all inside one dashed frame, your computer. */
const CHAIN: { icon: LucideIcon | "mark"; title: string; text: string; chips: string[]; ql?: true }[] = [
  { icon: Laptop, title: "Where you work", text: "Your task on the left, your agent on the right.", chips: ["QualityLayer App", "Browser"] },
  { icon: KeyRound, title: "Your agent", text: "It runs as its own program in its own terminal.", chips: ["Your login", "Your models"] },
  { icon: "mark", title: "QualityLayer", text: "Questions, pages and code beside your agent.", chips: ["Pages", "Conversation"], ql: true },
  { icon: FileText, title: "Your repository", text: "Pages, plans and test runs are files you can read, diff and commit.", chips: ["Plan", "Test runs"] },
];

/** The other skills, each with something a person would say to their agent (Max approved the section, 2 November 2026). */
const SKILLS: { icon: LucideIcon; title: string; ask: string }[] = [
  { icon: Workflow, title: "Plan and build", ask: "Using QualityLayer, add rate limits to the export API." },
  { icon: MessageCircle, title: "Chat", ask: "Using QualityLayer, chat about the billing refactor." },
  { icon: Palette, title: "Designs", ask: "Open the settings design in my browser." },
  { icon: ShieldCheck, title: "Security", ask: "Scan this repository for leaked secrets." },
  { icon: Laptop, title: "Tasks", ask: "Show my open tasks." },
];

type Line = { kind: "you" | "did"; text: string } | { kind: "msg"; from: NativeAgent; label: string; verdict?: string; text: string };

/** An example cross-model second opinion during Verify, labelled as an example on the page. */
const EXCHANGE: { agent: NativeAgent; name: string; lines: Line[] }[] = [
  {
    agent: "claude-code",
    name: "Claude Code",
    lines: [
      { kind: "you", text: "Using QualityLayer, add rate limits to the export API." },
      { kind: "did", text: "Built the change and ran ql verify." },
      { kind: "msg", from: "codex", label: "Second opinion · Codex", verdict: "1 finding", text: "The limit resets per process, not per account." },
      { kind: "did", text: "Fixed it and ran the checks again." },
    ],
  },
  {
    agent: "codex",
    name: "Codex",
    lines: [
      { kind: "msg", from: "claude-code", label: "Second opinion", text: "Review the diff on feat/export-limits." },
      { kind: "did", text: "Read the diff and ran its tests." },
      { kind: "msg", from: "codex", label: "Reply to Claude Code", verdict: "1 finding", text: "The limit resets per process, not per account." },
    ],
  },
];

const Session = ({ agent, name, lines }: (typeof EXCHANGE)[number]) => (
  <div className="sk-win" data-agent={agent}>
    <div className="sk-bar"><span className="sk-logo"><Logo agent={agent} /></span><b>{name}</b><span className="sk-path">export-api</span></div>
    <ol className="sk-log">
      {lines.map((line) => line.kind === "msg" ? (
        <li key={line.label + line.text} className="sk-msg" data-from={line.from}><small>{line.label}</small>{line.verdict ? <span className="sk-verdict">{line.verdict}</span> : null}{line.text}</li>
      ) : (
        <li key={line.text} className={`sk-${line.kind}`}>{line.text}</li>
      ))}
    </ol>
  </div>
);

const Icon = ({ name }: { name: string }) => <i className={`mx-ic mx-i-${name}`} aria-hidden="true" />;

/** One still row of chips, listed once: the list is the text, so screen readers need no second sentence. */
const Chips = ({ chips, label }: { chips: Chip[]; label: string }) => (
  <ul className="mx-chips" aria-label={label}>
    {chips.map(([name, icon]) => (
      <li key={name} className="mx-chip">
        <Icon name={icon} />
        {name}
      </li>
    ))}
  </ul>
);

export default function Intro() {
  return (
    <>
      <section id="agents" className="mx-wrap mx-sec mx-with" aria-labelledby="with-h">
        <div>
          <h2 id="with-h" className="mx-h2">Works with the agents you already use</h2>
          <p className="mx-lead">Work in the App, browser, terminal or IDE: almost everything the App does, your agent can do too. <a href="/docs/agents/other">The CLI connects other agents.</a></p>
        </div>
        <ul className="mx-withg">
          {SHOWN_AGENTS.map(([label, agent]) => (
            <li key={label} className="mx-wi" data-agent={agent}><Logo agent={agent} /><b>{label}</b></li>
          ))}
        </ul>
        <div className="mx-own">
          <div>
            <h3>With the models you already pay for</h3>
            <p>Use your subscription or an API key, and pick a model for each job.</p>
          </div>
          <Chips chips={MODELS} label="Models" />
        </div>
        <div className="mx-own mx-own-ask">
          <div>
            <h3>Ask in plain words</h3>
            <p>Your agent gets these five skills. Any language works. <a href="/docs/agents/native#the-six-skills">More about the skills</a></p>
          </div>
          <ul className="sk-more" aria-label="Skills, with what you say">
            {SKILLS.map(({ icon: Glyph, title, ask }) => (
              <li key={title}><span className="mx-tile" aria-hidden="true"><Glyph size={20} strokeWidth={1.75} /></span><b>{title}</b><q>{ask}</q></li>
            ))}
          </ul>
        </div>
      </section>

      {/* Right after the agents and their models: the skills QualityLayer adds to them, led by cross-model second opinion in Verify. */}
      <section id="skills" data-screen-label="Skills" className="mx-wrap mx-sec" aria-labelledby="skills-h">
        <div className="mx-head">
          <h2 id="skills-h" className="mx-h2">Independent review across models</h2>
          <p className="mx-lead">Turn on a second opinion, and another model reviews the change before you approve it.</p>
        </div>
        <figure className="sk-stage" aria-label="Example: Codex reviews a change built by Claude Code">
          <span className="sk-tag">Example</span>
          <Session {...EXCHANGE[0]} />
          <div className="sk-wire" aria-hidden="true">
            <span className="sk-hop">Review <ArrowRight size={14} strokeWidth={1.75} /></span>
            <span className="sk-hop"><ArrowLeft size={14} strokeWidth={1.75} /> Reply</span>
          </div>
          <Session {...EXCHANGE[1]} />
        </figure>
      </section>
    </>
  );
}

/** From where you work to the files you keep, all inside one dashed frame, your computer. */
export function LocalChain() {
  return (
    <div className="mx-local">
      <span className="mx-local-tag"><Laptop size={15} strokeWidth={1.75} aria-hidden="true" />Your computer</span>
      <ol className="mx-chain">
        {CHAIN.map(({ icon: Glyph, title, text, chips, ql }, i) => (
          <li key={title} className={ql ? "ql" : undefined}>
            <span className="mx-tile" aria-hidden="true">{Glyph === "mark" ? <span className="mx-tile-mark" /> : <Glyph size={20} strokeWidth={1.75} />}</span>
            <b>{title}</b>
            <span className="mx-chain-text">{text}</span>
            {chips.length ? <span className="mx-chain-chips">{chips.map((chip) => <span key={chip}>{chip}</span>)}</span> : null}
            {i < CHAIN.length - 1 ? <span className="mx-chain-arrow" aria-hidden="true"><ArrowRight size={14} strokeWidth={2} /></span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
