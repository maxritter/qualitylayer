import { expect, test } from "bun:test"
import { safeText } from "../../src/core/memory/validation.ts"
import { knownKeyIn } from "../../src/core/need/key.ts"

test("URL credentials retain the existing nonempty-field and colon behavior", () => {
  for (const text of [
    "https://user:password@example.test/path",
    "http://user:part:rest@example.test",
    "https://:user:password@example.test",
    "https://:::@example.test",
  ])
    expect(() => safeText(text)).toThrow("possible credential")
  for (const text of [
    "https://user@example.test",
    "https://:password@example.test",
    "https://user:@example.test",
    "https://user:password/path@example.test",
  ])
    expect(() => safeText(text)).not.toThrow()
})

test("a lesson that holds a key of a common kind is refused", () => {
  const body = "a1B2c3D4e5".repeat(4)
  for (const key of [
    `sk_live_${body}`,
    `github_pat_${body}`,
    `glpat-${body}`,
    `xoxb-${body}`,
    `AIza${body}`,
    `eyJ${body}.eyJ${body}.${body}`,
    "-----BEGIN ENCRYPTED PRIVATE KEY-----",
  ]) {
    expect(() => safeText(`The billing job needs ${key} in every run.`)).toThrow(
      "possible credential",
    )
    expect(knownKeyIn(key)).not.toBeNull()
  }
})

test("a long colon-separated URL without userinfo termination is checked promptly", () => {
  const text = `https://${"z:".repeat(50_000)}z`
  expect(() => safeText(text)).not.toThrow()
})
