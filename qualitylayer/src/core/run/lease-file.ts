import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { RUN_LEASES_MAX_BYTES } from "../home-caps.ts"
import type { RunLease } from "./lease.ts"

export const leaseFile = (ctx: Ctx) => join(ctx.home, "runs", "leases.json")

function isValidLeaseRow(row: unknown): row is RunLease {
  if (!row || typeof row !== "object") return false
  const r = row as Record<string, unknown>
  return (
    typeof r.run === "string" &&
    typeof r.generation === "number" &&
    Number.isSafeInteger(r.generation) &&
    typeof r.checkout === "string"
  )
}

export async function readLeases(ctx: Ctx): Promise<RunLease[]> {
  const path = leaseFile(ctx)
  if (!(await ctx.fs.exists(path))) return []
  if (((await ctx.fs.stat?.(path))?.size ?? 0) > RUN_LEASES_MAX_BYTES)
    throw new Error("run leases exceed their byte bound")
  const text = await ctx.fs.readFile(path)
  if (Buffer.byteLength(text) > RUN_LEASES_MAX_BYTES)
    throw new Error("run leases exceed their byte bound")
  const rows: unknown = JSON.parse(text)
  if (!Array.isArray(rows) || !rows.every(isValidLeaseRow))
    throw new Error("run leases are unreadable")
  // A lease written before the rename keys an artifact run as `design:…`.
  return rows.map((row) =>
    row.task?.startsWith("design:") ? { ...row, task: `artifact:${row.task.slice(7)}` } : row,
  )
}
