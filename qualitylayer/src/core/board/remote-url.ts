function cleanGitPath(value: string): string {
  let cleaned = value.replaceAll("\\", "/")
  while (cleaned.startsWith("/")) cleaned = cleaned.slice(1)
  while (cleaned.endsWith("/")) cleaned = cleaned.slice(0, -1)
  return cleaned.toLowerCase().endsWith(".git") ? cleaned.slice(0, -4) : cleaned
}

function hosted(rawHost: string, rawPath: string) {
  const host = rawHost.toLowerCase()
  const path = cleanGitPath(rawPath).toLowerCase()
  return host && path ? `${host}/${path}` : null
}

function localPath(raw: string) {
  const local = cleanGitPath(raw)
  return local ? `local:${local}` : null
}

function fromUrl(raw: string) {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === "file:"
      ? localPath(decodeURIComponent(parsed.pathname))
      : hosted(parsed.hostname, parsed.pathname)
  } catch {
    return null
  }
}

/**
 * Normalize a Git remote URL across SSH SCP syntax, ssh://, http(s)://, and local paths
 * so two clones of the same repository on different machines match identically.
 */
export function normalizeRemoteUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes("\0")) return null
  const scp = /^(?:[^@/\s]+@)?([A-Za-z0-9.-]+):(.+)$/.exec(trimmed)
  if (scp && !trimmed.includes("://")) return hosted(scp[1] ?? "", scp[2] ?? "")
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return fromUrl(trimmed)
  return localPath(trimmed)
}
