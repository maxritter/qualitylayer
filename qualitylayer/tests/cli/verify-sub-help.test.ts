import { expect, test } from "bun:test"
import { verifySubUsage } from "../../src/cli/commands/verify.ts"

test("verify <verb> --help names that verb's own usage", () => {
  for (const verb of ["judge", "recheck", "fix", "keep-red"]) {
    expect(verifySubUsage(verb)).toContain(`qualitylayer verify ${verb} `)
  }
  expect(verifySubUsage(undefined)).toBeNull()
  expect(verifySubUsage("--base")).toBeNull()
})
