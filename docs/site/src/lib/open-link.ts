/** The link an older message carries to qualitylayer.dev/open, read as the same place in the QualityLayer App and in the local page. */

/** The shape of an id the CLI accepts for a shared task or an ask. */
const ID = /^[A-Za-z0-9._-]{1,80}$/;
const isId = (segment: string) => ID.test(segment) && segment !== "." && segment !== "..";

/** The step names a link may carry. A step the workflow no longer has opens the task itself. */
const STEPS = ["plan", "implement", "verify"];
const RETIRED_STEPS = ["discuss", "research", "outline", "review"];

/** The local page's default address, where the QualityLayer server answers without an App. */
const BROWSER_PAGE = "http://127.0.0.1:41888";

/** `browser` is null for a question: no page shows it by its id, it waits on Home under Needs you. */
export type OpenLinks = { kind: "question" | "task"; app: string; browser: string | null };

/** A link to a team's task. QualityLayer has no teams any more, so it leads nowhere. */
export const isTeamLink = (pathname: string) => /^\/open\/team(\/|$)/.test(pathname);

/** A question or step link's kind and its two ids, or null for any other address or an id the CLI would not accept. */
function linkParts(pathname: string): { kind: "ask" | "step"; id: string; name: string } | null {
  const parts = pathname.replace(/\/$/, "").split("/");
  const [empty, open, kind, ...ids] = parts;
  if (empty !== "" || open !== "open" || (kind !== "ask" && kind !== "step") || ids.length !== 2) return null;
  let decoded: string[];
  try {
    decoded = ids.map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!decoded.every(isId)) return null;
  const [id, name] = decoded;
  return { kind, id, name };
}

/** The same place in the App and the browser, or null when the address is not a question or step link made of the valid ids and a step name. */
export function openLinks(pathname: string): OpenLinks | null {
  const link = linkParts(pathname);
  if (!link) return null;
  const { kind, id, name } = link;
  if (kind === "ask") return { kind: "question", app: `qualitylayer://ask/${id}/${name}`, browser: null };
  if (!STEPS.includes(name) && !RETIRED_STEPS.includes(name)) return null;
  const path = STEPS.includes(name) ? `step/${id}/${name}` : `task/${id}`;
  return { kind: "task", app: `qualitylayer://${path}`, browser: `${BROWSER_PAGE}/#/${path}` };
}
