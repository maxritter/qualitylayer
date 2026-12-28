import type { MemoryApi, MemoryPreview } from "../memory-contracts.ts"
import type { AutomationsReply, AutomationView, DeliveryView } from "../server/automations.ts"
import type { SetupFinishResult, SetupMilestone, SetupState } from "../server/setup.ts"
import type { AutomationsApi, AutomationTest } from "./api.ts"
import { ApiError, call } from "./http.ts"

const enc = encodeURIComponent

export const automationsApi: AutomationsApi = {
  list: () => call<AutomationsReply & { ok: true }>("/api/automations"),
  deliveries: (automation) =>
    call<{ deliveries: DeliveryView[] }>(
      `/api/automations/deliveries${automation === undefined ? "" : `?automation=${enc(automation)}`}`,
    ).then((r) => r.deliveries),
  add: (draft) =>
    call<{ automation: AutomationView }>("/api/automations", {
      method: "POST",
      body: JSON.stringify(draft),
    }).then((r) => r.automation),
  change: (id, patch) =>
    call<{ automation: AutomationView }>(`/api/automations/${enc(id)}`, {
      method: "PUT",
      body: JSON.stringify(patch),
    }).then((r) => r.automation),
  remove: (id) =>
    call<{ removed: string }>(`/api/automations/${enc(id)}`, { method: "DELETE" }).then(
      () => undefined,
    ),
  test: (id) => call<AutomationTest>(`/api/automations/${enc(id)}/test`, { method: "POST" }),
  testDraft: (draft) =>
    call<AutomationTest>("/api/automations/test", { method: "POST", body: JSON.stringify(draft) }),
  secret: (id) =>
    call<{ secret: string }>(`/api/automations/${enc(id)}/secret`).then((r) => r.secret),
}

function memoryParams(input: object): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== "") query.set(key, String(value))
  }
  return query.size > 0 ? `?${query}` : ""
}

