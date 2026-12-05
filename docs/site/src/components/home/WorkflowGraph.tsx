/** One change from request to merge as a graph: who acts at each node, the way back for a fix, and the two approvals. */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, CodeXml, Eye, FlaskConical, GitMerge, GitPullRequest, MessageSquare, Network, Palette, Pause, Play, RotateCcw, ScanEye, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import type { Who } from "@/lib/steps";
import "@/styles/editorial.css";
import "@/styles/workflow-graph.css";

type NodeId = "ask" | "plan" | "approve" | "implement" | "checks" | "security" | "review" | "design" | "second" | "look" | "pr" | "merge";
type Node = { id: NodeId; name: string; who: Who; icon: LucideIcon; about: string };

/** What each node is, in the words the tour and the Verify guide already use. A new check is added here, in the README graph and on the Verify docs page together. */
const NODES: Record<NodeId, Node> = {
  ask: { id: "ask", name: "You ask", who: "you", icon: MessageSquare, about: "Describe the change in plain words, or start from an issue link." },
  plan: { id: "plan", name: "Plan", who: "agent", icon: Network, about: "Your agent reads the code, asks what only you can answer and writes one Plan with diagrams and clickable screens." },
  approve: { id: "approve", name: "You approve", who: "you", icon: Check, about: "The one approval before any code." },
  implement: { id: "implement", name: "Implement", who: "agent", icon: CodeXml, about: "Slices and task cards, a failing test before each change, independent slices in parallel." },
  checks: { id: "checks", name: "Checks", who: "check", icon: FlaskConical, about: "Your project's tests, types and linters, with code health and security scans. Every result is recorded." },
  security: { id: "security", name: "Security review", who: "check", icon: ShieldCheck, about: "A separate agent checks inputs, access and secrets." },
  review: { id: "review", name: "Independent review", who: "check", icon: ScanEye, about: "An agent that did not write the code runs the change against every Done means point." },
  design: { id: "design", name: "Design review", who: "check", icon: Palette, about: "A separate agent checks each finished design." },
  second: { id: "second", name: "Second opinion", who: "check", icon: Users, about: "Another coding agent reads the change. Optional." },
  look: { id: "look", name: "You review", who: "you", icon: Eye, about: "The finished change: ordered slices, screens and each point as it ran. You approve it." },
  pr: { id: "pr", name: "Pull request", who: "agent", icon: GitPullRequest, about: "Your agent fixes failing checks and routine review threads." },
  merge: { id: "merge", name: "You merge", who: "you", icon: GitMerge, about: "Merging stays yours." },
};

/** Left to right: a column is one node, or the reviewers that run side by side. */
const COLUMNS: NodeId[][] = [["ask"], ["plan"], ["approve"], ["implement"], ["checks"], ["security", "review", "design", "second"], ["look"], ["pr"], ["merge"]];
const ORDER = COLUMNS.flat();

type Rail = "review" | "pr" | null;
/** One moment of the example run: the nodes at work, the one sent back, the way back that is in use, and its line. */
type Beat = { now: NodeId[]; back?: NodeId; rail?: Rail; who: Who; say: string };

/** The demo's billing change: twelve points, eleven slices, two rounds, pull request #412. */
const RUN: Beat[] = [
  { now: ["ask"], who: "you", say: "You ask for usage-based billing." },
  { now: ["plan"], who: "agent", say: "Your agent reads the code, asks four questions and writes the Plan." },
  { now: ["approve"], who: "you", say: "You approve the Plan." },
  { now: ["implement"], who: "agent", say: "Agents build eleven slices, a failing test before each change." },
  { now: ["checks"], who: "check", say: "Tests, types, linters, code health and security scans run." },
  { now: ["security", "review", "design", "second"], who: "check", say: "Agents that did not write the code run the change against twelve points." },
  { now: [], back: "review", rail: "review", who: "check", say: "Independent review sends it back: a retried request was metered twice." },
  { now: ["implement"], rail: "review", who: "agent", say: "The build agent fixes it and adds a regression test." },
  { now: ["checks"], who: "check", say: "The checks run again." },
  { now: ["review"], who: "check", say: "Only the failed point and the changed lines are reviewed again." },
  { now: ["look"], who: "you", say: "Twelve of twelve points proven. You review the finished change and approve." },
  { now: ["pr"], who: "agent", say: "Pull request #412 opens. Five checks pass." },
  { now: ["merge"], who: "you", say: "You merge." },
];
/** Under the graph before a run has played, and after one has. */
const HINT = "Pick a step to see what happens there.";
const ENDED = "Two rounds of checks before the change reached you.";
const BEAT_MS = 2100;

type State = "rest" | "todo" | "now" | "done" | "back";

