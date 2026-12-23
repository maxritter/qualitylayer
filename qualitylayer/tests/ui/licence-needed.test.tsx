// The card in the place of work that needs a licence: chosen by the reason, never by the message; the
// key, asking again, and where the App shows it while every reading page stays (App Model: licence-needed).

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { ApiError, licenceRefusal } = await import("../../src/ui/http.ts")
const { needOfError, needOfLicence } = await import("../../src/ui/licence-words.ts")
const { LicenceNeeded } = await import("../../src/ui/LicenceNeeded.tsx")

type Api = import("../../src/ui/api.ts").Api
type Licence = import("../../src/ui/api.ts").Licence
type LicenceNeed = import("../../src/ui/licence-words.ts").LicenceNeed

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, "", "/")
})
afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const UNTIL = Date.UTC(2027, 11, 22)
const refused = (error: Record<string, unknown>) =>
  new ApiError(
    "any words",
    402,
    String(error.code ?? "licence_required"),
    "https://qualitylayer.dev/pricing",
    error,
  )

function card(need: LicenceNeed, extra: Partial<Parameters<typeof LicenceNeeded>[0]> = {}) {
  return rtl.render(
    <LicenceNeeded need={need} onKey={async () => {}} onRetry={async () => {}} {...extra} />,
  )
}
const title = () => rtl.within(document.body).getByRole("heading", { level: 1 }).textContent

describe("why work cannot start", () => {
  test("a refused request is read by its reason, whatever its message says", () => {
    expect(needOfError(refused({ reason: "trial_ended", message: "x" }))?.reason).toBe(
      "trial_ended",
    )
    expect(
      needOfError(refused({ reason: "updates_ended", until: UNTIL, coveredVersion: "16.4.0" })),
    ).toMatchObject({ reason: "updates_ended", until: UNTIL, coveredVersion: "16.4.0" })
    const misleading = new ApiError("The trial has ended", 402, "licence_required", undefined, {
      reason: "offline",
    })
    expect(needOfError(misleading)?.reason).toBe("offline")
    expect(needOfError(refused({ code: "licence_unchecked" }))?.reason).toBe("unchecked")
    expect(needOfError(refused({}))?.reason).toBe("inactive")
    expect(needOfError(new ApiError("no", 403, "not_owner"))).toBeNull()
    expect(needOfError(null)).toBeNull()
  })

  test("the licence itself says the same", () => {
    const reason = (licence: Licence) => needOfLicence(licence)?.reason ?? null
    expect(reason({ state: "active", tier: "trial", daysLeft: 0 })).toBeNull()
    expect(reason({ state: "active", updates: { until: UNTIL, covered: true } })).toBeNull()
    expect(reason({ state: "active", updates: { until: UNTIL, covered: false } })).toBe(
      "updates_ended",
    )
    expect(reason({ state: "trial_expired" })).toBe("trial_ended")
    expect(reason({ state: "validation_required" })).toBe("offline")
    expect(reason({ state: "missing" })).toBe("missing")
    const covered = { until: UNTIL, covered: false }
    expect(
      needOfLicence({ state: "active", updates: covered, coveredVersion: "16.4.0" }),
    ).toMatchObject({ until: UNTIL, coveredVersion: "16.4.0" })
    for (const state of ["deactivated", "invalid", "activation_pending"])
      expect(reason({ state }), state).toBe("inactive")
    expect(needOfLicence(null)).toBeNull()
  })
})

