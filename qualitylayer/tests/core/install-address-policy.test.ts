// Where a build downloads from is fixed in a shipped release: an address in the environment would
// let anyone who can set one stand in for the release host.

import { describe, expect, test } from "bun:test"
import { addressOverride } from "../../src/core/install/address-policy.ts"
import { releaseBase } from "../../src/core/install/download.ts"
import { memCtx } from "../helpers/memCtx.ts"

describe("install address policy", () => {
  const flag = globalThis as { QUALITYLAYER_ALLOW_OVERRIDES?: boolean }
  const overridden = {
    QUALITYLAYER_RELEASE_BASE: "http://127.0.0.1:9/releases",
    QUALITYLAYER_RELEASE_API: "http://127.0.0.1:9/api",
  }

  function addresses(allowed: boolean) {
    flag.QUALITYLAYER_ALLOW_OVERRIDES = allowed
    try {
      const { ctx } = memCtx({ env: overridden })
      return {
        override: addressOverride(ctx.env, "QUALITYLAYER_RELEASE_API"),
        release: releaseBase(ctx),
      }
    } finally {
      delete flag.QUALITYLAYER_ALLOW_OVERRIDES
    }
  }

  test("a release build ignores every address in the environment", () => {
    expect(addresses(false)).toEqual({
      override: undefined,
      release: "https://github.com/maxritter/qualitylayer/releases",
    })
  })

  test("a development or test-key build, which defines the flag, honours them", () => {
    expect(addresses(true)).toEqual({
      override: "http://127.0.0.1:9/api",
      release: "http://127.0.0.1:9/releases",
    })
  })
})
