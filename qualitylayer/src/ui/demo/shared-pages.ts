// What the demo's shared links and files hold: a word in the link picks one, so every state of Open
// shared and New task can be seen. The pages are whole HTML, as somebody's Share made them.

import type { KnownShare, SharePreview } from "../../core/share/types.ts"
import type { TaskDetail } from "../api.ts"
import { DEMO_TASK_ID } from "./identity.ts"
import { DEMO_SHARED_PAGE } from "./share-card.ts"

const DAY = 86_400_000
const STYLE = `<style>:root{color-scheme:light;--b:#fff;--t:#1b1f24;--m:#667080;--l:#e2e5ea;--s:#f5f6f8;--a:#1f6f5c}@media (prefers-color-scheme:dark){:root{color-scheme:dark;--b:#16181c;--t:#e6e9ee;--m:#98a1ad;--l:#33373e;--s:#1f2227;--a:#62c3a8}}*{box-sizing:border-box}body{margin:0;padding:44px 56px;background:var(--b);color:var(--t);font:16px/1.5 system-ui,sans-serif}h1{margin:0 0 6px;font-size:34px;line-height:1.15}p{margin:0;color:var(--m)}.g{display:grid;grid-template-columns:1.5fr 1fr;gap:36px;margin-top:28px}.c{display:flex;align-items:center;gap:14px;padding:16px 18px;border:1px solid var(--l);border-radius:12px;margin-bottom:12px}.c.on{border:2px solid var(--a)}.c b{flex:1}.s{padding:20px;border-radius:12px;background:var(--s)}.r{display:flex;justify-content:space-between;padding:5px 0}.b{margin-top:14px;padding:14px;border-radius:10px;background:var(--a);color:var(--b);font-weight:600;text-align:center}ul{padding-left:20px}</style>`
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${STYLE}</head><body>${body}</body></html>`

const DESIGN = "Checkout with saved cards"
export const DEMO_DESIGN_PAGE = page(
  DESIGN,
  `<h1>Pay with a saved card</h1><p>Returning customers pay in one step.</p><div class="g"><div><div class="c on"><b>Visa, ends in 4242</b><span>05/29</span></div><div class="c"><b>Mastercard, ends in 1881</b><span>11/27</span></div><div class="c"><b>Use another card</b></div></div><div class="s"><div class="r"><span>2 lamps</span><span>€118.00</span></div><div class="r"><span>Delivery</span><span>€4.90</span></div><div class="r"><b>Total</b><b>€122.90</b></div><div class="b">Pay €122.90</div></div></div>`,
)
const RESULT_PAGE = page(
  "Faster exports",
  `<h1>Exports finish in 12 seconds</h1><p>They took four minutes.</p><div class="g"><div><div class="c on"><b>1,000 orders</b><span>2 s</span></div><div class="c"><b>48,000 orders</b><span>12 s</span></div></div><div class="s"><b>Checked</b><ul><li>Large account</li><li>Cancelled export</li></ul></div></div>`,
)

type Shown = Partial<SharePreview>
const base = (ticket: string, title: string): SharePreview => ({
  ...{ ticket: `demo-${ticket}`, kind: "artifact", title, purpose: "", round: 1 },
  ...{ sharedAt: Date.now() - DAY, bytes: 48_000, omitted: [], comments: [], known: [] },
  contents: { pages: [title], files: 1, designs: [], variations: 0, notes: 0, comments: 0 },
  ways: ["page"],
})

/** Two variations of a page, drawn to be built, with a comment that is still open. */
export function demoDesign(ticket: string, more: Shown = {}): SharePreview {
  const design = base(ticket, DESIGN)
  return {
    ...design,
    design: true,
    contents: { ...design.contents, variations: 2, comments: 1 },
    comments: [{ remark: "Can the second card be removed here too?", section: "Saved cards" }],
    ...more,
  }
}

function demoPlan(ticket: string, more: Shown = {}): SharePreview {
  const plan = base(ticket, "Delivery notes on the invoice")
  return {
    ...plan,
    ...{ kind: "plan", type: "feature", round: 2, ways: ["plan", "page"] },
    contents: { ...plan.contents, designs: ["invoice.html"], comments: 1 },
    comments: [{ remark: "Should the note show on the reminder too?", section: "What changes" }],
    ...more,
  }
}

const PROJECT = DEMO_TASK_ID.split("~")[0] ?? ""
const HERE = { project: PROJECT, projectName: PROJECT, round: 1, changedHere: false } as const
/** The demo's task has the design as one of its own. */
const inTask = (more: Partial<Extract<KnownShare, { kind: "artifact" }>> = {}): KnownShare => ({
  ...HERE,
  ...{ kind: "artifact", title: DESIGN, file: "artifacts/checkout.html", earlier: "history" },
  ...{ task: DEMO_TASK_ID, taskTitle: "No double charges", relation: "newer" },
  ...more,
})

/** The word in a link, and what it holds: the first that is found; any other link is a plan. */
const LINKS: [string, () => SharePreview][] = [
  [
    "returned",
    () =>
      demoPlan("returned", {
        title: "No double charges",
        known: [
          {
            ...{
              ...HERE,
              kind: "task",
              task: DEMO_TASK_ID,
              page: "plan",
              title: "No double charges",
            },
            ...{ relation: "newer", replace: true, changedHere: true },
          },
        ],
      }),
  ],
  ["design-back", () => demoDesign("back", { round: 2, known: [inTask()] })],
  [
    "design-changed",
    () => demoDesign("changed", { round: 2, known: [inTask({ changedHere: true })] }),
  ],
  [
    "design-older",
    () => demoDesign("older", { round: 2, known: [inTask({ round: 3, relation: "older" })] }),
  ],
  [
    "design-closed",
    () => demoDesign("closed", { round: 2, known: [inTask({ why: "That task is closed." })] }),
  ],
  [
    "design-two",
    () =>
      demoDesign("two", {
        round: 2,
        known: [
          inTask(),
          inTask({
            project: "pay",
            projectName: "payments",
            task: "pay~form",
            taskTitle: "Saved cards in the payment form",
          }),
        ],
      }),
  ],
  ["design", () => demoDesign("design")],
  ["result", () => ({ ...base("result", "Faster exports"), kind: "verify" })],
  ["review", () => ({ ...base("review", "Review of the export change"), kind: "review" })],
  [
    "brief",
    () => ({ ...base("brief", "Pricing page brief"), kind: "page", round: null, sharedAt: null }),
  ],
]

/** With `?builds-from` the demo's task was started from a page somebody shared: one of its designs. */
const ORIGIN: NonNullable<TaskDetail["sharedDesign"]> = {
  ...{ file: "artifacts/payment-pending.html", title: "Payment pending", kind: "artifact" },
  ...{ design: true, round: 1, at: Date.now() - DAY },
  comments: [{ remark: "Can the amount stand first?", section: "Order 7731" }],
}

export const withOrigin = (task: TaskDetail, params: URLSearchParams): TaskDetail =>
  params.has("builds-from") ? { ...task, sharedDesign: ORIGIN } : task

export const demoShared = (link: string): SharePreview =>
  (LINKS.find(([word]) => link.includes(word))?.[1] ?? (() => demoPlan("plan")))()

const NOTES = new Set(["demo-plan", "demo-returned", "demo-brief", "demo-review"])
export function demoSharedPage(ticket: string | null): string {
  if (ticket === "demo-result") return RESULT_PAGE
  return ticket !== null && NOTES.has(ticket) ? DEMO_SHARED_PAGE : DEMO_DESIGN_PAGE
}