describe("the card", () => {
  test("a trial that ended: the work is kept and a plan is the way on", () => {
    const view = card({ reason: "trial_ended" })
    expect(title()).toBe("Your trial has ended")
    expect(view.container.textContent).toContain("Your plans and tasks are kept.")
    const plan = view.getByRole("link", { name: "Choose a plan" })
    expect(plan.getAttribute("href")).toBe("https://qualitylayer.dev/pricing")
    expect(plan.className).toContain("primary")
  })

  test("a licence that is not active here leads to its billing account, not to the plans", () => {
    const view = card({ reason: "inactive", url: "https://qualitylayer.dev/pricing" })
    expect(view.getByRole("link", { name: "Open billing account" }).getAttribute("href")).toBe(
      "https://qualitylayer.dev/billing",
    )
    expect(view.queryByRole("link", { name: "Choose a plan" })).toBeNull()
  })

  test("updates that ended: the day, a year more, and the newest covered version", () => {
    const view = card({ reason: "updates_ended", until: UNTIL, coveredVersion: "16.4.0" })
    expect(view.getByTestId("blocked-why").textContent).toBe(
      "This version came out after your updates ended on Dec 22, 2027.",
    )
    expect(view.getByRole("link", { name: "Add a year of updates" }).getAttribute("href")).toBe(
      "https://qualitylayer.dev/billing?add=updates",
    )
    expect(view.getByRole("link", { name: "Get version 16.4.0" }).getAttribute("href")).toBe(
      "https://github.com/maxritter/qualitylayer/releases/tag/v16.4.0",
    )
    expect(view.queryByRole("link", { name: "Choose a plan" })).toBeNull()
    rtl.cleanup()
    expect(
      card({ reason: "updates_ended", until: UNTIL })
        .getByRole("link", { name: "Get an earlier version" })
        .getAttribute("href"),
    ).toBe("https://github.com/maxritter/qualitylayer/releases")
  })

  test("a check that could not run offers no plans, and Try again says when nothing answered", async () => {
    const onRetry = mock(async () => {
      throw new Error("Still no answer.")
    })
    const view = card({ reason: "offline" }, { onRetry })
    expect(title()).toBe("The licence could not be checked")
    expect(view.queryByRole("link", { name: "Choose a plan" })).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
    expect((await view.findByRole("alert")).textContent).toBe("Still no answer.")
    expect(onRetry).toHaveBeenCalledTimes(1)
    rtl.cleanup()
    const mend = card({ reason: "unchecked", message: "Give them back with: `sudo chown`" })
    expect(mend.getByTestId("blocked-why").querySelector("code")?.textContent).toBe("sudo chown")
  })

  test("a refusal that sends the person to the billing account leads there", async () => {
    const onKey = async () => {
      throw new Error("All 5 are in use. Release one in your billing account, then activate again.")
    }
    const view = card({ reason: "trial_ended" }, { onKey })
    rtl.fireEvent.click(view.getByRole("button", { name: "I have a licence key" }))
    const field = view.getByLabelText("Licence key") as HTMLInputElement
    rtl.fireEvent.change(field, { target: { value: "QL-FULL" } })
    rtl.fireEvent.submit(field.form as HTMLFormElement)
    const link = await view.findByRole("link", { name: "your billing account" })
    expect(link.getAttribute("href")).toBe("https://qualitylayer.dev/billing")
    expect(view.getByRole("alert").textContent).toBe(
      "All 5 are in use. Release one in your billing account, then activate again.",
    )
  })

  test("a key: the field takes focus, Enter sends it once, and a refusal keeps it with its words", async () => {
    let refuse = () => {}
    const onKey = mock(
      (_key: string) =>
        new Promise<void>((_, reject) => {
          refuse = () => reject(new Error("This key was not accepted."))
        }),
    )
    const view = card({ reason: "inactive" }, { onKey })
    rtl.fireEvent.click(view.getByRole("button", { name: "I have a licence key" }))
    const field = view.getByLabelText("Licence key") as HTMLInputElement
    expect(document.activeElement).toBe(field)
    const activate = view.getByRole("button", { name: "Activate" }) as HTMLButtonElement
    expect(activate.disabled).toBe(true)
    rtl.fireEvent.change(field, { target: { value: "QL-BAD" } })
    rtl.fireEvent.submit(field.form as HTMLFormElement)
    rtl.fireEvent.submit(field.form as HTMLFormElement)
    expect(onKey).toHaveBeenCalledTimes(1)
    refuse()
    expect((await view.findByRole("alert")).textContent).toBe("This key was not accepted.")
    expect(field.value).toBe("QL-BAD")
    expect(field.getAttribute("aria-invalid")).toBe("true")
    rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
    expect(view.queryByRole("alert")).toBeNull()
  })
})

