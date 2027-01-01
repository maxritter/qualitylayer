/**
 * The workflow as the home page tells it: the three steps under the hero, and the same three plus
 * the pull request in the tour. Each `id` is also the step's anchor and screenshot name.
 */

/** Who acts in a step, in the App's colours: amber when you decide, blue when agents work, violet when agents check. */
export type Who = "you" | "agent" | "check";
export type Step = { id: string; name: string; who: Who; approve: boolean; line: string; text: string; does: string[]; alt: string };

export const WHO: Record<Who, string> = { you: "You decide", agent: "Agents work", check: "Agents check" };

export const STEPS: Step[] = [
  { id: "plan", name: "Plan", who: "you", approve: true, line: "Read one page before any code", text: "Your agent reads the code, asks what only you can answer and draws one page.", does: ["Everything that will change, before and after", "How it works, with a diagram where it helps, and what is left out", "Screens and examples you can try before any code"], alt: "The Plan page for No double charges: what happens when the bank does not answer, today and after the fix, and Approve Plan at the top, beside Claude Code's conversation" },
  { id: "implement", name: "Implement", who: "agent", approve: false, line: "Let your agent build and test", text: "Your agent splits the Plan into slices, then builds and tests them without stopping for you.", does: ["Each slice with its tasks, and what the agent does now", "Code to open from the first changed file on", "Nothing is committed unless you ask"], alt: "The payments build: its slices with their tasks, what the agent is doing now and the files it changed, beside Claude Code's conversation" },
  { id: "verify", name: "Verify", who: "check", approve: true, line: "Read one page with the result", text: "Your tests, code health checks and security scans run locally. A separate agent reviews larger or security-sensitive changes.", does: ["What was built, with real screenshots", "What was tested, and which agents reviewed it", "Code beside the page, one approval for both"], alt: "The result page for No double charges: customers charged twice before and now, and the failures caused on purpose, with the switch to Code and Approve at the top" },
  { id: "pull-request", name: "Pull request", who: "agent", approve: false, line: "Follow it until it is merged", text: "You read the text and confirm the commit and push. Your agent fixes failing checks and drafts replies to reviewers; you merge.", does: [], alt: "Pull request #436 for No double charges: its checks as one list, with Open on GitHub in the header" },
];

/** The three steps of every change; the pull request follows them. */
export const WORKFLOW_STEPS = STEPS.slice(0, 3);

/** The step the tour opens on. */
export const FIRST_STEP = "plan";

/** The hero showcase plays one chapter per step; its caption after Approve is the pull request. */
export const STEP_OF_CHAPTER: Record<string, string> = { plan: "plan", implement: "implement", verify: "verify", "pull-request": "pull-request" };