export const memoryApi: MemoryApi = {
  repository: {
    preview: (project, operation) => call(`/api/memory/repository/${enc(project)}/${operation}`),
    export: (project) => call(`/api/memory/repository/${enc(project)}/export`, { method: "POST" }),
    restore: (project) =>
      call(`/api/memory/repository/${enc(project)}/restore`, { method: "POST" }),
    conflicts: (project) =>
      call(
        project === undefined
          ? "/api/memory/repository/conflicts"
          : `/api/memory/repository/${enc(project)}/conflicts`,
      ),
    compare: (project, id) => call(`/api/memory/repository/${enc(project)}/conflicts/${enc(id)}`),
    reconcile: (project, id, input) =>
      call(`/api/memory/repository/${enc(project)}/conflicts/${enc(id)}`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
  },
  pilotMigration: {
    scan: (input, signal) =>
      call("/api/memory/import/pilot/scan", {
        method: "POST",
        body: JSON.stringify(input),
        signal,
      }),
    records: (scan, group, offset) =>
      call("/api/memory/import/pilot/records", {
        method: "POST",
        body: JSON.stringify({ scan, group, offset }),
      }),
    review: (input) =>
      call("/api/memory/import/pilot/review", { method: "POST", body: JSON.stringify(input) }),
    apply: (input, signal) =>
      call("/api/memory/import/pilot/apply", {
        method: "POST",
        body: JSON.stringify(input),
        signal,
      }),
    cancel: (scan) =>
      call("/api/memory/import/pilot/cancel", { method: "POST", body: JSON.stringify({ scan }) }),
  },
  activity: (project, task) =>
    call(`/api/memory/projects/${enc(project)}/tasks/${enc(task)}/activity`),
  overview: (project) => call(`/api/memory/overview${memoryParams({ project })}`),
  settings: (patch) => call("/api/memory/settings", { method: "PUT", body: JSON.stringify(patch) }),
  projects: (query = {}) => call(`/api/memory/projects${memoryParams(query)}`),
  sharing: (project, enabled) =>
    call(`/api/memory/projects/${enc(project)}/sharing`, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  list: (query = {}) => call(`/api/memory/records${memoryParams(query)}`),
  read: (id) => call(`/api/memory/records/${enc(id)}`),
  retire: (id, active) =>
    call(`/api/memory/records/${enc(id)}`, {
      method: "PUT",
      body: JSON.stringify({ active }),
    }),
  confirm: (id, reason) =>
    call(`/api/memory/records/${enc(id)}/confirm`, {
      method: "PUT",
      body: JSON.stringify(reason === undefined ? {} : { reason }),
    }),
  pin: (id, pinned) =>
    call(`/api/memory/records/${enc(id)}/pin`, {
      method: "PUT",
      body: JSON.stringify({ pinned }),
    }),
  pinned: async (project) =>
    (await call<{ items: MemoryPreview[] }>(`/api/memory/projects/${enc(project)}/pinned`)).items,
  move: (from, to) =>
    call(`/api/memory/projects/${enc(from)}/move`, {
      method: "POST",
      body: JSON.stringify({ to }),
    }),
  importPilot: (input) =>
    call("/api/memory/import/pilot", { method: "POST", body: JSON.stringify(input) }),
}

/** Additive build API. Kept separate so demo and test implementations of Api remain valid. */
export const interactionApi = {
  task: (id: string) =>
    call<{ interaction: import("../interaction/contracts.ts").InteractionSnapshot }>(
      `/api/tasks/${enc(id)}/interaction`,
    ).then((r) => r.interaction),
  taskRoute: <T>(
    id: string,
    lane: "turn" | "shell" | "docs" | "steps",
    action: string,
    init?: RequestInit,
  ) => call<T>(`/api/tasks/${enc(id)}/interaction/${lane}/${action}`, init),
  shell: <T>(action: string, init?: RequestInit) =>
    call<T>(`/api/interaction/shell/${action}`, init),
}

/** Each install step as the server starts it, with the milestone it belongs to (none from an older server). */
export type SetupStepListener = (step: string, milestone?: SetupMilestone) => void

const MILESTONES: readonly string[] = ["checks", "cli", "agents"] satisfies SetupMilestone[]

function listenSetupEvents(onStep: SetupStepListener): Promise<EventSource | null> {
  if (typeof EventSource === "undefined") return Promise.resolve(null)
  const opened = new EventSource("/api/setup/events")
  return new Promise<EventSource>((resolve) => {
    opened.onmessage = (event: MessageEvent) => {
      try {
        const seen = JSON.parse(String(event.data)) as {
          type?: string
          step?: string
          milestone?: string
        }
        if (seen.type === "step" && seen.step !== undefined)
          onStep(
            seen.step,
            MILESTONES.includes(seen.milestone ?? "")
              ? (seen.milestone as SetupMilestone)
              : undefined,
          )
      } catch {
        // an event the page cannot read is only a step it does not show
      }
      resolve(opened)
    }
    opened.onerror = () => resolve(opened)
  })
}

/** A key goes through the same activation as `qualitylayer licence activate`; no key starts a trial. */
export function activateLicence(key: string): Promise<void> {
  return call<Record<string, unknown>>("/api/setup/licence", {
    method: "POST",
    body: JSON.stringify({ key }),
  }).then(() => undefined)
}

/** First-start setup. Apart from `Api`, which the website's demo implements: the demo has no setup. */
export const setupApi = {
  state: () => call<{ setup: SetupState }>("/api/setup").then((r) => r.setup),
  licence: activateLicence,
  /**
   * Install, calling `onStep` with each step as the server starts it. A refusal throws an `ApiError`
   * whose message is the plain sentence and whose `detail` is `{ move, detail }`: what to do, and
   * the installer's own words for Details.
   */
  finish: async (onStep: SetupStepListener): Promise<SetupFinishResult> => {
    const steps = await listenSetupEvents(onStep)
    try {
      const result = await postSetup()
      return { codexHooks: result.codexHooks }
    } finally {
      steps?.close()
    }
  },
}

/** `POST /api/setup` as `call` sends it, keeping a refusal's move and raw words that `call` drops. */
async function postSetup(): Promise<SetupFinishResult> {
  const response = await fetch("/api/setup", {
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json" },
  })
  const text = await response.text()
  let payload: { ok?: unknown; codexHooks?: SetupFinishResult["codexHooks"]; error?: unknown }
  try {
    payload = JSON.parse(text) as typeof payload
  } catch {
    payload = { ok: false, error: { code: "http", message: text || response.statusText } }
  }
  if (response.ok && payload.ok === true) return { codexHooks: payload.codexHooks ?? "unchanged" }
  const error = (payload.error ?? {}) as { code?: string; message?: string; move?: unknown }
  const raw = (payload.error ?? {}) as { detail?: unknown }
  throw new ApiError(
    error.message ?? "Setup couldn’t finish.",
    response.status,
    error.code ?? "http",
    undefined,
    {
      move: typeof error.move === "string" ? error.move : null,
      detail: typeof raw.detail === "string" ? raw.detail : (error.message ?? null),
    } satisfies SetupRefusal,
  )
}

/** What a refused setup says beside its message: the move, and the installer's own words. */
export type SetupRefusal = { move: string | null; detail: string | null }

export type SetupApi = Omit<typeof setupApi, "finish"> & {
  finish: (onStep: SetupStepListener) => Promise<SetupFinishResult> | Promise<void>
}
