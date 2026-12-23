// The revision digest is fed to the hash in slices, so a diff of hundreds of MB (a repository
// opening thousands of encrypted files) never becomes one doubled JSON string. It must stay
// byte-identical to hashing the whole JSON: saved revisions and recorded verdicts depend on it.

import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { revisionDigest as startRevision } from "../../src/core/gate/build-revision.ts"

function revisionDigest(
  base: string,
  diff: string,
  files: [string, string][],
  external: [string, string][],
) {
  const revision = startRevision(base)
  revision.write(diff)
  return revision.finish(files, external)
}

const whole = (
  base: string,
  diff: string,
  files: [string, string][],
  external: [string, string][],
) =>
  createHash("sha256")
    .update(JSON.stringify({ base, diff, files, ...(external.length === 0 ? {} : { external }) }))
    .digest("hex")

test("the sliced digest equals the whole JSON digest, escapes and surrogate pairs included", () => {
  const slice = 4 * 1024 * 1024
  // A surrogate pair straddles the first slice edge; quotes, backslashes, NULs and control bytes
  // need escaping; a lone surrogate stays escaped as JSON.stringify writes it.
  const diff = `${"a".repeat(slice - 1)}😀"\\\0\n\t${"\u0001".repeat(10)}\ud800 end`
  const files: [string, string][] = [["new.ts", "abc"]]
  expect(revisionDigest("b1", diff, files, [])).toBe(whole("b1", diff, files, []))
  const external: [string, string][] = [["/outside/x", "def"]]
  expect(revisionDigest("b1", diff, files, external)).toBe(whole("b1", diff, files, external))
  expect(revisionDigest("b1", "", [], [])).toBe(whole("b1", "", [], []))
})
