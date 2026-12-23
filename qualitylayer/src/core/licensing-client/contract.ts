import type { Ctx, Result } from "../../ctx.ts"

export type IdentityFiles = {
  exists(path: string): Promise<boolean>
  readFile(path: string): Promise<string>
}

/** Native collection seams; the values stay local until reduced to a fingerprint. */
export type IdentityRuntime = {
  platform: NodeJS.Platform
  uid(): number | undefined
  ioreg(): Promise<string>
  registry(): { exitCode: number; stdout: string; stderr: string }
  userSid(): string
}

/** Polar receives this hostname metadata and the first 16 fingerprint characters as its label. */
export type MachineMetadata = { machine: string; product: string }

export type Tier = "trial" | "solo" | "team"

/** Held credential facts for explicit SSH activation and consented support requests. */
export type PublicHeldLicenceIdentity = {
  state: { tier: Tier; key: string } | null
  pending: { key: string } | null
}

export type LicensingTransport = {
  http: { fetch(url: string, init?: RequestInit): Promise<Response> }
  clock: { sleep(ms: number): Promise<void> }
}

/** `edition` names the trial asked for; only a service that knows it repeats it in its signed answer. */
export type TrialRequest = { fingerprint: string; product: string; edition: number }
export type EntitlementRequest = { key: string; activation?: string; fingerprint: string }
export type PolarValidateRequest = { key: string; organization_id: string }
export type PolarActivateRequest = PolarValidateRequest & {
  label: string
  meta: MachineMetadata
}
export type PolarDeactivateRequest = PolarValidateRequest & { activation_id: string }

export type AccessState =
  | "active"
  | "missing"
  | "deactivated"
  | "invalid"
  | "trial_expired"
  | "validation_required"
  /** Polar knows the key but did not register this machine: nothing to entitle yet. */
  | "activation_pending"

/** How a plan renews, as qualitylayer.dev signs it: how often, and the next date when it knows it (epoch ms). */
export type Renews = { every: "month" | "year"; at: number | null }

/** Until when a bought licence gets new versions (epoch ms), and whether this version came out in that time. */
export type UpdateWindow = { until: number; covered: boolean }

/** What was bought, where the signed licence says it. */
export type LicenceProduct = "individual" | "business" | "pilot-shell"

/** Why work cannot run; the App chooses its words by this, never by the message. */
export type LicenceReason = "trial_ended" | "updates_ended" | "inactive" | "offline"

export type Entitlement = {
  tier: Tier
  email: string
  expires: number | null
  /** Whole days left on a trial; null for a paid tier. */
  daysLeft: number | null
  /** How a paid plan renews, when qualitylayer.dev said; null otherwise. */
  renews: Renews | null
  /** Only a licence bought once has this. */
  updates?: UpdateWindow | null
  product?: LicenceProduct
}

export type VerifyOptions = {
  /** Browser startup shares one short network deadline; explicit activation keeps its own policy. */
  startup?: true
  /** Public keys that may sign a trial token or an entitlement; the default is the build's trusted set. */
  keys?: string[]
  /** `licence status` looks without starting a trial or adopting a licence. */
  passive?: boolean
  /** The caller asks a server next, which can vouch for a machine whose clock mark was lost. */
  reconnecting?: boolean
  /** The person asked to look again: the server is asked at once, whatever was asked before. */
  now?: true
  /** Told how adopting a Pilot Shell 11 key went, when there was one to adopt; for the move-over's report. */
  onV11Adoption?: (outcome: { ok: boolean; message?: string }) => void
  /** Told what made the check throw before it answers `licence_unchecked`; the App's server logs it. */
  onFailure?: (cause: unknown) => void
}

export type ActivationOptions = {
  keyEnv?: string
  /** Keep the key itself, also when an earlier activation of it named only a variable. */
  stored?: true
  newActivation?: true
  startup?: true
}

export type LicenceStatus = {
  state: AccessState
  tier: string | null
  email: string
  expires: number | null
  daysLeft: number | null
  /** The key this machine holds, masked: never whole. Null for a trial or no key. */
  key?: string | null
  /** How a paid plan renews, when qualitylayer.dev said. */
  renews?: Renews | null
  /** Only a licence bought once has this. */
  updates?: UpdateWindow | null
  /** When this version came out too late: the newest one the licence covers, where it is known. */
  coveredVersion?: string
  /** An earlier trial ended, and this version's own was not started or refused yet. */
  newTrial?: true
  product?: LicenceProduct
  portal: string
  buy: string
}

/**
 * What the rest of QualityLayer asks its licence part. `#licence` in package.json names who answers:
 * src/core/licence/ in the released App, absent.ts in a copy built from the readable source.
 */
export type LicenceAccess = {
  /** Is this machine entitled? Asks qualitylayer.dev when its answer is due, and starts the trial. */
  verify(ctx: Ctx, options?: VerifyOptions): Promise<Result<Entitlement>>
  /** What the licence pages show. Never uses the network. */
  status(ctx: Ctx, options?: VerifyOptions): Promise<LicenceStatus>
  activate(
    ctx: Ctx,
    key: string,
    keys?: string[],
    options?: ActivationOptions,
  ): Promise<Result<Entitlement>>
  deactivate(ctx: Ctx): Promise<Result<{ deactivated: true }>>
  /** The credential this machine holds, for handing its key to a computer added over ssh. */
  heldIdentity(ctx: Ctx): Promise<PublicHeldLicenceIdentity>
  /** The files whose change makes an earlier answer of `verify` stale. */
  stampPaths(ctx: Ctx): string[]
  /**
   * Writes until when updates run beside the signed licence, for the desktop shell, when an earlier
   * version dropped it. Run once as the server starts; never uses the network.
   */
  restoreUpdatesHint(ctx: Ctx): Promise<void>
  /** What a check that threw says to the person. */
  uncheckedMessage(ctx: Ctx, cause: unknown): string
}

/** The one answer to "may work run here?", kept between questions; `ctx.admission` holds it. */
export type Admission = {
  check(): Promise<Result<unknown>>
  /** Ask again next time, after a key was activated. */
  invalidate(): void
}
