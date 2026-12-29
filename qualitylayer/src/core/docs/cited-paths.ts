// Files a text names in backticks, and the evidence among them.

const BARE_FILE_EXTENSIONS = new Set([
  "bat",
  "bash",
  "c",
  "cc",
  "cfg",
  "cjs",
  "conf",
  "cpp",
  "cs",
  "css",
  "csv",
  "docx",
  "ex",
  "exs",
  "fish",
  "fs",
  "fsx",
  "go",
  "gif",
  "gradle",
  "h",
  "hpp",
  "html",
  "ini",
  "java",
  "jpeg",
  "jpg",
  "jl",
  "js",
  "json",
  "jsonc",
  "jsonl",
  "jsx",
  "kt",
  "lock",
  "lua",
  "md",
  "mdx",
  "mjs",
  "mod",
  "pdf",
  "php",
  "png",
  "proto",
  "py",
  "rb",
  "rs",
  "rst",
  "scss",
  "sh",
  "sql",
  "svelte",
  "sum",
  "svg",
  "swift",
  "toml",
  "ts",
  "tsv",
  "tsx",
  "txt",
  "vue",
  "webp",
  "woff",
  "woff2",
  "xml",
  "yaml",
  "yml",
  "zsh",
])

// These Web API members collide with a recognized file extension. Other
// uppercase basenames (App.tsx, Config.json) remain valid root-level files.
const DOTTED_API_MEMBERS = new Set(["Response.json", "Request.json"])

const EXTENSIONLESS_FILES = new Set([
  "Dockerfile",
  "Containerfile",
  "Makefile",
  "Justfile",
  "Procfile",
  "Gemfile",
  "Rakefile",
  "LICENSE",
  "CODEOWNERS",
])

/** Backticked path-like tokens; a bare dotted API name is not a file. */
export function extractPaths(text: string): string[] {
  const paths: string[] = []
  for (const match of text.matchAll(/`([^`\s]+)`/g)) {
    const token = match[1] ?? ""
    if (isPathLike(token)) paths.push(token)
  }
  return paths
}

/** Explicit statements that a quoted evidence path is absent are not citations. */
const ABSENT_EVIDENCE =
  /\b(?:no|missing|absent)\s+(?:(?:captured|saved|recorded)\s+)?`(?:evidence|records)\/[^`\s]+`|`(?:evidence|records)\/[^`\s]+`\s+(?:(?:is|are|was|were)\s+(?:missing|absent|not\s+(?:present|found|available))|(?:does|do)\s+not\s+exist)/gi

/** The cited evidence files, without a :line or :line-line suffix, relative to the task folder. */
export const evidenceIn = (text: string): string[] =>
  extractPaths(text.replace(ABSENT_EVIDENCE, ""))
    .filter((p) => p.startsWith("evidence/") || p.startsWith("records/"))
    .map((p) => p.replace(/:\d+(-\d+)?$/, ""))

function isBareFileName(token: string): boolean {
  if (
    EXTENSIONLESS_FILES.has(token) ||
    /^\.[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/.test(token)
  )
    return true
  const bare = /^[\w.-]+\.([A-Za-z][A-Za-z0-9]{0,7})$/.exec(token)
  if (bare === null || /^\d/.test(token) || DOTTED_API_MEMBERS.has(token)) return false
  // Without a directory, the extension is the only reliable distinction
  // between `README.md` and `Bun.write` or `console.log`. Unusual files can
  // be named with their relative directory to remove that ambiguity.
  return BARE_FILE_EXTENSIONS.has(bare[1]?.toLowerCase() ?? "")
}

function isPathLike(token: string): boolean {
  if (/^https?:/.test(token) || token.startsWith("-") || token.includes("(")) return false
  if (token.includes("/")) return /[A-Za-z0-9]/.test(token)
  return isBareFileName(token)
}
