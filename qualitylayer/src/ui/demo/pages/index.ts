// The drawn pages of the fictional demo project: what the demo, the website, the docs, the pictures and the films
// show at a stop. Each is one self-contained file that `source/build.ts` writes; change the source, never the file.
// The proof section is empty here, as in every real page: the App draws its rows itself. A page is loaded when
// a stop shows it, so the demo starts without a megabyte of them.

import { limited, unlimited } from "./wait-limit.ts"

type Loaded = { default: unknown }
/** Bun's types call an imported page a bundle; read as text it is a string, here and on the website. */
const read = async (page: Promise<Loaded>): Promise<string> => String((await page).default)

const FILES = {
  "double-charges/plan": () =>
    read(import("./double-charges/page-plan.html", { with: { type: "text" } })),
  "double-charges/verify": () =>
    read(import("./double-charges/page-verify.html", { with: { type: "text" } })),
  "export-timeout/reproduce": () =>
    read(import("./export-timeout/page-reproduce.html", { with: { type: "text" } })),
  "export-timeout/root-cause": () =>
    read(import("./export-timeout/page-root-cause.html", { with: { type: "text" } })),
  "export-timeout/verify": () =>
    read(import("./export-timeout/page-verify.html", { with: { type: "text" } })),
  "invoice-dates/plan": () =>
    read(import("./invoice-dates/page-plan.html", { with: { type: "text" } })),
  "invoice-dates/verify": () =>
    read(import("./invoice-dates/page-verify.html", { with: { type: "text" } })),
  "usage-export/review": () =>
    read(import("./usage-export/page-review.html", { with: { type: "text" } })),
  "pull-requests/report": () =>
    read(import("./pull-requests/page-report.html", { with: { type: "text" } })),
}

/** The review of the person's own branch: the same findings, no comments to post. */
const ownBranch = (html: string): string =>
  html.replace(/<!--theirs-->[\s\S]*?<!--own:([\s\S]*?)-->/g, "$1")

/** The result page of a review with one point left open says so, as the rows under it do. */
const oneLeft = (html: string): string =>
  html.replace("7 of 7 results proven", "6 of 7 results proven")

/** Every drawing by its story and stop. */
export const DEMO_PAGES = {
  ...FILES,
  /** The Plan as it is first shown: an order waits until the bank is back. */
  "double-charges/plan": async () => unlimited(await FILES["double-charges/plan"]()),
  /** The Plan once the person asked for the wait limit. */
  "double-charges/plan-limited": async () => limited(await FILES["double-charges/plan"]()),
  /** The result was built with the limit. */
  "double-charges/verify": async () => limited(await FILES["double-charges/verify"]()),
  /** The result of a Plan approved without it. */
  "double-charges/verify-unlimited": async () => unlimited(await FILES["double-charges/verify"]()),
  /** The result with one point nobody could show. */
  "double-charges/verify-left": async () =>
    oneLeft(limited(await FILES["double-charges/verify"]())),
  "usage-export/review-own": async () => ownBranch(await FILES["usage-export/review"]()),
}

export type DemoPageKey = keyof typeof DEMO_PAGES

/** The copy the person saw or approved before a drawing changed, for Compare. */
const BEFORE: Partial<Record<DemoPageKey, DemoPageKey>> = {
  "double-charges/plan-limited": "double-charges/plan",
}

export const isDemoPage = (key: string): key is DemoPageKey => Object.hasOwn(DEMO_PAGES, key)
export const earlierPage = (key: DemoPageKey): DemoPageKey | undefined => BEFORE[key]
