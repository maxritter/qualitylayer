// Settings › Permissions (formerly Component trust): no sidebar row; a Factory's Permissions action
// opens it on that checkout with a way back to the Factory; Settings search opens it with a way
// back to the section it was typed in; old links still land; the checkout-wide grants list keeps
// digest copy and Revoke, and a checkout changed while a request is out never shows another's.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { ComponentGrant } from "../../src/factory-contracts.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { ComponentTrustTab } = await import("../../src/ui/settings/ComponentTrust.tsx")
const { requestedScope } = await import("../../src/ui/settings/component-trust-model.ts")
const { Settings } = await import("../../src/ui/Settings.tsx")
const { parseRoute, routeHash } = await import("../../src/ui/hooks-route.ts")
const { openPermissions } = await import("../../src/ui/factory/FactoryActionsMenu.tsx")
const { FactoryActionsMenu } = await import("../../src/ui/factory/FactoryActionsMenu.tsx")
const { rememberPermissionsReturn, permissionsReturn } = await import(
  "../../src/ui/settings/permissions-return.ts"
)

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const SCOPES = [
  { projectId: "acme", checkoutId: "/code/acme", label: "acme (1)", checkoutPath: "/code/acme" },
  {
    projectId: "acme",
    checkoutId: "/code/acme-release",
    label: "acme (2)",
    checkoutPath: "/code/acme-release",
  },
  { projectId: "site", checkoutId: "/code/site", label: "site", checkoutPath: "/code/site" },
]

const grant = (id: string): ComponentGrant => ({
  id,
  kind: "command-set",
  digest: `sha256:${"ab12cd34".repeat(8)}`,
  capabilities: ["commands"],
  grantedAt: Date.now() - 3_600_000,
  summary: "Run the repository's checks.",
})

const settle = () =>
  rtl.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15))
  })

describe("routes", () => {
  test("a Permissions link carries its repository and checkout, and reads back the same", () => {
    const hash = routeHash({
      view: "settings",
      tab: "permissions",
      project: "acme",
      checkout: "/code/acme-release",
    })
    expect(hash).toBe("#/settings/permissions?project=acme&checkout=%2Fcode%2Facme-release")
    expect(parseRoute(hash)).toEqual({
      view: "settings",
      tab: "permissions",
      project: "acme",
      checkout: "/code/acme-release",
    })
    // Old links stay links to Settings.
    expect(parseRoute("#/settings/trust")).toEqual({ view: "settings", tab: "trust" })
    expect(parseRoute("#/settings/interaction")).toEqual({ view: "settings", tab: "interaction" })
  })

  test("the requested checkout, else the repository's first, else the first of all", () => {
    expect(
      requestedScope(SCOPES, { projectId: "acme", checkoutId: "/code/acme-release" })?.label,
    ).toBe("acme (2)")
    expect(requestedScope(SCOPES, { projectId: "site" })?.label).toBe("site")
    expect(requestedScope(SCOPES, { projectId: "acme", checkoutId: "gone" })?.label).toBe(
      "acme (1)",
    )
    expect(requestedScope(SCOPES, { projectId: "gone" })?.label).toBe("acme (1)")
    expect(requestedScope([], { projectId: "acme" })).toBeUndefined()
  })
})

