import { isDeepStrictEqual } from "node:util"
import { type AnsweredBy, asObject, type Row } from "./session-proof-types.ts"

const onlyKeys = (value: unknown, keys: readonly string[]): boolean =>
  Object.keys(asObject(value) ?? {}).every((key) => keys.includes(key))

/**
 * Who answered Claude Code's dialog. It writes who decided: `hook` where a hook gave the answers. A
 * dialog that ran out of time says the person too, and names its limit; answers the agent wrote into its
 * own call, or questions other than those it asked, prove nothing either.
 */
export function answeredBy(row: Row, asked: unknown): AnsweredBy | undefined {
  if (asObject(row.toolUseResult)?.afkTimeoutMs !== undefined) return "nobody"
  return byPerson(row, asked) ? "person" : undefined
}

function byPerson(row: Row, asked: unknown): boolean {
  const result = asObject(row.toolUseResult)
  const decided = asObject(row.permissionDecision)
  if (decided?.decision !== "accept" || decided.source !== "user_temporary") return false
  if (row.isSidechain === true || !onlyKeys(asked, ["questions"])) return false
  if (!onlyKeys(result, ["questions", "answers", "annotations"])) return false
  return isDeepStrictEqual(result?.questions, asObject(asked)?.questions)
}
