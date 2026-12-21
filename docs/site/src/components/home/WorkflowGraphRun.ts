/** The workflow graph's nodes and its example run: Standard factory and Custom YAML modes. */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Check, CodeXml, Eye, FlaskConical, GitMerge, GitPullRequest, MessageSquare, Network, Palette, ScanEye, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import type { Who } from "@/lib/steps";

export type FactoryMode = "standard" | "custom";
export type NodeId = "ask" | "plan" | "approve" | "implement" | "checks" | "security" | "review" | "design" | "second" | "look" | "pr" | "merge";
type Node = { id: NodeId; name: string; who: Who; icon: LucideIcon; about: string };

/** What each node is in the Standard factory. */
export const NODES: Record<NodeId, Node> = {
  ask: { id: "ask", name: "You ask", who: "you", icon: MessageSquare, about: "Describe the change in plain words, or start from an issue link." },
  plan: { id: "plan", name: "Plan", who: "agent", icon: Network, about: "Your agent reads the code, asks what only you can answer and writes one Plan with diagrams and clickable screens." },
  approve: { id: "approve", name: "You approve", who: "you", icon: Check, about: "The one approval before any code." },
  implement: { id: "implement", name: "Implement", who: "agent", icon: CodeXml, about: "Slice by slice, a failing test before each change. Commits stay yours." },
  checks: { id: "checks", name: "Checks", who: "check", icon: FlaskConical, about: "Zero-token engine runs tests, types, linters, qlty and security scans. Every result is recorded." },
  security: { id: "security", name: "Security review", who: "check", icon: ShieldCheck, about: "A separate agent checks inputs, access and secrets." },
  review: { id: "review", name: "Independent review", who: "check", icon: ScanEye, about: "An agent that did not write the code runs the change against every Done means point." },
  design: { id: "design", name: "Design review", who: "check", icon: Palette, about: "A separate agent checks each finished design." },
  second: { id: "second", name: "Second opinion", who: "check", icon: Users, about: "Another coding agent reads the change. Optional." },
  look: { id: "look", name: "Approve", who: "you", icon: Eye, about: "Review diffs, Before/After screens and proof of each point. Approval is separate from creating a PR." },
  pr: { id: "pr", name: "Create PR", who: "agent", icon: GitPullRequest, about: "You confirm pushing and opening the PR separately. Agents then handle failing checks and review threads." },
  merge: { id: "merge", name: "You merge", who: "you", icon: GitMerge, about: "Merging stays yours." },
};

const CUSTOM_LABELS: Partial<Record<NodeId, { name?: string; about?: string }>> = {
  ask: { name: "Trigger / task", about: "Starts from the App, CLI, Board, Jira link, or a sleep-safe local schedule." },
  checks: { name: "Pre-PR suite", about: "0-token suite: project-checks, qlty, betterleaks, osv-scanner, zizmor and opengrep." },
  review: { name: "Code review", about: "Parallel cross-family review anchored to file and line." },
  second: { name: "Adversarial", about: "Extra review stage enabled when riskyChange is true in factory.yaml." },
  look: { name: "Approve", about: "Verify gate confirms proof on the final tree before publishing." },
  pr: { name: "Create PR", about: "Separate publish confirmation: pushes, opens the PR and activates pr-watcher." },
};

export function nodeForMode(id: NodeId, mode: FactoryMode): Node {
  const base = NODES[id];
  if (mode === "standard") return base;
  const override = CUSTOM_LABELS[id];
  return override ? { ...base, ...override } : base;
}

/** Left to right: a column is one node, or the reviewers that run side by side. */
export const COLUMNS: NodeId[][] = [["ask"], ["plan"], ["approve"], ["implement"], ["checks"], ["security", "review", "design", "second"], ["look"], ["pr"], ["merge"]];
const ORDER = COLUMNS.flat();

export type Rail = "review" | "pr" | null;
type Beat = { now: NodeId[]; back?: NodeId; rail?: Rail; who: Who; say: string };

const STANDARD_RUN: Beat[] = [
  { now: ["ask"], who: "you", say: "You ask for usage-based billing." },
  { now: ["plan"], who: "agent", say: "Your agent reads the code, asks four questions and writes the Plan." },
  { now: ["approve"], who: "you", say: "You approve the Plan." },
  { now: ["implement"], who: "agent", say: "Your agent works through the checklist, a failing test before each change." },
  { now: ["checks"], who: "check", say: "Zero-token engine runs tests, types, linters, qlty and security scans." },
  { now: ["security", "review", "design", "second"], who: "check", say: "Agents that did not write the code run the change against twelve points." },
  { now: [], back: "review", rail: "review", who: "check", say: "Independent review sends it back: a retried request was metered twice." },
  { now: ["implement"], rail: "review", who: "agent", say: "The build agent fixes it and adds a regression test." },
  { now: ["checks"], who: "check", say: "The checks run again." },
  { now: ["review"], who: "check", say: "Only the failed point and the changed lines are reviewed again." },
  { now: ["look"], who: "you", say: "Twelve of twelve points proven. You approve the verified change." },
  { now: ["pr"], who: "agent", say: "You confirm Create PR separately. Pull request #412 opens." },
  { now: ["merge"], who: "you", say: "You merge." },
];

