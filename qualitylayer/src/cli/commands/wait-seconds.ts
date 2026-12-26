// `--wait-seconds <n>`: how long a command that waits for the person may hold the call.

import { err, ok, type Result } from "../../ctx.ts"

/** The seconds asked for; undefined when the option is not given. */
export function parseWaitSeconds(flag: string | true | undefined): Result<number | undefined> {
  if (flag === undefined) return ok(undefined)
  if (typeof flag !== "string")
    return err({ code: "bad_args", message: "--wait-seconds needs an integer from 1 to 540" })
  const seconds = Number(flag)
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 540)
    return err({ code: "bad_args", message: "--wait-seconds must be an integer from 1 to 540" })
  return ok(seconds)
}
