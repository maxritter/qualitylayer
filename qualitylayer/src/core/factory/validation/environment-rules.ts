// The rules of the running product: who may name a port, which ports a line may use, and that a stage or
// review that needs it finds one declared.
import { EXT, extensionOf, type Fields, isText, listOf } from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import type { RuleContext } from "./context.ts"
import { addDiag } from "./diagnostics.ts"

const NEEDS = "environment"

type Part = { id: string; raw: Fields }

/** A shared part's port is known to every task only when the file names it. */
const hasPort = ({ raw }: Part) => raw.shared !== true || raw.port !== undefined

/** The `{port}` and `{port:<part>}` of one line, each of which must stand for a port it can know. */
function checkPorts(
  { out }: RuleContext,
  line: unknown,
  { parts, own, where }: { parts: readonly Part[]; own?: Part; where: string },
): void {
  if (!isText(line)) return
  for (const [token, id] of line.matchAll(/\{port(?::([^}]*))?\}/g)) {
    const named = id === undefined ? own : parts.find((part) => part.id === id)
    if (!named) addDiag(out, "ql.environment", where, `${token} names no part of the environment`)
    else if (!hasPort(named))
      addDiag(out, "ql.environment", where, `${token}: the shared part ${named.id} names no port`)
    else if (own?.raw.shared === true && named.raw.shared !== true)
      addDiag(
        out,
        "ql.environment",
        where,
        `${token} is another one in each task, and ${own.id} is shared`,
      )
  }
}

function checkPart(context: RuleContext, own: Part, parts: readonly Part[], where: string): void {
  const { raw } = own
  if (raw.port !== undefined && raw.shared !== true)
    addDiag(
      context.out,
      "ql.environment",
      where,
      "only a shared part names a port: every other gets a free one in each task",
    )
  if (raw.run === undefined && raw.shared !== true)
    addDiag(context.out, "ql.environment", where, "a part without a command is `shared: true`")
  for (const line of [raw.run, raw.ready, raw.open])
    checkPorts(context, line, { parts, own, where })
}

/** What names `needs`, with its place. */
function needing({ stages, reviews }: RuleContext) {
  return [
    ...stages
      .map(({ stage, path }) => ({ ext: extensionOf(stage), where: `factory.yaml#${path}` }))
      .filter(({ ext }) => ext.needs === NEEDS),
    ...Object.entries(reviews)
      .filter(([, review]) => recordOrEmpty(review).needs === NEEDS)
      .map(([id]) => ({ ext: {} as Fields, where: `factory.yaml#/${EXT}/reviews/${id}` })),
  ]
}

export function checkEnvironment(context: RuleContext): void {
  const { root, out } = context
  const declared = recordOrEmpty(root.environment)
  const where = `factory.yaml#/${EXT}/environment`
  if (isRecord(root.environment) && root.runs === "background")
    addDiag(out, "ql.environment", where, "a background factory starts no environment")
  const parts = Object.entries(recordOrEmpty(declared.parts)).map(([id, raw]) => ({
    id,
    raw: recordOrEmpty(raw),
  }))
  for (const part of parts) checkPart(context, part, parts, `${where}/parts/${part.id}`)
  const { run, open } = recordOrEmpty(declared.signIn)
  for (const line of [run, open]) checkPorts(context, line, { parts, where: `${where}/signIn` })
  for (const { ext, where: place } of needing(context)) {
    if (!isRecord(root.environment))
      addDiag(
        out,
        "ql.environment",
        place,
        "it needs an environment, and this factory declares none",
      )
    else if (ext.surface === "checks" && listOf(ext.parallel).length === 0)
      addDiag(out, "ql.environment", place, "a suite's commands run without the environment")
  }
}