describe("the Permissions page", () => {
  test("opens on the requested checkout, says the grants are checkout-wide, copies a digest and revokes", async () => {
    const grants = mock(async (scope: { projectId: string; checkoutId: string }) => ({
      epoch: 4,
      grants: scope.checkoutId === "/code/acme-release" ? [grant("local/checks")] : [],
    }))
    const revokeGrant = mock(async () => ({ epoch: 5 }))
    const copies: string[] = []
    const view = rtl.render(
      <ComponentTrustTab
        componentApi={{ grants, revokeGrant }}
        scopes={SCOPES}
        requested={{ projectId: "acme", checkoutId: "/code/acme-release" }}
        onCopy={(text) => copies.push(text)}
      />,
    )
    await settle()
    expect(grants.mock.calls[0]?.[0]).toEqual({
      projectId: "acme",
      checkoutId: "/code/acme-release",
    })
    const checkout = view.getByTestId("trust-checkout")
    expect(checkout.textContent).toContain(
      "Every factory in this checkout shares these permissions.",
    )
    expect(checkout.textContent).toContain("/code/acme-release")
    expect(view.getByRole("combobox", { name: "Repository checkout" }).textContent).toContain(
      "acme (2)",
    )
    const row = view.getByTestId("trust-grant-local/checks")
    rtl.fireEvent.click(rtl.within(row).getByTitle(/Copy digest/))
    expect(copies).toEqual([`sha256:${"ab12cd34".repeat(8)}`])
    rtl.fireEvent.click(rtl.within(row).getByRole("button", { name: /Revoke/ }))
    await settle()
    expect(revokeGrant).toHaveBeenCalledWith(
      { projectId: "acme", checkoutId: "/code/acme-release" },
      expect.objectContaining({ id: "local/checks", expectedEpoch: 4 }),
    )
    expect(view.queryByTestId("trust-grant-local/checks")).toBeNull()
    expect(view.getByText("No custom permissions granted for this checkout")).toBeTruthy()
  })

  test("a checkout chosen while its grants or a revoke are still out shows only its own", async () => {
    const pending: Record<string, (value: { epoch: number; grants: ComponentGrant[] }) => void> = {}
    const grants = mock(
      (scope: { projectId: string; checkoutId: string }) =>
        new Promise<{ epoch: number; grants: ComponentGrant[] }>((resolve) => {
          pending[scope.checkoutId] = resolve
        }),
    )
    let finishRevoke: (value: { epoch: number }) => void = () => {}
    const revokeGrant = mock(
      () =>
        new Promise<{ epoch: number }>((resolve) => {
          finishRevoke = resolve
        }),
    )
    const view = rtl.render(
      <ComponentTrustTab
        componentApi={{ grants, revokeGrant }}
        scopes={SCOPES}
        onCopy={() => {}}
      />,
    )
    await settle()
    // The first checkout's reading is still out when the person picks the second.
    const pickCheckout = async (name: string) => {
      rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "Repository checkout" }), {
        key: "ArrowDown",
      })
      await rtl.within(document.body).findByRole("listbox")
      chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: new RegExp(name) }))
      await settle()
    }
    await pickCheckout("acme \\(2\\)")
    await rtl.act(async () => {
      pending["/code/acme"]?.({ epoch: 1, grants: [grant("local/old-checkout")] })
      pending["/code/acme-release"]?.({ epoch: 2, grants: [grant("local/release")] })
    })
    await settle()
    expect(view.queryByTestId("trust-grant-local/old-checkout")).toBeNull()
    expect(view.getByTestId("trust-grant-local/release")).toBeTruthy()

    // A revoke is out when the person moves to site: its answer does not touch site's list.
    rtl.fireEvent.click(
      rtl
        .within(view.getByTestId("trust-grant-local/release"))
        .getByRole("button", { name: /Revoke/ }),
    )
    await pickCheckout("site")
    await rtl.act(async () => {
      pending["/code/site"]?.({ epoch: 7, grants: [grant("local/release")] })
    })
    await settle()
    await rtl.act(async () => finishRevoke({ epoch: 3 }))
    await settle()
    expect(view.getByTestId("trust-grant-local/release")).toBeTruthy()
    expect(view.getByText(/epoch 7/)).toBeTruthy()
  })

  test("no repository, no grants and a failed read each say so", async () => {
    const empty = rtl.render(
      <ComponentTrustTab componentApi={undefined} scopes={[]} onCopy={() => {}} />,
    )
    expect(empty.getByText("No checkout selected")).toBeTruthy()
    expect(empty.queryByTestId("trust-checkout-group")).toBeNull()
    rtl.cleanup()
    let fail = true
    const grants = mock(async () => {
      if (fail) throw new Error("Could not read factories.local.json")
      return { epoch: 0, grants: [] }
    })
    const view = rtl.render(
      <ComponentTrustTab
        componentApi={{ grants, revokeGrant: async () => ({ epoch: 0 }) }}
        scopes={SCOPES.slice(2)}
        onCopy={() => {}}
      />,
    )
    expect((await view.findByTestId("trust-error")).textContent).toContain("factories.local.json")
    fail = false
    rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
    expect(await view.findByText("No custom permissions granted for this checkout")).toBeTruthy()
    // One checkout: its name, no selector.
    expect(view.queryByRole("combobox", { name: "Repository checkout" })).toBeNull()
  })
})

