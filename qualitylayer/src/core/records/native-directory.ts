import { realpath } from "node:fs/promises"
import { relative, resolve, sep } from "node:path"
import { type AnchoredRoot, pinNativeRoot } from "../filesystem/anchored-root.ts"
import { type RecordOwner, token } from "./contract.ts"
import { validateNativeOwner, validateNativeRegistration } from "./native-owner.ts"

export function requiredRecordBytes(bytes: Uint8Array | null) {
  if (bytes === null) throw Object.assign(new Error("Missing owner record"), { code: "ENOENT" })
  return bytes
}

function projectBytes(home: AnchoredRoot, projectId: string) {
  if (!token(projectId)) throw new Error("Invalid registered project")
  return requiredRecordBytes(home.read(`projects/${projectId}/project.json`, 64 * 1024))
}

/** The home's own folder; a missing home keeps its path, and pinning it reports why. */
async function canonicalHome(home: string) {
  try {
    return await realpath(home)
  } catch {
    return home
  }
}

/** Each real Fs seals one home identity and closes every native directory after its operation. */
export class NativeRecordDirectory {
  readonly home: string
  private identity: string | undefined

  constructor(home: string) {
    this.home = resolve(home)
  }

  private async withHome<T>(action: (root: AnchoredRoot) => Promise<T>) {
    // The home as configured may pass through a system alias (macOS /var → /private/var); pin the
    // folder it names. Everything below it is still opened without following links.
    const root = await pinNativeRoot(await canonicalHome(this.home))
    try {
      this.identity ??= root.identity
      if (root.identity !== this.identity) throw new Error("QualityLayer home identity changed")
      root.assertCurrentRoot()
      return await action(root)
    } finally {
      root.close()
    }
  }

  withOwner<T>(owner: RecordOwner, action: (root: AnchoredRoot) => Promise<T>) {
    return this.withHome(async (homeRoot) => {
      const root = homeRoot.directory(relative(this.home, owner.runtimeDir).split(sep).join("/"))
      try {
        await validateNativeRegistration(owner, projectBytes(homeRoot, owner.address.projectId))
        await validateNativeOwner(owner, homeRoot)
        homeRoot.assertCurrentRoot()
        root.assertCurrentRoot()
        return await action(root)
      } finally {
        root.close()
      }
    })
  }

  inspect(owner: RecordOwner) {
    return this.withHome(async (homeRoot) => {
      if (owner.address.kind !== "artifact")
        throw new Error("Artifact inspection cannot select a Task owner")
      await validateNativeRegistration(owner, projectBytes(homeRoot, owner.address.projectId))
      homeRoot.assertCurrentRoot()
      let root: AnchoredRoot
      try {
        root = homeRoot.directory(relative(this.home, owner.runtimeDir).split(sep).join("/"))
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") return "missing" as const
        throw cause
      }
      try {
        await validateNativeOwner(owner, homeRoot)
        root.assertCurrentRoot()
        return "present" as const
      } finally {
        root.close()
      }
    })
  }

  project(projectId: string) {
    return this.withHome(async (root) => projectBytes(root, projectId))
  }
}
