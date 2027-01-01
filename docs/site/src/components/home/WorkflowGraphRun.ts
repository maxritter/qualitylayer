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
  plan: { id: "plan", name: "Plan", who: "agent", icon: Network, about: "Your agent reads the code, asks what only you can answer and draws one page that shows what changes and how it works." },
  approve: { id: "approve", name: "You approve", who: "you", icon: Check, about: "Read the page, comment on any part of it, then approve. The one approval before any code." },
  implement: { id: "implement", name: "Implement", who: "agent", icon: CodeXml, about: "Your agent splits the Plan into slices, builds and tests them. You see each slice with its tasks, with Code beside it. Commits stay yours." },
  checks: { id: "checks", name: "Checks", who: "check", icon: FlaskConical, about: "Tests, types, linters, qlty and security scans run without model tokens. Every result is recorded." },
  security: { id: "security", name: "Security review", who: "check", icon: ShieldCheck, about: "A separate agent checks inputs, access and secrets." },
  review: { id: "review", name: "Independent review", who: "check", icon: ScanEye, about: "An agent that did not write the code runs the change against every point you approved, and reads the result page beside the code." },
  design: { id: "design", name: "Design review", who: "check", icon: Palette, about: "A separate agent checks each finished design." },
  second: { id: "second", name: "Second opinion", who: "check", icon: Users, about: "Another coding agent reads the change. Optional." },
  look: { id: "look", name: "Approve", who: "you", icon: Eye, about: "Read the result page: what was built, how it was tested and what the reviews found. One approval covers the page and the code beside it." },
  pr: { id: "pr", name: "Create PR", who: "agent", icon: GitPullRequest, about: "The one button after you approve. You read the text, taken from the result page, and confirm. Your agent then fixes failing checks and drafts replies to reviewers." },
  merge: { id: "merge", name: "You merge", who: "you", icon: GitMerge, about: "Merging stays yours." },
};

const CUSTOM_LABELS: Partial<Record<NodeId, { name?: string; about?: string }>> = {
  ask: { name: "Task or trigger", about: "Starts from the App, Board, the CLI, an issue link or a schedule on your computer." },
  checks: { name: "Your checks", about: "Your own list of checks, run without model tokens." },
  review: { name: "Code review", about: "Findings name the file and line. It runs beside the other reviews." },
  second: { name: "Extra review", about: "Runs when you mark the change as risky." },
  look: { name: "Approve", about: "Any stage can stop for you. You then get one page for that decision, and once code has changed, Code stands beside it." },
  pr: { name: "Create PR", about: "You confirm; it commits, pushes and opens the pull request." },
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
type Beat = { now: NodeId[]; back?: NodeId; rail?: Rail; who: Who; say: Record<FactoryMode, string> };

/** The example run, beat by beat: both factories take the same way and say it in their own words. */
const RUN: Beat[] = [
  {
    now: ["ask"], who: "you",
    say: {
      standard: "You ask for a fix: a slow bank charges customers twice.",
      custom: "A Jira link starts Feature delivery.",
    },
  },
  {
    now: ["plan"], who: "agent",
    say: {
      standard: "Your agent reads the code, asks four questions and draws one page.",
      custom: "Your agent draws the Plan page with the sections your factory asks for.",
    },
  },
  {
    now: ["approve"], who: "you",
    say: {
      standard: "You read the page and approve the Plan.",
      custom: "You read the page and approve the Plan.",
    },
  },
  {
    now: ["implement"], who: "agent",
    say: {
      standard: "Your agent builds the Plan in slices and tests each one.",
      custom: "Your agent builds the change, then simplifies it.",
    },
  },
  {
    now: ["checks"], who: "check",
    say: {
      standard: "Tests, types, linters, qlty and security scans run without model tokens.",
      custom: "Your own list of checks runs without model tokens.",
    },
  },
  {
    now: ["security", "review", "design", "second"], who: "check",
    say: {
      standard: "Agents that did not write the code check all seven results.",
      custom: "The reviews run side by side.",
    },
  },
  {
    now: [], back: "review", rail: "review", who: "check",
    say: {
      standard: "Independent review sends it back: two workers could charge the same payment twice.",
      custom: "A review finds a blocking problem and sends the change back.",
    },
  },
  {
    now: ["implement"], rail: "review", who: "agent",
    say: {
      standard: "The build agent fixes it and adds a regression test.",
      custom: "Your agent fixes it and adds a regression test.",
    },
  },
  {
    now: ["checks"], who: "check",
    say: {
      standard: "The checks run again.",
      custom: "The checks run again.",
    },
  },
  {
    now: ["review"], who: "check",
    say: {
      standard: "Only the failed point and the changed lines are reviewed again.",
      custom: "Only the review that failed reads it again.",
    },
  },
  {
    now: ["look"], who: "you",
    say: {
      standard: "One page: seven of seven results proven. You read it, look into the code and approve.",
      custom: "You read the result page, look into the code and approve.",
    },
  },
  {
    now: ["pr"], who: "agent",
    say: {
      standard: "You press Create pull request and confirm. Pull request #436 opens.",
      custom: "You confirm the pull request. Your agent watches its checks.",
    },
  },
  {
    now: ["merge"], who: "you",
    say: {
      standard: "You merge.",
      custom: "You merge. Agents never do.",
    },
  },
];

const HINT = "Pick a step to see what happens there.";
const ENDED = "The checks ran twice before the change reached you.";
const BEAT_MS = 2100;

export type State = "rest" | "todo" | "now" | "done" | "back";

function statesAt(beat: number | null): Record<NodeId, State> {
  const all = (state: State) => Object.fromEntries(ORDER.map((id) => [id, state])) as Record<NodeId, State>;
  if (beat === null) return all("rest");
  const states = all("todo");
  for (let i = 0; i <= beat; i++) {
    const { now, back } = RUN[i];
    for (const id of ORDER) if (states[id] === "now") states[id] = "done";
    if (back) states[back] = "back";
    for (const id of now) states[id] = "now";
    if (i > 0 && RUN[i - 1].back && now.includes("implement")) states.checks = "todo";
  }
  return states;
}

export type Line = { who: Who | null; lead: string | null; text: string };

function lineFor(picked: NodeId | null, current: Beat | null, ended: boolean, mode: FactoryMode): Line {
  if (picked) {
    const node = nodeForMode(picked, mode);
    return { who: node.who, lead: node.name, text: node.about };
  }
  if (current) return { who: current.who, lead: null, text: current.say[mode] };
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

  const setMode = (next: FactoryMode) => {
    if (next === mode) return;
    setModeState(next);
    setPlaying(false);
    setBeat(null);
    setPicked(null);
    setEnded(false);
  };

  const current = beat === null ? null : RUN[beat];
  return {
    mode,
    setMode,
    beat,
    playing,
    picked,
    play,
    states: statesAt(beat),
    rail: (current?.rail ?? null) as Rail,
    line: lineFor(picked, current, ended, mode),
    pick: (id: NodeId) => { setPlaying(false); setPicked(picked === id ? null : id); },
    toggle: () => { if (!playing) setPicked(null); setPlaying(!playing); },
  };
}
