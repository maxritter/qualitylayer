import { expect, test } from "bun:test"
import type { ErrorObject } from "ajv"
import { buildAjvFixHint } from "../../src/core/factory/schema-hints.ts"

const broken = (params: object) =>
  buildAjvFixHint(
    { keyword: "enum", instancePath: "/x", schemaPath: "#", params } as ErrorObject,
    "factory",
  )

test("a value outside its list is answered with the list, or with the schema where none is given", () => {
  expect(broken({ allowedValues: ["a", "b"] })).toBe('Set /x to one of: "a", "b".')
  expect(broken({})).toBe("Check /x against `qualitylayer factory schema factory`.")
})
