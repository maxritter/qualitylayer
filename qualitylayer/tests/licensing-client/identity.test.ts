import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import type { IdentityFiles, IdentityRuntime } from "../../src/core/licensing-client/contract.ts"
import { MachineIdentity, machineMeta } from "../../src/core/licensing-client/identity.ts"

const UUID = "01234567-89AB-4DEF-8123-456789ABCDEF"
const ID = "0123456789ABCDEF0123456789abcdef"
const DBUS_ID = "fedcba9876543210fedcba9876543210"
const digest = (input: string) => createHash("sha256").update(input).digest("hex")
const unexpected = (): never => {
  throw new Error("Unexpected native collection")
}
const noFiles: IdentityFiles = { exists: unexpected, readFile: unexpected }
const runtime = (patch: Partial<IdentityRuntime>): IdentityRuntime => ({
  platform: "darwin",
  uid: () => 501,
  ioreg: unexpected,
  registry: unexpected,
  userSid: unexpected,
  ...patch,
})

test("macOS preserves UUID case and uid bytes, shares the native read and allows explicit named input", async () => {
  let reads = 0
  const identity = new MachineIdentity(
    runtime({
      ioreg: async () => {
        reads++
        return `"IOPlatformUUID" = "${UUID}"`
      },
    }),
  )
  expect(await Promise.all([identity.macHardwareUuid(), identity.macHardwareUuid()])).toEqual([
    UUID,
    UUID,
  ])
  expect(await identity.machineFingerprint(noFiles)).toBe(digest(`${UUID}:501`))
  const named = "ABCDEF01-2345-6789-ABCD-EF0123456789"
  expect(await identity.machineFingerprint(noFiles, named)).toBe(digest(`${named}:501`))
  expect(await identity.machineFingerprint(noFiles, "bad-uuid")).toBe(digest(`${UUID}:501`))
  expect(reads).toBe(1)
})

test("macOS refuses a fingerprint without the hardware id, and reads it again the next time", async () => {
  for (const read of [async () => "no hardware UUID", async () => unexpected()]) {
    let reads = 0
    const identity = new MachineIdentity(
      runtime({
        ioreg: async () => {
          reads++
          return reads === 1 ? read() : `"IOPlatformUUID" = "${UUID}"`
        },
      }),
    )
    await expect(identity.machineFingerprint(noFiles)).rejects.toThrow("hardware ID")
    expect(await identity.machineFingerprint(noFiles)).toBe(digest(`${UUID}:501`))
    expect(reads).toBe(2)
  }
})

test("Linux refuses a fingerprint when the machine-id is there but cannot be read", async () => {
  const identity = new MachineIdentity(runtime({ platform: "linux" }))
  const denied: IdentityFiles = { exists: async () => true, readFile: async () => unexpected() }
  await expect(identity.machineFingerprint(denied)).rejects.toThrow("machine-id")
})

test("Linux reads the first available machine-id in order and trims only that value", async () => {
  const calls: string[] = []
  const fs: IdentityFiles = {
    exists: async (path) => {
      calls.push(`exists:${path}`)
      return true
    },
    readFile: async (path) => {
      calls.push(`read:${path}`)
      return `  ${ID}\n`
    },
  }
  const identity = new MachineIdentity(runtime({ platform: "linux" }))
  expect(await identity.machineFingerprint(fs)).toBe(digest(`${ID}:501`))
  expect(calls).toEqual(["exists:/etc/machine-id", "read:/etc/machine-id"])
})

const linux = () => new MachineIdentity(runtime({ platform: "linux" }))
/** What the two machine-id files hold; an Error is one that cannot be read. */
const ids = (system: string | Error | null, dbus: string | Error | null = null): IdentityFiles => {
  const files = new Map([
    ["/etc/machine-id", system],
    ["/var/lib/dbus/machine-id", dbus],
  ])
  return {
    exists: async (path) => (files.get(path) ?? null) !== null,
    readFile: async (path) => {
      const held = files.get(path) ?? unexpected()
      if (held instanceof Error) throw held
      return held
    },
  }
}

test("Linux takes the dbus id when the system id is absent, unreadable or no id", async () => {
  for (const system of [null, new Error("unreadable"), " \n", "uninitialized\n", "0".repeat(32)]) {
    const files = ids(system, `${DBUS_ID}\n`)
    expect(await linux().machineFingerprint(files)).toBe(digest(`${DBUS_ID}:501`))
    expect(await linux().hasOwnId(files)).toBe(true)
  }
})

test("a Linux without a valid id keeps the fingerprint its licence was registered under, and says it has no id", async () => {
  for (const [system, before] of [
    [null, "501"],
    ["\n", ":501"],
    ["uninitialized\n", "uninitialized:501"],
  ] as const) {
    expect(await linux().machineFingerprint(ids(system))).toBe(digest(before))
    expect(await linux().hasOwnId(ids(system))).toBe(false)
  }
  expect(await linux().hasOwnId(ids(`${ID}\n`))).toBe(true)
  expect(await new MachineIdentity(runtime({})).hasOwnId(noFiles)).toBe(true)
})

test("Windows lowercases guid and SID, hashes their exact order with uid and caches only success", async () => {
  const calls: string[] = []
  const identity = new MachineIdentity(
    runtime({
      platform: "win32",
      uid: () => undefined,
      registry: () => {
        calls.push("registry")
        return { exitCode: 0, stdout: `MachineGuid REG_SZ ${UUID}`, stderr: "" }
      },
      userSid: () => {
        calls.push("sid")
        return "S-1-5-21-100"
      },
    }),
  )
  const expected = digest(`${UUID.toLowerCase()}:s-1-5-21-100:no-uid`)
  expect(await identity.machineFingerprint(noFiles)).toBe(expected)
  expect(await identity.machineFingerprint(noFiles)).toBe(expected)
  expect(calls).toEqual(["registry", "sid"])
})

test("Windows refuses failed commands and missing guid or SID, then retries an unsuccessful lookup", async () => {
  for (const failure of ["command", "guid", "sid"] as const) {
    let reads = 0
    const identity = new MachineIdentity(
      runtime({
        platform: "win32",
        registry: () => {
          reads++
          return {
            exitCode: reads === 1 && failure === "command" ? 1 : 0,
            stdout: reads === 1 && failure === "guid" ? "" : `MachineGuid REG_SZ ${UUID}`,
            stderr: failure === "command" ? "denied" : "",
          }
        },
        userSid: () => (reads === 1 && failure === "sid" ? "" : "S-1-5-21-100"),
      }),
    )
    await expect(identity.machineFingerprint(noFiles)).rejects.toThrow(
      failure === "command" ? "denied" : "missing MachineGuid or user SID",
    )
    expect(await identity.machineFingerprint(noFiles)).toBe(
      digest(`${UUID.toLowerCase()}:s-1-5-21-100:501`),
    )
    expect(reads).toBe(2)
  }
})

test("other systems use only uid and metadata retains suffix-before-trim, cap and fallback rules", async () => {
  const identity = new MachineIdentity(runtime({ platform: "freebsd" }))
  expect(await identity.machineFingerprint(noFiles)).toBe(digest("501"))
  expect(machineMeta("My-Mac.LOCAL")).toEqual({ machine: "My-Mac", product: "QualityLayer" })
  expect(machineMeta(" My-Mac.local ").machine).toBe("My-Mac.local")
  expect(machineMeta(" ")).toEqual({ machine: "Unnamed machine", product: "QualityLayer" })
  expect(machineMeta(` ${"a".repeat(90)}`).machine).toBe("a".repeat(80))
})
