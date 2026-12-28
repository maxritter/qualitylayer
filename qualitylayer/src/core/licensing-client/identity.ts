import { createHash } from "node:crypto"
import { hostname } from "node:os"
import { windowsSystemCommand, windowsUserSid } from "../platform.ts"
import type { IdentityFiles, IdentityRuntime, MachineMetadata } from "./contract.ts"

const nativeRuntime: IdentityRuntime = {
  platform: process.platform,
  uid: () => process.getuid?.(),
  ioreg: async () => {
    const proc = Bun.spawn(["/usr/sbin/ioreg", "-rd1", "-c", "IOPlatformExpertDevice"], {
      stdout: "pipe",
      stderr: "ignore",
    })
    return new Response(proc.stdout).text()
  },
  registry: () => {
    const result = Bun.spawnSync(
      [
        windowsSystemCommand("reg.exe"),
        "query",
        "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
        "/v",
        "MachineGuid",
        "/reg:64",
      ],
      { stdout: "pipe", stderr: "pipe", windowsHide: true, timeout: 5000 },
    )
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  },
  userSid: windowsUserSid,
}

/** What a computer without a machine ID reads; a licence key works there as anywhere else. */
export const NO_MACHINE_ID =
  "A trial needs this computer's machine ID, and it has none. Create one with `tr -d - </proc/sys/kernel/random/uuid | sudo tee /etc/machine-id`, then try again. Or enter a licence key."

const LINUX_IDS = ["/etc/machine-id", "/var/lib/dbus/machine-id"]

/** 32 hexadecimal digits that say something: an empty, "uninitialized" or all-zero file names no computer. */
const isMachineId = (value: string): boolean => {
  const digits = value.replaceAll("-", "")
  return /^[0-9a-f]{32}$/i.test(digits) && !/^0+$/.test(digits)
}

/** What Linux calls this computer. `value`: the first valid ID, or else what the first file says. */
async function linuxId(
  fs: IdentityFiles,
): Promise<{ value: string | undefined; valid: boolean; unreadable: boolean }> {
  let said: string | undefined
  let unreadable = false
  for (const path of LINUX_IDS) {
    try {
      if (!(await fs.exists(path))) continue
      const value = (await fs.readFile(path)).trim()
      if (isMachineId(value)) return { value, valid: true, unreadable }
      said ??= value
    } catch {
      // An unreadable first machine-id still allows the dbus fallback.
      unreadable = true
    }
  }
  return { value: said, valid: false, unreadable }
}

/** One process-wide collector in production; isolated collectors keep synthetic checks independent. */
export class MachineIdentity {
  private hardwareUuid: Promise<string | null> | undefined
  private windowsIdentity: string | undefined

  constructor(private readonly runtime: IdentityRuntime = nativeRuntime) {}

  macHardwareUuid(named?: string): Promise<string | null> {
    if (named !== undefined && /^[0-9A-Fa-f-]{36}$/.test(named)) return Promise.resolve(named)
    this.hardwareUuid ??= (async () => {
      try {
        const output = await this.runtime.ioreg()
        return /"IOPlatformUUID" = "([0-9A-Fa-f-]{36})"/.exec(output)?.[1] ?? null
      } catch {
        return null
      }
    })()
    const read = this.hardwareUuid
    // A failed read is tried again the next time; only the id itself is kept.
    void read.then((uuid) => {
      if (uuid === null && this.hardwareUuid === read) this.hardwareUuid = undefined
    })
    return read
  }

  /** Root, most often through sudo: another account with a fingerprint of its own. */
  isRoot(): boolean {
    return this.runtime.uid() === 0
  }

  private windowsMachineIdentity(): string {
    if (this.windowsIdentity === undefined) {
      const result = this.runtime.registry()
      const guid = /MachineGuid\s+REG_SZ\s+([0-9a-f-]{36})/i.exec(result.stdout)?.[1]
      const identity = `${guid ?? ""}:${this.runtime.userSid()}`
      if (result.exitCode !== 0 || !/^[0-9a-f-]{36}:S-\d(?:-\d+)+$/i.test(identity)) {
        throw new Error(
          `cannot identify this Windows machine: ${result.stderr || "missing MachineGuid or user SID"}`,
        )
      }
      this.windowsIdentity = identity.toLowerCase()
    }
    return this.windowsIdentity
  }

  /** Whether the fingerprint tells this computer from every other: a Linux without a machine ID has none. */
  async hasOwnId(fs: IdentityFiles): Promise<boolean> {
    return this.runtime.platform !== "linux" || (await linuxId(fs)).valid
  }

  /**
   * Throws when the system does not give its hardware id: a fingerprint made without it would be
   * another machine's, and a licence held here would look like a stranger's.
   */
  async machineFingerprint(fs: IdentityFiles, named?: string): Promise<string> {
    const parts: string[] = []
    if (this.runtime.platform === "win32") parts.push(this.windowsMachineIdentity())
    if (this.runtime.platform === "darwin") {
      const uuid = await this.macHardwareUuid(named)
      if (uuid === null) throw new Error("this Mac's hardware ID could not be read. Try again.")
      parts.push(uuid)
    }
    if (this.runtime.platform === "linux") {
      const { value, unreadable } = await linuxId(fs)
      if (unreadable && !value)
        throw new Error("this computer's machine-id could not be read. Try again.")
      // Without a valid ID the fingerprint stays what it was, so that a licence registered on such a
      // computer goes on; it does not tell two of them apart, and `hasOwnId` says so.
      if (value !== undefined) parts.push(value)
    }
    parts.push(String(this.runtime.uid() ?? "no-uid"))
    return createHash("sha256").update(parts.join(":")).digest("hex")
  }
}

export const machineIdentity = new MachineIdentity()

/** Hostname metadata goes to Polar; raw hardware identifiers never enter this object. */
export function machineMeta(name = hostname()): MachineMetadata {
  const machine = name
    .replace(/\.local$/i, "")
    .trim()
    .slice(0, 80)
  return { machine: machine === "" ? "Unnamed machine" : machine, product: "QualityLayer" }
}
