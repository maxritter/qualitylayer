/**
 * The workflow as the home page tells it: the three steps under the hero, and the same three plus
 * the pull request in the tour. Each `id` is also the step's anchor and screenshot name.
 */

/** Who acts in a step, in the App's colours: amber when you decide, blue when agents work, violet when agents check. */
export type Who = "you" | "agent" | "check";
export type Step = { id: string; name: string; who: Who; approve: boolean; line: string; text: string; does: string[]; alt: string };

export const WHO: Record<Who, string> = { you: "You decide", agent: "Agents work", check: "Agents check" };

export const STEPS: Step[] = [
  { id: "plan", name: "Plan", who: "you", approve: true, line: "Agree on it before any code", text: "Your agent reads the code, asks what only you can answer and writes a visual Plan.", does: ["Questions, each with a recommended answer", "Diagrams and clickable mockups", "Done means lists what you’ll check before approval"], alt: "The Plan's limit question: keep serving or block requests, with facts and a diagram for the recommended choice, beside Claude Code's conversation" },
  { id: "implement", name: "Implement", who: "agent", approve: false, line: "Build it test first", text: "Your agent builds the approved Plan in small slices.", does: ["A failing test before each change", "Slices tick off as their checks pass", "Nothing is committed unless you ask"], alt: "The billing build: checklist items progressing test first beside the agent session" },
  { id: "verify", name: "Verify", who: "check", approve: true, line: "Check it, then review it", text: "Your checks run locally. On larger or security-sensitive changes, a separate agent reviews the result.", does: ["Tests, code health and security scans", "Proof for each Done means point", "The diff, and screens Before and After"], alt: "Verify for the billing change: the summary, change groups with viewed progress, and final approval" },
  { id: "pull-request", name: "Pull request", who: "agent", approve: false, line: "Follow it until it is merged", text: "One confirmation commits, pushes and opens it. Your agent fixes failing checks and drafts replies to reviewers. You merge.", does: [], alt: "Pull request #412: two review threads and a failing check, above the pull request's checks and reviews" },
];

/** The three steps of every change; the pull request follows them. */
export const WORKFLOW_STEPS = STEPS.slice(0, 3);

/** The step the tour opens on. */
export const FIRST_STEP = "plan";

/** The hero showcase plays one chapter per step; its caption after Approve is the pull request. */
export const STEP_OF_CHAPTER: Record<string, string> = { plan: "plan", implement: "implement", verify: "verify", "pull-request": "pull-request" };
