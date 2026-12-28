/**
 * The workflow as the home page tells it: the three steps under the hero, and the same three plus
 * the pull request in the tour. Each `id` is also the step's anchor and screenshot name.
 */

/** Who acts in a step, in the App's colours: amber when you decide, blue when agents work, violet when agents check. */
export type Who = "you" | "agent" | "check";
export type Step = { id: string; name: string; who: Who; approve: boolean; line: string; text: string; does: string[]; alt: string };

export const WHO: Record<Who, string> = { you: "You decide", agent: "Agents work", check: "Agents check" };

export const STEPS: Step[] = [
  { id: "plan", name: "Plan", who: "you", approve: true, line: "Read one page before any code", text: "Your agent reads the code, asks what only you can answer and draws one page.", does: ["Everything that will change, before and after", "How it works, with a diagram where it helps, and what is left out", "Screens and examples you can try before any code"], alt: "The Plan page for usage-based billing: what changes and for whom, how it works, and Approve Plan at the top, beside Claude Code's conversation" },
  { id: "implement", name: "Implement", who: "agent", approve: false, line: "Build it test first", text: "Your agent builds the approved Plan step by step.", does: ["A failing test before each change", "Code beside the steps from the first one", "Nothing is committed unless you ask"], alt: "The steps of the billing build: finished ones ticked with their files, every step open down to its tasks, beside Claude Code's conversation" },
  { id: "verify", name: "Verify", who: "check", approve: true, line: "Read one page with the result", text: "Your tests, code health checks and security scans run locally. A separate agent reviews larger or security-sensitive changes.", does: ["What was built, with real screenshots", "What is different from the Plan, and what was tested", "Code beside the page, one approval for both"], alt: "The result page for usage-based billing: what is different from the Plan and the screens as built, with the switch to Code and Approve at the top" },
  { id: "pull-request", name: "Pull request", who: "agent", approve: false, line: "Follow it until it is merged", text: "You read the text and confirm the commit and push. Your agent fixes failing checks and drafts replies to reviewers; you merge.", does: [], alt: "Pull request #412 for usage-based billing: its checks as one list, with Open on GitHub in the header" },
];

/** The three steps of every change; the pull request follows them. */
export const WORKFLOW_STEPS = STEPS.slice(0, 3);

/** The step the tour opens on. */
export const FIRST_STEP = "plan";

/** The hero showcase plays one chapter per step; its caption after Approve is the pull request. */
export const STEP_OF_CHAPTER: Record<string, string> = { plan: "plan", implement: "implement", verify: "verify", "pull-request": "pull-request" };
