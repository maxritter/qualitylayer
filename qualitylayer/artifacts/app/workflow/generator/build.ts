// Builds the Workflow model's generated files from the frozen inputs and records their hashes:
//
//   bun generator/build.ts            from artifacts/app/workflow/ (needs Chrome and the App's UI bundle)
//   bun generator/build.ts --only verify,cards     one or more of parts, review, verify, cards
//
// Outputs (next to the pages): app-parts.js + app-parts-NN.js (the App's own diagram view, preview card and task
// cards, with its stylesheet), review-pics.js, verify-data.js + verify-pics-N.js, implement-cards.js.
// generator/manifest.json lists the sha256 of every input and output and the App source the parts pack;
// `bun run check:models` compares them, and fails an output file over 2 MB or an output set over 3 MB.
// The UI bundle (src/server/ui/app.css.bundle) comes from `bun run build`; this script never builds dist/.
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"
import { buildImplCards } from "./impl-cards.ts"
import { GENERATOR, INPUTS, MANIFEST, MODEL, REPO } from "./paths.ts"
import { buildParts } from "./parts.ts"
import { buildReviewPics } from "./review-pics.ts"
import { buildVerify } from "./verify-data.ts"

export const OUTPUT_FILE_LIMIT = 2 * 1024 * 1024
export const OUTPUT_TOTAL_LIMIT = 3 * 1024 * 1024
/** The App source `parts.ts` packs: a change there means the parts may be out of date. */
export const PACKED_SOURCE = [
  "qualitylayer/src/ui/reader/MermaidBlock.tsx",
  "qualitylayer/src/core/docs/mermaid-style.ts",
  "qualitylayer/src/ui/artifact/ArtifactPreview.tsx",
  "qualitylayer/src/ui/step-page/RecordDrawer.tsx",
  "qualitylayer/src/core/docs/outline.ts",
  "qualitylayer/src/server/artifact-bridge.ts",
  "qualitylayer/src/ui/export/ExportCard.tsx",
  "qualitylayer/src/ui/export/export.css",
  "qualitylayer/src/core/export/prepare.ts",
  "qualitylayer/src/ui/components/ui/button.tsx",
  "qualitylayer/src/ui/components/ui/popover.tsx",
]

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex")
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  )

const only = process.argv.includes("--only") ? (process.argv[process.argv.indexOf("--only") + 1] ?? "").split(",") : null
const wanted = (name: string) => only === null || only.includes(name)
let outputs: string[] = existsSync(MANIFEST)
  ? Object.keys((JSON.parse(readFileSync(MANIFEST, "utf8")) as { outputs: Record<string, unknown> }).outputs)
  : []
const built: string[] = []
if (wanted("parts")) {
  const parts = await buildParts()
  built.push(...parts)
  // The pages that mount the parts name each fragment; the count follows the size, so they are rewritten here.
  const tags = parts.filter((name) => /^app-parts-\d+\.js$/.test(name)).map((name) => `<script src="${name}"></script>`).join("")
  for (const page of readdirSync(MODEL).filter((name) => name.endsWith(".html"))) {
    const html = readFileSync(join(MODEL, page), "utf8")
    const next = html.replace(/(?:<script src="app-parts-\d+\.js"><\/script>\s*)+/, `${tags}\n`)
    if (next !== html) writeFileSync(join(MODEL, page), next)
  }
}
if (wanted("review")) built.push(...buildReviewPics())
if (wanted("verify")) built.push(...buildVerify())
if (wanted("cards")) built.push(...(await buildImplCards()))
outputs = only === null ? built : [...new Set([...outputs.filter((name) => existsSync(join(MODEL, name))), ...built])]

const files = (names: string[], base: string) =>
  Object.fromEntries(names.sort().map((name) => [name, { sha256: sha(join(base, name)), bytes: statSync(join(base, name)).size }]))
const manifest = {
  note: "Written by generator/build.ts. check:models compares these hashes with the files and enforces the size limits.",
  inputs: files(walk(INPUTS).map((path) => relative(INPUTS, path)), INPUTS),
  outputs: files(outputs, MODEL),
  packedSource: Object.fromEntries(
    PACKED_SOURCE.filter((path) => existsSync(join(REPO, path))).map((path) => [path, sha(join(REPO, path))]),
  ),
}
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 1)}\n`)
const total = Object.values(manifest.outputs).reduce((sum, file) => sum + file.bytes, 0)
console.log(`${Object.keys(manifest.outputs).length} outputs, ${(total / 1024 / 1024).toFixed(2)} MB (limit 3 MB); manifest ${relative(GENERATOR, MANIFEST)}`)
