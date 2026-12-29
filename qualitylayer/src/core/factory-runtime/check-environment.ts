// The minimal environment a check runs in: NEVER GH_TOKEN, ANTHROPIC_API_KEY, OPENAI_API_KEY, AWS_*, etc.

const SAFE_BASE_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TEMP",
  "TMP",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  // A round's commands run on packages borrowed from the person (round-frozen.ts).
  "UV_NO_SYNC",
  "PYTHONDONTWRITEBYTECODE",
])

/** Patterns that must NEVER pass through even if accidentally present in ambient env. */
const SECRET_ENV_PATTERN =
  /(?:^|_)(?:TOKEN|SECRET|API_KEY|ACCESS_KEY|PASSWORD|PASSWD|AUTH|CREDENTIAL|PRIVATE_KEY|COOKIE|SESSION_KEY)(?:$|_)|^AWS_|^GH_|^GITHUB_|^GITLAB_|^BITBUCKET_|^OPENAI_|^ANTHROPIC_|^GOOGLE_API|^GEMINI_|^XAI_|^NPM_TOKEN/i

type EnvSource = { get(name: string): string | undefined }

/** The variables a manifest declares by name, where the environment holds them. */
function declaredEnv(source: EnvSource, allowedEnv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = Object.create(null)
  for (const rawName of allowedEnv) {
    const name = rawName.trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) continue
    const val = source.get(name)
    if (val !== undefined) out[name] = val
  }
  return out
}

const checkMetadata = (metadata: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(metadata).filter(([name]) => name.startsWith("QL_")))

/**
 * Construct a scrubbed minimal environment for deterministic checks & command reviews.
 * Passes ONLY standard non-secret OS keys, non-secret `QL_*` check metadata, and explicitly
 * manifest-declared `allowedEnv` names (rejecting known secret variable patterns unless explicitly
 * declared and non-empty in `allowedEnv`).
 */
export function buildScrubbedCheckEnv(
  source: EnvSource,
  options: {
    allowedEnv?: readonly string[]
    metadata?: Readonly<Record<string, string>>
    isolatedTmpDir?: string
  } = {},
): Record<string, string> {
  const out: Record<string, string> = Object.create(null)
  for (const key of SAFE_BASE_ENV_KEYS) {
    const val = source.get(key)
    if (val !== undefined && !SECRET_ENV_PATTERN.test(key)) out[key] = val
  }
  if (options.isolatedTmpDir) {
    out.TMPDIR = options.isolatedTmpDir
    out.TEMP = options.isolatedTmpDir
    out.TMP = options.isolatedTmpDir
  }
  return Object.assign(
    out,
    declaredEnv(source, options.allowedEnv ?? []),
    checkMetadata(options.metadata ?? {}),
  )
}
