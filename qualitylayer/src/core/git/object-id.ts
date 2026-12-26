import { createHash } from "node:crypto"

/** The hash a repository names its objects with (`git rev-parse --show-object-format`). */
export type GitObjectFormat = "sha1" | "sha256"

/** Git's own name of an object with this content. It says which content this is; it protects nothing. */
export function gitObjectId(
  kind: "blob" | "tree",
  bytes: Uint8Array,
  format: GitObjectFormat,
): string {
  return createHash(format).update(`${kind} ${bytes.byteLength}\0`).update(bytes).digest("hex")
}