const CUSTOM_RUN: Beat[] = [
  { now: ["ask"], who: "you", say: "Jira link starts .qualitylayer/factories/delivery.yaml in a local worktree." },
  { now: ["plan"], who: "agent", say: "Planner drafts custom Plan sections and visual mockups." },
  { now: ["approve"], who: "you", say: "You approve the Plan." },
  { now: ["implement"], who: "agent", say: "Fresh build session implements the change and runs Simplify." },
  { now: ["checks"], who: "check", say: "0-token pre-PR suite runs project-checks, qlty, betterleaks, osv and opengrep." },
  { now: ["security", "review", "design", "second"], who: "check", say: "Parallel reviews run with concurrency max 3." },
  { now: [], back: "review", rail: "review", who: "check", say: "Blocking finding triggers fix round 1 of maxRounds: 3." },
  { now: ["implement"], rail: "review", who: "agent", say: "Build session patches the finding and adds a regression test." },
  { now: ["checks"], who: "check", say: "Pre-PR suite re-runs on the exact tree with zero model tokens." },
  { now: ["review"], who: "check", say: "Code review confirms the fix. All blocking findings are clear." },
  { now: ["look"], who: "you", say: "You approve the verified change." },
  { now: ["pr"], who: "agent", say: "You confirm Create PR separately. pr-watcher follows checks and threads." },
  { now: ["merge"], who: "you", say: "You merge. Agents never push or merge without you." },
];

const HINT = "Pick a step to see what happens there.";
const ENDED = "Two rounds of checks before the change reached you.";
const BEAT_MS = 2100;

export type State = "rest" | "todo" | "now" | "done" | "back";

function statesAt(beat: number | null, run: Beat[]): Record<NodeId, State> {
  const all = (state: State) => Object.fromEntries(ORDER.map((id) => [id, state])) as Record<NodeId, State>;
  if (beat === null) return all("rest");
  const states = all("todo");
  for (let i = 0; i <= beat; i++) {
    const { now, back } = run[i];
    for (const id of ORDER) if (states[id] === "now") states[id] = "done";
    if (back) states[back] = "back";
    for (const id of now) states[id] = "now";
    if (i > 0 && run[i - 1].back && now.includes("implement")) states.checks = "todo";
  }
  return states;
}

export type Line = { who: Who | null; lead: string | null; text: string };

function lineFor(picked: NodeId | null, current: Beat | null, ended: boolean, mode: FactoryMode): Line {
  if (picked) {
    const node = nodeForMode(picked, mode);
    return { who: node.who, lead: node.name, text: node.about };
  }
  if (current) return { who: current.who, lead: null, text: current.say };
  return { who: null, lead: null, text: ended ? ENDED : HINT };
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

export function useWorkflowRun(root: RefObject<HTMLDivElement | null>) {
  const [mode, setModeState] = useState<FactoryMode>("standard");
  const [beat, setBeat] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [picked, setPicked] = useState<NodeId | null>(null);
  const [ended, setEnded] = useState(false);

  const run = mode === "standard" ? STANDARD_RUN : CUSTOM_RUN;
  const play = useCallback((from = 0) => { setPicked(null); setBeat(from); setPlaying(true); }, []);
  usePlayOnView(root, play);

  useEffect(() => {
    if (!playing || beat === null) return;
    const timer = window.setTimeout(() => {
      if (beat + 1 < run.length) setBeat(beat + 1);
      else { setPlaying(false); setBeat(null); setEnded(true); }
    }, BEAT_MS);
    return () => window.clearTimeout(timer);
  }, [playing, beat, run.length]);

  const setMode = (next: FactoryMode) => {
    if (next === mode) return;
    setModeState(next);
    setPlaying(false);
    setBeat(null);
    setPicked(null);
    setEnded(false);
  };

  const current = beat === null ? null : run[beat];
  return {
    mode,
    setMode,
    beat,
    playing,
    picked,
    play,
    states: statesAt(beat, run),
    rail: (current?.rail ?? null) as Rail,
    line: lineFor(picked, current, ended, mode),
    pick: (id: NodeId) => { setPlaying(false); setPicked(picked === id ? null : id); },
    toggle: () => { if (!playing) setPicked(null); setPlaying(!playing); },
  };
}
