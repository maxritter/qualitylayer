// React and ReactDOM for packed artifacts: one browser script that sets the `React` and `ReactDOM`
// globals, the way the UMD builds a Babel-in-the-browser artifact loaded from a CDN did. The release
// build makes it once (production, minified, IIFE) and the binary carries it as an embedded file next
// to the other bundles (`scripts/build/build.ts`, `ui-assets.ts`); a source run that has no such file builds
// it on first use and keeps it in memory.

import { dirname } from "node:path"

/** The script that sets the globals, from the React that is in this program's own dependencies. */
export async function buildReactRuntime(from: string = import.meta.dir): Promise<string> {
  const entry = "/__ql__/react-runtime.js"
  const react = Bun.resolveSync("react", from)
  const dom = Bun.resolveSync("react-dom", from)
  const client = Bun.resolveSync("react-dom/client", from)
  const built = await Bun.build({
    entrypoints: [entry],
    files: {
      [entry]: [
        `import * as React from ${JSON.stringify(react)};`,
        `import * as Dom from ${JSON.stringify(dom)};`,
        `import * as Client from ${JSON.stringify(client)};`,
        "globalThis.React = React;",
        "globalThis.ReactDOM = Object.assign({}, Dom, Client);",
      ].join("\n"),
    },
    target: "browser",
    format: "iife",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  })
  const output = built.outputs[0]
  if (!built.success || output === undefined)
    throw new Error(`the React runtime for artifacts failed to build: ${built.logs.join("\n")}`)
  return await output.text()
}

let loading: Promise<string> | null = null

/** The runtime: the embedded file when the build made one, else built here once. */
export function reactRuntime(): Promise<string> {
  loading ??= load().catch((cause) => {
    loading = null
    throw cause
  })
  return loading
}

async function load(): Promise<string> {
  try {
    // A dynamic import: a source run without the bundles built still gets the runtime from below.
    const assets = (await import("./ui-assets.ts")) as { UI_REACT_RUNTIME_PATH?: string }
    if (assets.UI_REACT_RUNTIME_PATH !== undefined) {
      const file = Bun.file(assets.UI_REACT_RUNTIME_PATH)
      if (await file.exists()) return await file.text()
    }
  } catch {
    // no embedded bundle in this run
  }
  return buildReactRuntime(dirname(import.meta.path))
}
