/** The workflow graph's nodes and its example run: what each node is, the beats of the run, and the hook that plays them. */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Check, CodeXml, Eye, FlaskConical, GitMerge, GitPullRequest, MessageSquare, Network, Palette, ScanEye, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import type { Who } from "@/lib/steps";

export type NodeId = "ask" | "plan" | "approve" | "implement" | "checks" | "security" | "review" | "design" | "second" | "look" | "pr" | "merge";
type Node = { id: NodeId; name: string; who: Who; icon: LucideIcon; about: string };

/** What each node is, in the words the tour and the Verify guide already use. A new check is added here, in the README graph and on the Verify docs page together. */
export const NODES: Record<NodeId, Node> = {
  ask: { id: "ask", name: "You ask", who: "you", icon: MessageSquare, about: "Describe the change in plain words, or start from an issue link." },
  plan: { id: "plan", name: "Plan", who: "agent", icon: Network, about: "Your agent reads the code, asks what only you can answer and writes one Plan with diagrams and clickable screens." },
  approve: { id: "approve", name: "You approve", who: "you", icon: Check, about: "The one approval before any code." },
  implement: { id: "implement", name: "Implement", who: "agent", icon: CodeXml, about: "A clean build checklist, a failing test before each change, and zero auto-commits." },
  checks: { id: "checks", name: "Checks", who: "check", icon: FlaskConical, about: "Your project's tests, types and linters, with code health and security scans. Every result is recorded." },
  security: { id: "security", name: "Security review", who: "check", icon: ShieldCheck, about: "A separate agent checks inputs, access and secrets." },
  review: { id: "review", name: "Independent review", who: "check", icon: ScanEye, about: "An agent that did not write the code runs the change against every Done means point." },
  design: { id: "design", name: "Design review", who: "check", icon: Palette, about: "A separate agent checks each finished design." },
  second: { id: "second", name: "Second opinion", who: "check", icon: Users, about: "Another coding agent reads the change. Optional." },
  look: { id: "look", name: "You review", who: "you", icon: Eye, about: "The finished change: code diffs, Before/After screens and each point as it ran. You approve it." },
  pr: { id: "pr", name: "Pull request", who: "agent", icon: GitPullRequest, about: "Your agent fixes failing checks and routine review threads." },
  merge: { id: "merge", name: "You merge", who: "you", icon: GitMerge, about: "Merging stays yours." },
};

/** Left to right: a column is one node, or the reviewers that run side by side. */
export const COLUMNS: NodeId[][] = [["ask"], ["plan"], ["approve"], ["implement"], ["checks"], ["security", "review", "design", "second"], ["look"], ["pr"], ["merge"]];
const ORDER = COLUMNS.flat();

export type Rail = "review" | "pr" | null;
/** One moment of the example run: the nodes at work, the one sent back, the way back that is in use, and its line. */
type Beat = { now: NodeId[]; back?: NodeId; rail?: Rail; who: Who; say: string };

/** The demo's billing change: twelve points, two check passes, pull request #412. */
const RUN: Beat[] = [
  { now: ["ask"], who: "you", say: "You ask for usage-based billing." },
  { now: ["plan"], who: "agent", say: "Your agent reads the code, asks four questions and writes the Plan." },
  { now: ["approve"], who: "you", say: "You approve the Plan." },
  { now: ["implement"], who: "agent", say: "Your agent works through the checklist, a failing test before each change." },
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

export type State = "rest" | "todo" | "now" | "done" | "back";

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

export type Line = { who: Who | null; lead: string | null; text: string };

/** The line under the graph: the picked node, else the beat on show, else the hint or the run's ending. */
function lineFor(picked: NodeId | null, current: Beat | null, ended: boolean): Line {
  if (picked) return { who: NODES[picked].who, lead: NODES[picked].name, text: NODES[picked].about };
  if (current) return { who: current.who, lead: null, text: current.say };
  return { who: null, lead: null, text: ended ? ENDED : HINT };
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The run plays once when the graph scrolls into view, unless the visitor asked for less motion. */
function usePlayOnView(root: RefObject<HTMLDivElement | null>, play: () => void) {
  const seen = useRef(false);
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
  }, [root, play]);
}

/** The example run's state: the beat on show (null while the graph rests), whether it plays, and the picked node. */
export function useWorkflowRun(root: RefObject<HTMLDivElement | null>) {
  const [beat, setBeat] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [picked, setPicked] = useState<NodeId | null>(null);
  const [ended, setEnded] = useState(false);

  const play = useCallback((from = 0) => { setPicked(null); setBeat(from); setPlaying(true); }, []);
  usePlayOnView(root, play);

  useEffect(() => {
    if (!playing || beat === null) return;
    const timer = window.setTimeout(() => {
      if (beat + 1 < RUN.length) setBeat(beat + 1);
      else { setPlaying(false); setBeat(null); setEnded(true); }
    }, BEAT_MS);
    return () => window.clearTimeout(timer);
  }, [playing, beat]);

  const current = beat === null ? null : RUN[beat];
  return {
    beat,
    playing,
    picked,
    play,
    states: statesAt(beat),
    rail: (current?.rail ?? null) as Rail,
    line: lineFor(picked, current, ended),
    pick: (id: NodeId) => { setPlaying(false); setPicked(picked === id ? null : id); },
    toggle: () => { if (!playing) setPicked(null); setPlaying(!playing); },
  };
}
