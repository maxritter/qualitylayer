import { dlopen, ptr } from "bun:ffi"
import { randomBytes } from "node:crypto"
import { windowsUserSid } from "../../src/core/platform.ts"
import {
  PROTOCOL_VERSION,
  type ProcessIdentity,
  type RunRecord,
} from "../../src/core/run/contracts.ts"
import { processIdentity, socketPath, writeHost } from "../../src/core/run/registry.ts"

// A fixture lead that stands for a real one. A managed run on Windows is owned through a named Job
// object (`windows.ts`), and `leadCaller` accepts only a process that is in the Job of its run's
// host record: a bare process identity is refused there ("Only this run's lead native session can
// bind"). `ownedLead` makes this process the host and the lead of a run, in a real Job of the name
// the product gives it, so the same test body proves the same behaviour on every platform.

const wide = (value: string) => Buffer.from(`${value}\0`, "utf16le")

type Native = {
  kernel: ReturnType<typeof loadKernel>
  security: ReturnType<typeof loadSecurity>
}
function loadKernel() {
  return dlopen("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "u64" },
    AssignProcessToJobObject: { args: ["u64", "u64"], returns: "i32" },
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    CloseHandle: { args: ["u64"], returns: "i32" },
    GetCurrentProcess: { args: [], returns: "u64" },
    GetLastError: { args: [], returns: "u32" },
    LocalFree: { args: ["u64"], returns: "u64" },
  })
}
function loadSecurity() {
  return dlopen("advapi32.dll", {
    ConvertStringSecurityDescriptorToSecurityDescriptorW: {
      args: ["ptr", "u32", "ptr", "ptr"],
      returns: "i32",
    },
  })
}
let native: Native | undefined
// The process keeps every Job handle until it ends, as a host does: closing the last handle of a
// Job with a member would not end it, but nothing in a test needs it to.
const held: bigint[] = []

/** Make a Job of this name, put this process in it, and put `also` (a child of this process) in it too. */
function joinNewJob(name: string, also?: number): void {
  native ??= { kernel: loadKernel(), security: loadSecurity() }
  const { kernel, security } = native
  const descriptor = new BigUint64Array(1)
  const sddl = wide(`D:P(A;;GA;;;${windowsUserSid()})`)
  if (
    !security.symbols.ConvertStringSecurityDescriptorToSecurityDescriptorW(
      ptr(sddl),
      1,
      ptr(descriptor),
      null,
    )
  )
    throw new Error(`Job security descriptor failed (Win32 ${kernel.symbols.GetLastError()})`)
  try {
    const attributes = new Uint8Array(24),
      view = new DataView(attributes.buffer)
    view.setUint32(0, 24, true)
    view.setBigUint64(8, new DataView(descriptor.buffer).getBigUint64(0, true), true)
    const encodedName = wide(name)
    const job = BigInt(kernel.symbols.CreateJobObjectW(ptr(attributes), ptr(encodedName)))
    if (!job) throw new Error(`CreateJobObjectW failed (Win32 ${kernel.symbols.GetLastError()})`)
    held.push(job)
    // A process already in a Job makes the new one its child; membership of the new Job holds.
    if (!kernel.symbols.AssignProcessToJobObject(job, kernel.symbols.GetCurrentProcess()))
      throw new Error(
        `AssignProcessToJobObject failed (Win32 ${kernel.symbols.GetLastError()}) after ${held.length - 1} earlier Jobs`,
      )
    if (also !== undefined) {
      // PROCESS_SET_QUOTA | PROCESS_TERMINATE
      const other = BigInt(kernel.symbols.OpenProcess(0x101, 0, also))
      if (!other)
        throw new Error(`OpenProcess ${also} failed (Win32 ${kernel.symbols.GetLastError()})`)
      try {
        if (!kernel.symbols.AssignProcessToJobObject(job, other))
          throw new Error(
            `AssignProcessToJobObject ${also} failed (Win32 ${kernel.symbols.GetLastError()})`,
          )
      } finally {
        kernel.symbols.CloseHandle(other)
      }
    }
  } finally {
    if (descriptor[0]) kernel.symbols.LocalFree(descriptor[0])
  }
}

/**
 * What `updateRun` takes to make a process the lead of `run`'s current generation: its identity,
 * and on Windows also the host (this process) and the Job that names both. Elsewhere the process
 * identity alone is the lead. The lead is this process, or `leadPid`, a process this one started.
 */
export function ownedLead(
  home: string,
  run: Pick<RunRecord, "id" | "generation" | "agent" | "cwd" | "startedAt">,
  knownBy: "lead" | "descendant" = "descendant",
  leadPid: number = process.pid,
): { lead: ProcessIdentity; host?: ProcessIdentity } {
  const lead = processIdentity(leadPid, knownBy)
  if (!lead) throw new Error("fixture process identity missing")
  if (process.platform !== "win32") return { lead }
  const host = processIdentity(process.pid, "host")
  if (!host) throw new Error("fixture host identity missing")
  const windowsJob = `Local\\QualityLayer-${process.pid}-${run.id}-${run.generation}-${randomBytes(24).toString("hex")}`
  joinNewJob(windowsJob, leadPid === process.pid ? undefined : leadPid)
  lead.windowsJob = windowsJob
  writeHost(home, run.id, {
    protocol: PROTOCOL_VERSION,
    run: run.id,
    generation: run.generation,
    pid: host.pid,
    processStart: host.processStart,
    pidDomain: host.pidDomain,
    windowsJob,
    lead,
    socket: socketPath(home, run.id),
    tokenHash: "0".repeat(64),
    agent: run.agent,
    cwd: run.cwd,
    startedAt: run.startedAt,
    status: "running",
  })
  return { lead, host }
}
