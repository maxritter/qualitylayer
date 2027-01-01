// Until version 17: sessions started with 16.0 still type its step commands. The reply names today's.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { documentExportCmd } from "./document-export.ts"
import { documentShareCmd } from "./share.ts"

type Handler = (ctx: Ctx, args: string[]) => Promise<Result<unknown>>

export const gone = async (): Promise<Result<unknown>> =>
  ok({
    message:
      'This command is gone. A new session takes the task with `qualitylayer task takeover`. Build the change and test it, prove the Done means points with `qualitylayer done --prove "<n>[,<n>]: <command>"`, and run `qualitylayer done` until nothing is missing.',
    then_do: "qualitylayer next",
  })

export const oldCommand = (_name: string): Handler => gone

/** `verify export` and `verify share` stay; what checked and judged the change is `done`. */
export const verifyCmd: Handler = async (ctx, [sub = "", ...rest]) => {
  if (sub === "export") return documentExportCmd(ctx, "verify", rest)
  return sub === "share" ? documentShareCmd(ctx, "verify", rest) : gone()
}

/** `chat build`, its `--file` and its `--stop`. */
export const chatBuild = async (): Promise<Result<unknown>> =>
  ok({
    message:
      "Nothing to do: this command is gone. Build the change as you normally do, with your own helpers. A helper it started ends with `qualitylayer progress done --agent <id>`.",
  })