describe("where the App shows it", () => {
  function app(start: Licence, extra: Partial<Api> = {}) {
    let licence = start
    const calls: string[] = []
    const api = {
      tasks: async () => [],
      projects: async () => [],
      task: async () => null,
      homeQuestions: async () => [],
      identity: async () => ({ name: "Sam", version: "16.0.0" }),
      config: async () => DEFAULT_CONFIG,
      subagents: async () => [],
      releases: async () => [],
      update: async () => null,
      licence: async () => licence,
      refreshLicence: async () => {
        calls.push("refresh")
      },
      activateLicence: async (key: string) => {
        calls.push(`key:${key}`)
        licence = { state: "active", tier: "solo" }
      },
      ...extra,
    } as unknown as Api
    return { view: rtl.render(<App api={api} events={false} />), calls }
  }

  test("Home gives its place to the card; the sidebar stays, and a key brings Home back", async () => {
    const { view, calls } = app({ state: "trial_expired" })
    expect((await view.findByTestId("blocked")).getAttribute("data-reason")).toBe("trial_ended")
    expect(view.getByTestId("sidebar")).toBeTruthy()
    rtl.fireEvent.click(view.getByRole("button", { name: "I have a licence key" }))
    rtl.fireEvent.change(view.getByLabelText("Licence key"), { target: { value: "QL-NEW" } })
    rtl.fireEvent.click(view.getByRole("button", { name: "Activate" }))
    await rtl.waitFor(() => expect(view.queryByTestId("blocked")).toBeNull())
    expect(calls).toEqual(["key:QL-NEW"])
  })

  test("Settings stay open without a licence, and an active one shows no card at all", async () => {
    window.history.replaceState(null, "", "/#/settings/licence")
    const { view } = app({ state: "invalid", tier: "solo" })
    expect((await view.findByTestId("licence-plan")).textContent).toBe("Licence no longer active")
    expect(view.queryByTestId("blocked")).toBeNull()
    rtl.cleanup()
    localStorage.clear()
    window.history.replaceState(null, "", "/")
    const paid = app({ state: "active", tier: "solo" })
    await paid.view.findByTestId("sidebar")
    await rtl.waitFor(() => expect(paid.view.queryByText("Individual licence")).toBeNull())
    expect(paid.view.queryByTestId("blocked")).toBeNull()
    expect(paid.view.queryByTestId("trial-line")).toBeNull()
  })

  test("asking again while nothing answers says so and keeps the card", async () => {
    const { view, calls } = app({ state: "validation_required", tier: "solo" })
    await view.findByTestId("blocked")
    rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
    expect((await view.findByRole("alert")).textContent).toContain("Still no answer.")
    expect(calls).toEqual(["refresh"])
    expect(title()).toBe("The licence could not be checked")
  })

  test("a server that refuses reading too shows the card instead of an unreachable App", async () => {
    const refusal = async (): Promise<never> => {
      throw refused({ code: "licence_unchecked", message: "x" })
    }
    const { view } = app({ state: "active" }, { tasks: refusal, projects: refusal })
    expect((await view.findByTestId("blocked")).getAttribute("data-reason")).toBe("unchecked")
    expect(view.container.textContent).not.toContain("cannot reach")
  })

  test("work refused on another page shows the card over it, and closing it keeps the page", async () => {
    window.history.replaceState(null, "", "/#/settings/about")
    const { view } = app({ state: "active", tier: "solo" })
    await view.findByTestId("settings")
    rtl.act(() => {
      licenceRefusal({ code: "licence_required", message: "x", reason: "updates_ended" } as never)
    })
    const dialog = await rtl.within(document.body).findByRole("dialog")
    expect(dialog.textContent).toContain("Your updates have ended")
    rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Close" }))
    await rtl.waitFor(() => expect(document.querySelector('[data-testid="blocked"]')).toBeNull())
    expect(view.getByTestId("settings")).toBeTruthy()
  })

  test("work refused to a computer that never had a licence says that, not that one stopped", async () => {
    window.history.replaceState(null, "", "/#/settings/about")
    const { view } = app({ state: "missing" })
    await view.findByTestId("settings")
    rtl.act(() => {
      licenceRefusal({ code: "licence_required", message: "x", reason: "inactive" } as never)
    })
    const dialog = await rtl.within(document.body).findByRole("dialog")
    await rtl.waitFor(() => expect(dialog.textContent).toContain("A licence is required"))
  })
})
