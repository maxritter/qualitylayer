// Where the Review workspace's diff viewer comes from. The Cockpit fetches it as a file of its own
// (/diffs.js, built from diffs-entry.ts) the first time the workspace opens, and colours code in a
// worker (/diffs-worker.js). A page that is not the Cockpit (the website's demonstration) bundles the
// viewer and colours on the main thread.

export type DiffsModule = typeof import("./diffs-entry.ts")
type Pool = ReturnType<DiffsModule["getOrCreateWorkerPoolSingleton"]>

let loadDiffs = (): Promise<DiffsModule> =>
  import(/* @vite-ignore */ new URL("/diffs.js", window.location.href).href) as Promise<DiffsModule>
let workerUrl: string | null = "/diffs-worker.js"

/** Where the viewer comes from on a page that is not the Cockpit; `worker: null` colours on the page. */
export function loadDiffsFrom(load: () => Promise<DiffsModule>, worker: string | null): void {
  loadDiffs = load
  workerUrl = worker
}

export type CodeToken = { content: string; htmlStyle?: string | Record<string, string> }

/** A snippet's lines in the viewer's own colours, as `--light` and `--dark` on every token. */
export async function colouredLines(text: string, lang: string): Promise<CodeToken[][]> {
  const { getSharedHighlighter } = await loadDiffs()
  const highlighter = await getSharedHighlighter({
    themes: ["pierre-light", "pierre-dark"],
    langs: [lang as never],
  })
  return highlighter.codeToTokens(text, {
    lang: lang as never,
    themes: { light: "pierre-light", dark: "pierre-dark" },
    defaultColor: false,
  }).tokens
}

/** The viewer and, where a worker is served, the one colouring pool of the page. */
export async function diffsViewer(): Promise<{ lib: DiffsModule; pool: Pool | undefined }> {
  const lib = await loadDiffs()
  if (workerUrl === null || typeof Worker === "undefined") return { lib, pool: undefined }
  const url = new URL(workerUrl, window.location.href).href
  const pool = lib.getOrCreateWorkerPoolSingleton({
    poolOptions: { workerFactory: () => new Worker(url, { type: "module" }), poolSize: 2 },
    highlighterOptions: {
      theme: { light: "pierre-light", dark: "pierre-dark" },
      preferredHighlighter: "shiki-js",
    },
  })
  return { lib, pool }
}
