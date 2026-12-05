// Filesystem ownership, POSIX permissions and Windows ACL verification helpers.

import { lstat, open, readlink } from "node:fs/promises"
import { dirname, relative, resolve } from "node:path"
import { ownerOnlyFile, powershell, windowsUserSid } from "./platform-windows.ts"

const windows = process.platform === "win32"

/** Another unprivileged account must not be able to replace a pathname component. */
export function safePosixDirectory(entry: { uid: number; mode: number }, user: number): boolean {
  return (
    (entry.uid === user || entry.uid === 0) &&
    ((entry.mode & 0o022) === 0 || (entry.mode & 0o1000) !== 0)
  )
}

export type DirectoryAcl = {
  owner: string
  rules: { sid: string; rights: number; allow: boolean; inheritOnly: boolean }[]
}

const BASE_REPLACE_RIGHTS =
  0x10 | 0x100 | 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x10000000 | 0x40000000

function isValidAclRule(rule: DirectoryAcl["rules"][number] | null | undefined): boolean {
  if (!rule || typeof rule.sid !== "string") return false
  const validFlags = typeof rule.allow === "boolean" && typeof rule.inheritOnly === "boolean"
  const validRights =
    Number.isSafeInteger(rule.rights) && rule.rights >= -0x80000000 && rule.rights <= 0xffffffff
  return validFlags && validRights
}

function isSafeAclRule(
  rule: DirectoryAcl["rules"][number],
  trusted: Set<string>,
  replaceRights: number,
): boolean {
  if (!isValidAclRule(rule)) return false
  if (!rule.allow || rule.inheritOnly || trusted.has(rule.sid)) return true
  return ((rule.rights >>> 0) & replaceRights) === 0
}

/** Conservative ACL decision: deny rules never excuse a potentially dangerous allow rule. */
export function safeWindowsDirectoryAcl(
  value: unknown,
  user: string,
  privateLeaf = false,
  trustedInstaller?: string,
): boolean {
  const acl = value as Partial<DirectoryAcl> | null
  const trusted = new Set([user, "S-1-5-18", "S-1-5-32-544"])
  if (trustedInstaller && /^S-1-5-80(?:-\d+){5}$/.test(trustedInstaller))
    trusted.add(trustedInstaller)
  // Delete/ownership/ACL rights and metadata writes can replace or redirect an ancestor.
  // Merely creating siblings at a drive root cannot replace an existing, protected child.
  const replaceRights = BASE_REPLACE_RIGHTS | (privateLeaf ? 0x2 | 0x4 : 0)
  const validOwner = typeof acl?.owner === "string" && trusted.has(acl.owner)
  if (!validOwner || !Array.isArray(acl?.rules) || acl.rules.length === 0) return false
  return acl.rules.every((rule) => isSafeAclRule(rule, trusted, replaceRights))
}

function ancestorPaths(path: string): string[] {
  const paths: string[] = []
  let current = resolve(path)
  while (true) {
    paths.unshift(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return paths
}

const MAX_SYSTEM_SYMLINK_DEPTH = 4

function isTrustedSystemSymlink(
  entry: { uid: number; isSymbolicLink(): boolean },
  isLeaf: boolean,
  parentNonWritable: boolean,
  depth: number,
): boolean {
  if (windows || isLeaf || !parentNonWritable || depth >= MAX_SYSTEM_SYMLINK_DEPTH) return false
  return entry.isSymbolicLink() && entry.uid === 0
}

async function existingSafeAncestors(targetPath: string, depth = 0): Promise<string[]> {
  const full = resolve(targetPath)
  const paths = ancestorPaths(full)
  const existing: string[] = []
  let parentNonWritable = true
  for (let i = 0; i < paths.length; i++) {
    const directory = paths[i] as string
    const entry = await lstat(directory).catch((cause) => {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null
      throw cause
    })
    if (entry === null) continue
    const isLeaf = i === paths.length - 1
    if (isTrustedSystemSymlink(entry, isLeaf, parentNonWritable, depth)) {
      const target = resolve(dirname(directory), await readlink(directory))
      return existingSafeAncestors(resolve(target, relative(directory, full)), depth + 1)
    }
    if (!entry.isDirectory() || entry.isSymbolicLink())
      throw new Error(`Unsafe directory entry: ${directory}`)
    if (!windows && !safePosixDirectory(entry, process.getuid?.() ?? -1))
      throw new Error(`Unsafe directory ownership or permissions: ${directory}`)
    parentNonWritable = !windows && (entry.mode & 0o022) === 0
    existing.push(directory)
  }
  return existing
}

const ACL_QUERY_SCRIPT =
  "$qlRecords = @(foreach ($qlPath in $qlInput.paths) { " +
  "$qlAcl = [IO.Directory]::GetAccessControl($qlPath, ([Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Access)); " +
  "$qlOwner = $qlAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value; " +
  "$qlRules = @($qlAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { " +
  "@{ sid = $_.IdentityReference.Value; rights = [int64]$_.FileSystemRights; allow = ($_.AccessControlType -eq 'Allow'); inheritOnly = (([int]$_.PropagationFlags -band 2) -ne 0) } }); " +
  "@{ path = $qlPath; owner = $qlOwner; rules = $qlRules } }); " +
  "$qlInstaller = ([Security.Principal.NTAccount]::new('NT SERVICE', 'TrustedInstaller')).Translate([Security.Principal.SecurityIdentifier]).Value; " +
  "ConvertTo-Json -InputObject @{ directories = @($qlRecords); trustedInstaller = $qlInstaller } -Depth 5 -Compress"

function assertWindowsDirectoryAcls(existing: readonly string[]): void {
  // A cold Windows PowerShell takes 5 to 18 s to start on a busy or scanned machine; the default
  // 15 s ended the query and refused the directory ("Directory ACL evidence unavailable").
  const [code, text] = powershell(ACL_QUERY_SCRIPT, { paths: existing }, 60_000)
  if (code !== 0) throw new Error("Directory ACL evidence unavailable")
  let evidence: { directories?: unknown; trustedInstaller?: unknown }
  try {
    evidence = JSON.parse(text)
  } catch {
    throw new Error("Malformed directory ACL evidence")
  }
  const sid = windowsUserSid()
  const records = evidence?.directories
  const installer =
    typeof evidence?.trustedInstaller === "string" ? evidence.trustedInstaller : undefined
  const valid =
    Array.isArray(records) &&
    records.length === existing.length &&
    records.every(
      (record, index) =>
        record?.path === existing[index] &&
        safeWindowsDirectoryAcl(record, sid, index === existing.length - 1, installer),
    )
  if (!valid) throw new Error("Unsafe directory ACL")
}

/** Read-only filesystem capability. Existing directories' permissions are never changed. */
export async function assertSafeDirectory(path: string): Promise<void> {
  const existing = await existingSafeAncestors(path)
  if (windows) assertWindowsDirectoryAcls(existing)
}

/** Protect an empty file before any secret is written; preserve exclusive creation. */
export async function writePrivateFile(
  file: string,
  content: string,
  exclusive = false,
): Promise<void> {
  const handle = await open(file, exclusive ? "wx" : "w", 0o600)
  try {
    if (windows) ownerOnlyFile(file)
    else await handle.chmod(0o600)
    await handle.writeFile(content, "utf8")
  } finally {
    await handle.close()
  }
}
