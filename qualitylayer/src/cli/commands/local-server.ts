// One request from a command to this computer's server, with its key.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { ensureCockpit } from "../../server/lock.ts"

export const SERVER_DOWN =
  "QualityLayer is not running on this computer. Start it with `qualitylayer app ensure`, then run this again."

function reasonOf(said: Record<string, unknown>, status: number): string {
  if (typeof said.error === "string") return said.error
  const { message } = (said.error ?? {}) as { message?: unknown }
  return typeof message === "string" ? message : `the local server answered ${status}`
}

/** `input` is sent as JSON, or as it is when it carries files; without it the request reads. */
export async function askServer(
  ctx: Ctx,
  path: string,
  input?: object | FormData,
): Promise<Result<Record<string, unknown>>> {
  const lock = await ensureCockpit(ctx, { explicit: false })
  if (lock === null) return err({ code: "bad_args", message: SERVER_DOWN })
  const form = input instanceof FormData
  try {
    const response = await ctx.http.fetch(`http://127.0.0.1:${lock.port}${path}`, {
      ...(input === undefined
        ? {}
        : { method: "POST", body: form ? input : JSON.stringify(input) }),
      headers: {
        "x-qualitylayer-token": lock.token,
        ...(input === undefined || form ? {} : { "content-type": "application/json" }),
      },
      signal: AbortSignal.timeout(60_000),
    })
    const said = (await response
      .clone()
      .json()
      .catch(async () => ({ error: await response.text() }))) as Record<string, unknown>
    return response.ok && said.ok !== false
      ? ok(said)
      : err({ code: "bad_args", message: reasonOf(said, response.status) })
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause)
    return err({ code: "bad_args", message: `the local server did not answer: ${why}` })
  }
}
