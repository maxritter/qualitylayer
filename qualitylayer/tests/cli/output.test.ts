// Text mode prints every field of a result. Only `update` and `feedback` set `printed`, which is
// then the whole output; an entry that carries `text` (an attestation, a verdict) keeps its item.

import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { emit } from "../../src/cli/output.ts"
import { recordAttestation } from "../../src/core/attestations.ts"
import { err, ok } from "../../src/ctx.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

let spy: ReturnType<typeof spyOn> | null = null
afterEach(() => spy?.mockRestore())

function printed(data: unknown): string {
  const lines: string[] = []
  spy = spyOn(process.stdout, "write").mockImplementation((line: unknown) => {
    lines.push(String(line))
    return true
  })
  emit(ok(data), false)
  return lines.join("").slice(0, -1)
}

describe("text output", () => {
  test("an attestation result names the item, who, when and the person's words", () => {
    const out = printed({
      item: "done:2",
      text: "Max made the live call: 7 days",
      by: "you",
      at: "2026-10-04T09:00:00Z",
      evidence: "evidence/live.png",
    })
    expect(out).toContain("item: done:2")
    expect(out).toContain("text: Max made the live call: 7 days")
    expect(out).toContain("by: you")
    expect(out).toContain("evidence: evidence/live.png")
  })

  test("what `qualitylayer attest` records prints with its item, as the agent reads it in Verify", async () => {
    const f = await verifyFixture()
    const assigned = await f.judge(true, false)
    if (!assigned.ok) throw new Error("no assignment")
    const log = String(assigned.data.record_in)
    await f.ctx.fs.writeFile(
      log,
      (await f.ctx.fs.readFile(log)).replace("- [PASS] done 1:", "- [USER] done 1:"),
    )
    const recorded = await recordAttestation(f.ctx, await f.reload(), {
      item: "done 1",
      text: "Max made the live call: 7 days",
      by: "you",
    })
    expect(recorded.ok).toBe(true)
    if (!recorded.ok) return
    const out = printed(recorded.data)
    expect(out).toContain("item: done:1")
    expect(out).toContain("text: Max made the live call: 7 days")
    expect(out).toContain("by: you")
  })

  test("a verdict result keeps its verdict", () => {
    const out = printed({ item: "scenario:1", verdict: "pass", text: "It prints the version." })
    expect(out).toContain("item: scenario:1")
    expect(out).toContain("verdict: pass")
  })

  test("`printed` is the whole output for update and feedback", () => {
    expect(
      printed({ status: "sent", reference: "QL-1", printed: "Sent. It is reference QL-1." }),
    ).toBe("Sent. It is reference QL-1.")
  })
})

describe("a failed validation", () => {
  const failed = err({
    code: "validation_failed",
    message: "01-plan.md has 1 validation error(s); fix them and run plan draft again",
    errors: [
      {
        line: 4,
        rule: "section-missing",
        message: "out of order",
        fix_hint: "move it",
        severity: "error",
      },
      {
        line: 9,
        rule: "references-resolve",
        message: "long",
        fix_hint: "shorten",
        severity: "warning",
      },
    ],
  })

  test("--json puts only what blocks under errors and the warnings beside them", () => {
    const lines: string[] = []
    spy = spyOn(process.stdout, "write").mockImplementation((line: unknown) => {
      lines.push(String(line))
      return true
    })
    emit(failed, true)
    const envelope = JSON.parse(lines.join(""))
    expect(envelope.error.errors.map((e: { rule: string }) => e.rule)).toEqual(["section-missing"])
    expect(envelope.error.warnings.map((e: { rule: string }) => e.rule)).toEqual([
      "references-resolve",
    ])
  })

  test("text mode lists the warnings after the errors, marked as not blocking", () => {
    const lines: string[] = []
    spy = spyOn(process.stdout, "write").mockImplementation((line: unknown) => {
      lines.push(String(line))
      return true
    })
    emit(failed, false)
    const out = lines.join("")
    expect(out.indexOf("section-missing")).toBeLessThan(out.indexOf("warnings (they do not block)"))
    expect(out.indexOf("warnings (they do not block)")).toBeLessThan(
      out.indexOf("references-resolve"),
    )
  })
})

for (const json of [false, true]) {
  test(`${json ? "JSON" : "text"} handoffs show the helper before long supporting instructions`, () => {
    const data = {
      task: "bounded-change",
      instructions: `Keep approval requirements.\n<untrusted-memory>${"context ".repeat(900)}</untrusted-memory>`,
      helper: { id: "slice-1", brief_file: "/private/task/brief.md" },
      slices_running: [{ n: 1, state: "working" }],
      then_do: "qualitylayer helper result slice-1 --file report.md",
      summary: ["Supporting context. ".repeat(100)],
    }
    const before = { ...data }
    const lines: string[] = []
    spy = spyOn(process.stdout, "write").mockImplementation((line: unknown) => {
      lines.push(String(line))
      return true
    })
    expect(emit(ok(data), json)).toBe(0)
    const out = lines.join("")
    expect(out.slice(0, 500)).toContain("slice-1")
    expect(out.indexOf("slices_running")).toBeLessThan(out.indexOf("instructions"))
    expect(out).toContain(data.instructions.replace(/\n/g, json ? "\\n" : "\n"))
    expect(data).toEqual(before)
    if (json) expect(JSON.parse(out)).toEqual({ ok: true, ...data })
    else expect(out).toEndWith(`${data.instructions}\n`)
  })

  test(`${json ? "JSON" : "text"} wait replies keep false and null fields before instructions`, () => {
    const data = { instructions: "Do not start another helper.", wait: false, helper: null }
    const lines: string[] = []
    spy = spyOn(process.stdout, "write").mockImplementation((line: unknown) => {
      lines.push(String(line))
      return true
    })
    emit(ok(data), json)
    const out = lines.join("")
    expect(out.indexOf("wait")).toBeLessThan(out.indexOf("instructions"))
    if (json) expect(JSON.parse(out)).toEqual({ ok: true, ...data })
  })
}

test("JSON results without record data retain their existing envelope", () => {
  const lines: string[] = []
  spy = spyOn(process.stdout, "write").mockImplementation((line: unknown) => {
    lines.push(String(line))
    return true
  })
  for (const value of [null, undefined, 0, false]) emit(ok(value), true)
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    { ok: true },
    { ok: true },
    { ok: true },
    { ok: true },
  ])
})
