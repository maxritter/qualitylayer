import { addressOverride } from "../install/address-policy.ts"
import type { Env } from "../platform/environment.ts"

export const HTTP_TIMEOUT_MS = 30_000

const apiBase = (env: Env) =>
  addressOverride(env, "QUALITYLAYER_API_BASE") ?? "https://qualitylayer.dev"
export const trialApiUrl = (env: Env) => `${apiBase(env)}/api/trial/start`
export const siteUrl = (env: Env, path: string) => `${apiBase(env)}${path}`