describe("Back", () => {
  const page = (tab: string, scope?: { projectId: string; checkoutId?: string }) =>
    rtl.render(
      <Settings
        config={DEFAULT_CONFIG}
        identity={{ name: "Sam", version: "16.0.0" }}
        tab={tab}
        onChange={() => {}}
        trustScopes={SCOPES}
        {...(scope ? { trustScope: scope } : {})}
        componentApi={
          {
            grants: async () => ({ epoch: 0, grants: [] }),
            revokeGrant: async () => ({ epoch: 0 }),
          } as never
        }
      />,
    )

  test("a Factory's Permissions action opens its checkout and Back returns to the Factory", async () => {
    window.location.hash = "#/factories/acme-delivery?project=acme"
    openPermissions(
      { projectId: "acme", checkoutId: "/code/acme-release" },
      { hash: window.location.hash, label: "OMA AI delivery" },
    )
    expect(window.location.hash).toBe(
      "#/settings/permissions?project=acme&checkout=%2Fcode%2Facme-release",
    )
    const view = page("permissions", { projectId: "acme", checkoutId: "/code/acme-release" })
    expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Permissions")
    const back = view.getByTestId("permissions-back")
    expect(back.textContent).toBe("Back to OMA AI delivery")
    expect(back.getAttribute("href")).toBe("#/factories/acme-delivery?project=acme")
    expect(view.getByRole("combobox", { name: "Repository checkout" }).textContent).toContain(
      "acme (2)",
    )
    await settle()
    // Leaving the page forgets the opener: an old link later goes back to General.
    rtl.cleanup()
    expect(permissionsReturn()).toEqual({ hash: "#/settings/general", label: "General" })
  })

  test("opened from Settings search it returns to that section; an old link returns to General", () => {
    rememberPermissionsReturn({ hash: "#/settings/models", label: "Models" })
    const fromSearch = page("permissions")
    expect(fromSearch.getByTestId("permissions-back").textContent).toBe("Back to Models")
    rtl.cleanup()
    for (const old of ["trust", "component-trust"]) {
      const view = page(old)
      expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Permissions")
      expect(view.getByTestId("permissions-back").getAttribute("href")).toBe("#/settings/general")
      rtl.cleanup()
    }
    // Other sections carry no such link: the sidebar lists them.
    expect(page("general").queryByTestId("permissions-back")).toBeNull()
  })

  test("the Factory actions menu offers Permissions only for a repository", async () => {
    const none = rtl.render(<FactoryActionsMenu projectId="" factoryName="Standard" />)
    expect(none.queryByRole("button", { name: "Factory actions" })).toBeNull()
    rtl.cleanup()
    window.location.hash = "#/factories/acme-delivery?project=acme"
    const view = rtl.render(
      <FactoryActionsMenu projectId="acme" checkoutId="/code/acme" factoryName="OMA AI delivery" />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Factory actions" }))
    const item = await rtl.within(document.body).findByRole("menuitem", { name: "Permissions" })
    rtl.fireEvent.click(item)
    await rtl.waitFor(() =>
      expect(window.location.hash).toBe(
        "#/settings/permissions?project=acme&checkout=%2Fcode%2Facme",
      ),
    )
    expect(permissionsReturn().label).toBe("OMA AI delivery")
  })
})
