import { constants, fstatSync, readSync, type Stats } from "node:fs"
import { sameFileIdentity } from "../../regular-file.ts"
import type { NativeFileProbe, NativeFileSnapshot, NativeFileStream } from "./anchored-root.ts"
import { api, closeOnExec, cString, failure } from "./posix-ffi.ts"

const fileObjectIdentity = (info: Stats) => JSON.stringify([info.dev, info.ino, info.birthtimeMs])
export const fileVersion = (info: Stats) =>
  JSON.stringify([fileObjectIdentity(info), info.size, info.mtimeMs, info.ctimeMs, info.mode])

function openReadOnlyNoFollow(parent: number, name: string, operation: string): number {
  const fd = api().openat(
    parent,
    cString(name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK | closeOnExec,
    0,
  )
  if (fd < 0) throw failure(operation)
  return fd
}

function regularRead(parent: number, name: string, maximum: number) {
  if (!Number.isSafeInteger(maximum) || maximum < 0) throw new Error("Invalid record byte cap")
  const fd = openReadOnlyNoFollow(parent, name, "Open owner record")
  try {
    const before = fstatSync(fd)
    if (!before.isFile() || before.size > maximum)
      throw new Error("Unsafe or oversized owner record")
    const bytes = new Uint8Array(Math.min(before.size + 1, maximum + 1))
    let used = 0
    while (used < bytes.length) {
      const count = readSync(fd, bytes, used, bytes.length - used, used)
      if (!count) break
      used += count
    }
    if (used !== before.size || !sameFileIdentity(before, fstatSync(fd)))
      throw new Error("Owner record changed during read")
    return { bytes: bytes.subarray(0, used), info: before }
  } finally {
    api().close(fd)
  }
}

export function snapshot(parent: number, name: string, maximum: number): NativeFileSnapshot {
  const { bytes, info } = regularRead(parent, name, maximum)
  return { bytes, identity: fileObjectIdentity(info), version: fileVersion(info) }
}

export async function stream(
  parent: number,
  name: string,
  maximum: number,
  consume: (bytes: Uint8Array) => Promise<void>,
): Promise<NativeFileStream> {
  if (!Number.isSafeInteger(maximum) || maximum < 0) throw new Error("Invalid stream byte cap")
  const fd = openReadOnlyNoFollow(parent, name, "Open streamed source")
  try {
    const before = fstatSync(fd)
    if (!before.isFile() || before.size > maximum)
      throw new Error("Unsafe or oversized streamed source")
    const bytes = new Uint8Array(64 * 1024)
    let used = 0
    for (;;) {
      const count = readSync(fd, bytes, 0, bytes.length, used)
      if (!count) break
      used += count
      if (used > before.size) throw new Error("Source changed during stream")
      await consume(bytes.subarray(0, count))
    }
    if (used !== before.size || !sameFileIdentity(before, fstatSync(fd)))
      throw new Error("Source changed during stream")
    return {
      identity: fileObjectIdentity(before),
      version: fileVersion(before),
      size: used,
      mtimeMs: before.mtimeMs,
    }
  } finally {
    api().close(fd)
  }
}

export function probe(parent: number, name: string, maximum: number): NativeFileProbe {
  if (!Number.isSafeInteger(maximum) || maximum < 0) throw new Error("Invalid tail byte cap")
  const fd = openReadOnlyNoFollow(parent, name, "Open native probe")
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || !Number.isSafeInteger(info.size))
      throw new Error("Unsafe native probe file")
    const bytes = Buffer.alloc(Math.min(info.size, maximum))
    let used = 0
    while (used < bytes.length) {
      const count = readSync(fd, bytes, used, bytes.length - used, info.size - bytes.length + used)
      if (!count) break
      used += count
    }
    return { bytes: bytes.subarray(0, used), size: info.size, mtimeMs: info.mtimeMs }
  } finally {
    api().close(fd)
  }
}
