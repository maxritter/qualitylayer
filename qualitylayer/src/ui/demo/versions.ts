// The rounds the agent of the demo showed of one design before the one on the screen: the page of an
// order's payments, without what each later round added.

import type { ArtifactVersions } from "../../server/artifacts-workspace.ts"

const PARTS = [
  ['<div class="hd title">', "customer", "Customer"],
  ['<div class="card track is-new">', "steps", "Steps of the payment"],
  ['<div class="card"><div class="hd"><h3>Order</h3>', "lines", "Order"],
  ['<div class="card"><div class="hd"><h3>Refunds</h3>', "refunds", "Refunds"],
] as const

/** The design with its parts named, as an agent names them: what two versions are compared by. */
export const withParts = (html: string) =>
  PARTS.reduce(
    (page, [start, id, label]) =>
      page.replace(start, start.replace("<div", `<div id="${id}" data-screen-label="${label}"`)),
    html,
  )

const withoutTimes = (html: string) =>
  html.replace(/<time>[^<]*<\/time>/g, "<time>•</time>").replaceAll('<li class="bad">', "<li>")
const withoutSteps = (html: string) =>
  html.replace(/<ol>.*?<\/ol>/gs, "").replace(/<div id="refunds".*?<\/div><\/div>/s, "")

const HOUR = 60 * 60_000
const ROUNDS = [
  ["Support sees whether an order was paid", 20 * HOUR, (html: string) => withoutSteps(html)],
  ["Every step of the payment is listed", HOUR, withoutTimes],
  ["Each step has its time, and a silent bank stands out", 3 * 60_000, (html: string) => html],
] as const

const opened = Date.now()
const hasRounds = (html: string) => html.includes('id="steps" data-screen-label')

export const demoVersionPage = (html: string, version: number): string =>
  hasRounds(html) ? (ROUNDS[version - 1]?.[2](html) ?? html) : html

export async function demoVersions(
  html: string,
  title: string,
  hash: (html: string) => Promise<string>,
): Promise<ArtifactVersions["versions"]> {
  const rounds = hasRounds(html) ? ROUNDS : ROUNDS.slice(-1)
  const session = { id: "demo", agent: "claude-code" } as const
  const rows = rounds.map(async ([note, ago, draw], at) => ({
    ...{ version: at + 1, id: `v${at + 1}`, revision: await hash(draw(html)), at: opened - ago },
    ...{ title, recordedBy: { session }, ...(hasRounds(html) ? { note } : {}) },
  }))
  return (await Promise.all(rows)).reverse()
}