/** Every node's state at a beat; before and after the run the whole graph rests in its colours. */
function statesAt(beat: number | null): Record<NodeId, State> {
  const all = (state: State) => Object.fromEntries(ORDER.map((id) => [id, state])) as Record<NodeId, State>;
  if (beat === null) return all("rest");
  const states = all("todo");
  for (let i = 0; i <= beat; i++) {
    const { now, back } = RUN[i];
    for (const id of ORDER) if (states[id] === "now") states[id] = "done";
    // A reviewer that sent the change back waits there until it reviews again.
    if (back) states[back] = "back";
    for (const id of now) states[id] = "now";
    // The fix starts the round again: the checks and the reviewer that failed are open once more.
    if (i > 0 && RUN[i - 1].back && now.includes("implement")) states.checks = "todo";
  }
  return states;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function WorkflowGraph() {
  // null: the run is not playing and the graph rests. A number: the beat on show.
  const [beat, setBeat] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [picked, setPicked] = useState<NodeId | null>(null);
  const [ended, setEnded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const seen = useRef(false);

  const play = useCallback((from = 0) => { setPicked(null); setBeat(from); setPlaying(true); }, []);

  // The run plays once when the graph scrolls into view, unless the visitor asked for less motion.
  useEffect(() => {
    const el = root.current;
    if (!el || reducedMotion() || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || seen.current) return;
      seen.current = true;
      play();
    }, { threshold: 0.6 });
    watch.observe(el);
    return () => watch.disconnect();
  }, [play]);

  useEffect(() => {
    if (!playing || beat === null) return;
    const timer = window.setTimeout(() => {
      if (beat + 1 < RUN.length) setBeat(beat + 1);
      else { setPlaying(false); setBeat(null); setEnded(true); }
    }, BEAT_MS);
    return () => window.clearTimeout(timer);
  }, [playing, beat]);

  const states = statesAt(beat);
  const current = beat === null ? null : RUN[beat];
  const rail: Rail = current?.rail ?? null;
  const about = picked ? NODES[picked] : null;
  const line = about ? { who: about.who, lead: about.name, text: about.about } : current ? { who: current.who, lead: null, text: current.say } : { who: null, lead: null, text: ended ? ENDED : HINT };

  const pick = (id: NodeId) => { setPlaying(false); setPicked(picked === id ? null : id); };
  const node = (id: NodeId, row = false) => {
    const { name, who, icon: Glyph } = NODES[id];
    return (
      <button key={id} type="button" className={row ? "wg-node wg-row" : "wg-node"} data-who={who} data-state={states[id]} aria-pressed={picked === id} onClick={() => pick(id)}>
        <span className="wg-tile" aria-hidden="true"><Glyph size={row ? 16 : 22} strokeWidth={1.75} /></span>
        <span className="wg-name">{name}</span>
      </button>
    );
  };
  /** A connector is lit once the run has reached the column it leads to. */
  const reached = (ids: NodeId[]) => ids.some((id) => states[id] !== "todo");

  return (
    <section id="checks" className="ed-section mx-wrap" aria-labelledby="wg-h">
      <div className="ed-head">
        <h2 id="wg-h">One change, from request to merge</h2>
        <p>Agents build and check. A point that fails goes back for a fix before the change reaches you.</p>
      </div>
      <div className="wg" ref={root} data-run={beat !== null ? "" : undefined} data-rail={rail ?? undefined}>
        <div className="wg-bar">
          <p className="wg-tag">Example run · fictional billing change</p>
          <div className="wg-ctl">
            {beat !== null ? (
              <button type="button" className="wg-btn" onClick={() => { if (!playing) setPicked(null); setPlaying(!playing); }}>
                {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{playing ? "Pause" : "Continue"}
              </button>
            ) : null}
            <button type="button" className="wg-btn" onClick={() => play()}>
              {beat === null ? <Play size={15} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}{beat === null ? "Play the run" : "Start again"}
            </button>
          </div>
        </div>
        <ol className="wg-flow" aria-label="The steps of one change, in order">
          {COLUMNS.map((ids, i) => (
            <li key={ids[0]} className={ids.length > 1 ? "wg-col wg-group" : "wg-col"} style={{ "--wg-at": i + 1 } as CSSProperties} data-lit={i + 1 < COLUMNS.length && reached(COLUMNS[i + 1]) ? "" : undefined} data-next={COLUMNS[i + 1]?.length > 1 ? "group" : undefined}>
              {ids.length > 1 ? <div className="wg-box">{ids.map((id) => node(id, true))}</div> : node(ids[0])}
            </li>
          ))}
          <li className="wg-rail" aria-hidden="true">
            <i className="wg-rail-h" />
            <i className="wg-rail-a"><b>fix</b></i>
            <i className="wg-rail-b"><b>a point fails</b></i>
            <i className="wg-rail-c"><b>a check fails</b></i>
          </li>
        </ol>
        <p className="wg-sr">A point that fails in a review, or a failing check on the pull request, goes back to Implement for a fix and is checked again.</p>
        <p className="wg-now" data-who={line.who ?? undefined} aria-live="polite">{line.who ? <span className="ed-dot" aria-hidden="true" /> : null}<span>{line.lead ? <b>{line.lead}. </b> : null}{line.text}</span></p>
      </div>
      <div className="ed-outcome"><p>Verify turns to you once every point passes, with the evidence.</p><div><a className="ed-link" href="/docs/steps/verify">How Verify works</a></div></div>
    </section>
  );
}
