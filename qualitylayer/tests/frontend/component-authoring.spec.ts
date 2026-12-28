// End-to-end Playwright suite for component consent flow, example-data Light/Dark preview,
// FactoryAuthorDrawer validation receipts, and HTTP 409 client contract.
import { resolve } from "node:path"
import { expect, test } from "./fixtures.ts"

const STUDIO_PATH = resolve(import.meta.dirname, "../../src/ui/factory/FactoryPage.tsx")
const API_FACTORIES_PATH = resolve(import.meta.dirname, "../../src/ui/api-factories.ts")

async function loadModules(page: import("@playwright/test").Page) {
  await page.goto("/app-demo/")
  await expect(page.getByTestId("home")).toBeVisible()
  const entry = await (await page.request.get("/qualitylayer-cockpit-demo.tsx")).text()
  const react = entry.match(/from\s*["']([^"']*\/react\.js[^"']*)["']/)?.[1]
  const dom = entry.match(/from\s*["']([^"']*react-dom_client[^"']*)["']/)?.[1]
  if (!react || !dom) throw new Error("Source React modules unavailable")
  return {
    react,
    dom,
    studioUrl: `/@fs/${STUDIO_PATH}`,
    apiUrl: `/@fs/${API_FACTORIES_PATH}`,
  }
}

test.describe("Component authoring & consent", () => {
  test("executes challenge-backed consent, renders Light/Dark example preview, and validates component drafts", async ({
    page,
  }) => {
    const mods = await loadModules(page)

    await page.evaluate(async ({ react, dom, studioUrl }) => {
      const React = (await import(/* @vite-ignore */ react)).default
      const domModule = await import(/* @vite-ignore */ dom)
      const createRoot = domModule.createRoot ?? domModule.default.createRoot
      const { FactoryPage } = await import(/* @vite-ignore */ studioUrl)

      const spec = {
        id: "local/acme",
        schemaVersion: "0.2.0",
        profile: 1,
        name: "acme",
        builtIn: false,
        relDir: ".qualitylayer/factories/acme",
        kind: "task",
        taskTypes: ["feature"],
        workspace: { mode: "launch-choice", locked: false, branchTemplate: "feat/{slug}" },
        repositories: [],
        parameters: {},
        suites: {
          checks: {
            id: "checks",
            steps: [
              {
                id: "my-check",
                kind: "component",
                component: "local/my-check",
                resultFormat: "ql-check-result/v1",
                onSlice: false,
                required: true,
                timeoutSeconds: 30,
                onUnavailable: "recover",
                onFail: "evidence-only",
              },
            ],
          },
        },
        reviews: {},
        blueprint: {
          foreman: "lead",
          start: [{ stage: "checks" }],
          stageOrder: ["checks"],
          stages: {
            checks: {
              id: "checks",
              displayName: "Checks",
              worker: "lead",
              gates: {
                final: {
                  id: "final",
                  prompt: "Approve",
                  outputs: "decision",
                  kind: "approve",
                  final: true,
                },
              },
              gateOrder: ["final"],
              to: [],
              surface: "checks",
              stepProjection: "verify",
              runner: "ql/local-shell",
              questions: "off",
              session: { start: "inherit", writes: "none" },
              loop: { maxRounds: 1, onBlocked: "handback" },
              memory: "off",
              suite: "checks",
              component: "local/my-check",
            },
          },
        },
        workers: {},
        automations: {},
        components: {
          "local/my-check": {
            origin: "local",
            kind: "check",
            version: "0.1.0",
            digest: "sha256-check-1",
          },
        },
        preservedFiles: [],
        diagnostics: [],
        valid: true,
      }

      let epoch = 1
      let allowed = false
      const win = window as unknown as { __consentSteps?: string[] }
      win.__consentSteps = []

      const api = {
        list: async () => ({
          checkoutId: "chk-1",
          defaultFactory: "local/acme",
          factories: [
            {
              id: "local/acme",
              name: "acme",
              builtIn: false,
              kind: "task",
              relDir: ".qualitylayer/factories/acme",
              valid: true,
              errorCount: 0,
              warningCount: 0,
              stageCount: 1,
              stages: [],
              triggerSummary: "manual",
              gitShareState: "uncommitted",
            },
          ],
        }),
        get: async () => ({
          spec,
          treeDigest: "tree-1",
          readiness: {
            ref: { projectId: "proj-1", checkoutId: "chk-1", factoryId: "local/acme" },
            validDefinition: true,
            readyOnThisMachine: allowed,
            unsupportedCapabilities: [],
            bindings: [],
            requiredTools: [],
            unconsentedItems: allowed
              ? []
              : [
                  {
                    kind: "component",
                    id: "local/my-check",
                    digest: "sha256-check-1",
                    summary: "Run local check script",
                    sourceFile: ".qualitylayer/components/my-check/component.yaml",
                  },
                ],
            gitVisibility: { overall: "uncommitted", files: [], runtimeFilesStillIgnored: true },
          },
        }),
        validateDraft: async () => ({ valid: true, diagnostics: [] }),
        readiness: async () => (await api.get()).readiness,
        readFile: async () => ({
          content: "schemaVersion: '0.2.0'\n",
          digest: "d1",
          files: ["factory.yaml"],
        }),
        commitDraft: async () => ({
          saved: true,
          treeDigest: "tree-2",
          spec,
          gitVisibility: { overall: "uncommitted", files: [], runtimeFilesStillIgnored: true },
        }),
        applyGitignorePatch: async () => ({
          applied: true,
          gitVisibility: { overall: "uncommitted", files: [], runtimeFilesStillIgnored: true },
        }),
        saveStandardOverlay: async () => ({ saved: true, revision: "r1", spec }),
        resetStandardOverlay: async () => ({ revision: "r1", spec }),
        copyOrEjectToProject: async () => ({
          factoryId: "local/acme-copy",
          files: ["factory.yaml"],
          gitVisibility: { overall: "uncommitted", files: [], runtimeFilesStillIgnored: true },
        }),
        components: {
          list: async () => ({
            catalogDigest: "cat-1",
            components: [
              {
                ref: "local/my-check",
                origin: "local",
                kind: "check",
                name: "my-check",
                version: "0.1.0",
                title: "My custom check",
                description: "Verifies JSON fixtures.",
                license: "Apache-2.0",
                relDir: ".qualitylayer/components/my-check",
                digest: "sha256-check-1",
                capabilities: ["commands"],
                trust: allowed ? "allowed" : "needs-consent",
                render: { tier: 1, primitives: ["text"], intents: [] },
                params: {},
                usedBy: ["local/acme"],
                gitShareState: "uncommitted",
                valid: true,
                diagnostics: [],
              },
            ],
          }),
          get: async () => ({
            descriptor: {
              ref: "local/my-check",
              origin: "local",
              kind: "check",
              name: "my-check",
              version: "0.1.0",
              title: "My custom check",
              license: "Apache-2.0",
              relDir: ".qualitylayer/components/my-check",
              digest: "sha256-check-1",
              capabilities: ["commands"],
              trust: allowed ? "allowed" : "needs-consent",
              render: { tier: 1, primitives: ["text"], intents: [] },
              params: {},
              usedBy: [],
              gitShareState: "uncommitted",
              valid: true,
              diagnostics: [],
            },
            files: ["component.yaml", "example.json"],
            example: { summary: "2 fixtures passed" },
          }),
          validateDraft: async () => ({ valid: true, diagnostics: [] }),
          componentView: async () => ({ html: "", client: "", viewDigest: "v1" }),
          preview: async () => ({
            component: "local/my-check",
            componentDigest: "sha256-check-1",
            title: "My custom check",
            render: { tier: 1, tree: [{ as: "text", from: "/summary" }] },
            data: { summary: "2 fixtures passed" },
            fallbackMarkdown: "2 fixtures passed",
            readOnly: true,
            diagnostics: [],
          }),
          grants: async () => ({ epoch, grants: [] }),
          prepareConsent: async () => {
            win.__consentSteps?.push("prepare")
            return {
              challenge: "chal-42",
              digest: "sha256-check-1",
              summary: "Allow local/my-check commands on this computer?",
              expiresAt: Date.now() + 60_000,
            }
          },
          confirmConsent: async (_scope: unknown, input: { challenge: string }) => {
            win.__consentSteps?.push(`confirm:${input.challenge}`)
            allowed = true
            epoch += 1
            return {
              epoch,
              grant: {
                kind: "component",
                id: "local/my-check",
                digest: "sha256-check-1",
                capabilities: ["commands"],
                grantedAt: Date.now(),
                summary: "Allowed",
              },
            }
          },
          revokeGrant: async () => ({ epoch: ++epoch }),
        },
        runs: async () => ({ runs: [] }),
        automations: async () => ({ items: [] }),
        sharedPages: async () => [],
        setAutomationEnabled: async () => {
          throw new Error("not used")
        },
        testTrigger: async () => ({
          matched: false,
          targetStage: null,
          path: [],
          wouldDispatch: false,
          summary: "",
        }),
        migrationStatus: async () => ({
          generation: 17,
          status: "already-migrated",
          migratedAt: Date.now(),
          customOverridesCount: 0,
          diffs: [],
          bannerDismissed: true,
        }),
        dismissMigrationBanner: async () => ({ dismissed: true }),
        retryMigration: async () => ({
          generation: 17,
          status: "already-migrated",
          migratedAt: Date.now(),
          customOverridesCount: 0,
          diffs: [],
          bannerDismissed: true,
        }),
      }

      const host = document.createElement("div")
      host.style.cssText = "display:flex;height:100vh;width:100vw;"
      document.body.replaceChildren(host)
      createRoot(host).render(
        React.createElement(FactoryPage, {
          projectId: "proj-1",
          api,
          renderComponent: (section: { data?: { summary?: string } }) =>
            React.createElement(
              "div",
              { "data-testid": "injected-preview" },
              section.data?.summary ?? "preview",
            ),
        }),
      )
    }, mods)

    // Select stage -> trigger challenge-backed consent prepare -> confirm.
    const panel = page.getByTestId("factory-panel")
    await expect(
      panel.getByRole("button", { name: "Checks 1 to allow", exact: true }),
    ).toBeVisible()
    await page.locator('[data-bp-node="checks"]').click()
    await expect(panel.getByRole("button", { name: "Page block 1 to allow" })).toBeVisible()
    await page.getByRole("button", { name: "Allow on this computer" }).first().click()
    await expect(page.getByTestId("consent-confirm-local/my-check")).toBeVisible()
    await page.getByRole("button", { name: "Confirm on this computer" }).click()
    expect(
      await page.evaluate(
        () => (window as unknown as { __consentSteps?: string[] }).__consentSteps,
      ),
    ).toEqual(["prepare", "confirm:chal-42"])
    await expect(panel.getByRole("button", { name: "Allow on this computer" })).toHaveCount(0)
    await expect(panel).toContainText("Allowed here")

    // Open Definition tab -> click local component -> toggle Light/Dark example preview.
    await page.getByRole("tab", { name: "Definition", exact: true }).click()
    await page.getByRole("button", { name: "my-check" }).click()
    await expect(page.getByTestId("component-example-preview")).toContainText("2 fixtures passed")
    await page.getByRole("button", { name: "Dark", exact: true }).click()
    await expect(page.locator(".fac-preview-surface")).toHaveAttribute("data-theme", "dark")

    // Open Author Drawer -> Component mode -> Validate shows a receipt for this exact text.
    await page.getByRole("button", { name: "New component" }).click()
    await expect(page.getByTestId("factory-author-drawer")).toBeVisible()
    await expect(page.getByTestId("factory-author-drawer")).toContainText("Prompt for your agent")
    await page.getByRole("button", { name: "Validate", exact: true }).click()
    await expect(page.getByTestId("author-validation-receipt")).toContainText(
      "Valid · local/custom-check · this exact text",
    )
  })

  test("createFactoryBrowserApi returns structured 409 conflict without throwing", async ({
    page,
  }) => {
    const mods = await loadModules(page)

    const result = await page.evaluate(async ({ apiUrl }) => {
      const { createFactoryBrowserApi } = await import(/* @vite-ignore */ apiUrl)
      const originalFetch = window.fetch
      window.fetch = (async () =>
        new Response(
          JSON.stringify({
            ok: false,
            conflict: true,
            conflicts: [{ relPath: "factory.yaml", diskDigest: "d2", diskContent: "disk: true" }],
          }),
          { status: 409, headers: { "content-type": "application/json" } },
        )) as unknown as typeof fetch
      try {
        const client = createFactoryBrowserApi("")
        return await client.commitDraft({
          ref: { projectId: "p1", checkoutId: "c1", factoryId: "local/x" },
          baseTreeDigest: "d1",
          files: [{ relPath: "factory.yaml", expectedDigest: "d1", content: "editor: true" }],
        })
      } finally {
        window.fetch = originalFetch
      }
    }, mods)

    expect(result).toEqual({
      conflict: true,
      conflicts: [{ relPath: "factory.yaml", diskDigest: "d2", diskContent: "disk: true" }],
    })
  })
})
