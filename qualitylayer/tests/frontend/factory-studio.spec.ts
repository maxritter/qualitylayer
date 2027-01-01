// End-to-end Playwright suite for Factory Studio (`src/ui/factory/**`) and `api-factories.ts`.
// Mounts the real `FactoryPage` directly via Vite `/@fs/` with an isolated typed API fixture
// (zero backend mutations; zero dependency on WS4 wiring `#/factories`).
import { resolve } from "node:path"
import { accessible, expect, test } from "./fixtures.ts"

const STUDIO_PATH = resolve(import.meta.dirname, "../../src/ui/factory/FactoryPage.tsx")
const PARAMS_PATH = resolve(import.meta.dirname, "../../src/ui/factory/FactoryParamsControls.tsx")

async function loadStudioModules(page: import("@playwright/test").Page) {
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
    paramsUrl: `/@fs/${PARAMS_PATH}`,
  }
}

test.describe("Factory Studio", () => {
  test("renders Blueprint, independent readiness, Split mode, 409 conflict, Runs, and Automations", async ({
    page,
  }) => {
    const mods = await loadStudioModules(page)

    await page.evaluate(async ({ react, dom, studioUrl }) => {
      const React = (await import(/* @vite-ignore */ react)).default
      const domModule = await import(/* @vite-ignore */ dom)
      const createRoot = domModule.createRoot ?? domModule.default.createRoot
      const { FactoryPage } = await import(/* @vite-ignore */ studioUrl)

      const now = Date.now()
      const yamlOriginal = [
        'schemaVersion: "0.2.0"',
        'name: "feature-delivery"',
        "blueprint:",
        "  foreman: lead",
        "  start:",
        "    - stage: plan",
        "  stages:",
        "    plan:",
        "      worker: lead",
        "      to:",
        "        - stage: build",
        "    build:",
        "      worker: lead",
        "      to:",
        "        - stage: verify",
        "    verify:",
        "      worker: lead",
        "      gates:",
        "        final:",
        '          prompt: "Approve final changes"',
        '          outputs: "decision"',
        "x-qualitylayer:",
        "  profile: 1",
      ].join("\n")

      const spec = {
        id: "local/feature-delivery",
        schemaVersion: "0.2.0",
        profile: 1,
        name: "feature-delivery",
        description: "End-to-end team delivery workflow.",
        builtIn: false,
        extendsRef: "ql/standard",
        extendsRequires: "^1",
        relDir: ".qualitylayer/factories/feature-delivery",
        kind: "task",
        taskTypes: ["feature", "bugfix"],
        repositories: [],
        parameters: {
          gateMode: {
            id: "gateMode",
            type: "enum",
            label: "Approval cadence",
            scope: "task",
            locked: false,
            advanced: false,
            default: "two-gates",
            choices: [
              { value: "two-gates", label: "Plan + Verify" },
              { value: "verify-only", label: "Verify only" },
            ],
          },
        },
        suites: {
          prePr: {
            id: "prePr",
            steps: [
              {
                id: "qlty",
                kind: "builtin",
                use: "qlty",
                required: true,
                timeoutSeconds: 60,
                onUnavailable: "recover",
                onFail: "loop-to-implement",
              },
            ],
          },
        },
        reviews: {},
        blueprint: {
          foreman: "lead",
          start: [{ stage: "plan" }],
          stageOrder: ["plan", "build", "verify"],
          stages: {
            plan: {
              id: "plan",
              displayName: "Plan",
              worker: "lead",
              gates: {
                planGate: {
                  id: "planGate",
                  prompt: "Approve Plan",
                  outputs: "decision",
                  kind: "approve",
                  final: false,
                },
              },
              gateOrder: ["planGate"],
              to: [
                { stage: "build", fact: "gate.approved", gate: "planGate" },
                { stage: "plan", fact: "gate.changes-requested", gate: "planGate" },
              ],
              surface: "plan",
              stepProjection: "plan",
              runner: "ql/local-cli",
              questions: "ask",
              session: { start: "fresh", writes: "workspace" },
              loop: { maxRounds: 2, onBlocked: "handback" },
              memory: "auto",
              span: { file: "factory.yaml", startLine: 8, endLine: 11 },
            },
            build: {
              id: "build",
              displayName: "Implement",
              worker: "lead",
              gates: {},
              gateOrder: [],
              to: [{ stage: "verify", fact: "suite.passed" }],
              surface: "build",
              stepProjection: "implement",
              runner: "ql/local-cli",
              questions: "off",
              session: { start: "continue", writes: "workspace" },
              loop: { maxRounds: 2, onBlocked: "handback" },
              memory: "auto",
              suite: "prePr",
              span: { file: "factory.yaml", startLine: 12, endLine: 15 },
            },
            verify: {
              id: "verify",
              displayName: "Verify",
              worker: "lead",
              gates: {
                final: {
                  id: "final",
                  prompt: "Approve final changes",
                  outputs: "decision",
                  kind: "approve",
                  final: true,
                },
              },
              gateOrder: ["final"],
              to: [{ stage: "build", fact: "reviews.blocking" }],
              surface: "verify",
              stepProjection: "verify",
              runner: "ql/local-cli",
              questions: "off",
              session: { start: "continue", writes: "none" },
              loop: { maxRounds: 2, onBlocked: "handback" },
              memory: "read-only",
              span: { file: "factory.yaml", startLine: 16, endLine: 21 },
            },
          },
        },
        workers: {},
        automations: {
          "pr-watcher": {
            id: "pr-watcher",
            enabledInDefinition: true,
            target: { kind: "stage", stage: "verify" },
            triggers: [
              { provider: "github", event: "pull_request", schedule: { cron: "13 * * * *" } },
            ],
            missed: "coalesce",
            overlap: "skip",
            taskMode: "link-existing",
            grants: [],
            automationFile: "automations/pr-watcher/automation.md",
          },
          weekly: {
            id: "weekly",
            enabledInDefinition: true,
            target: { kind: "stage", stage: "verify" },
            triggers: [
              { provider: "schedule", event: "cron_fired", schedule: { cron: "0 15 * * 5" } },
            ],
            missed: "coalesce",
            overlap: "skip",
            automationFile: "automations/weekly/automation.md",
          },
        },
        components: {},
        preservedFiles: [],
        diagnostics: [],
        valid: true,
      }

      const makeRun = (id: string, status: string, fixRounds: number, offsetMs: number) => ({
        reducerVersion: 1,
        pinFormat: 2,
        runId: id,
        projectId: "proj-1",
        checkoutId: "chk-1",
        taskSlug: id,
        factoryId: "local/feature-delivery",
        factoryName: "feature-delivery",
        definitionDigest: "abc123456",
        gitHeadAtStart: "deadbeef1234",
        dirtyFactoryFiles: [],
        trigger: { kind: "manual", by: "app" },
        parameters: {},
        bindings: {},
        pinnedSpec: spec,
        scopeStack: [],
        revision: 1,
        executingStageId: status === "completed" ? null : "build",
        executingAttemptId: null,
        returnBudgetsUsed: fixRounds > 0 ? { verify: fixRounds } : {},
        budgetEpoch: 1,
        status,
        attempts: [
          {
            attemptId: `${id}-a1`,
            scopeFrameId: "root",
            stageId: "build",
            stageLabel: "Implement",
            surface: "build",
            visit: 1,
            status: status === "completed" ? "passed" : "running",
            workerId: "lead",
            resolvedAgent: "claude-code",
            resolvedModel: "sonnet",
            sessionId: null,
            sessionMode: "cold-start",
            startedAt: now - offsetMs - 600_000,
            endedAt: status === "completed" ? now - offsetMs : null,
            durationMs: 600_000,
            candidate: null,
            gates: [],
            telemetry: {
              inputTokens: 0,
              outputTokens: 0,
              estimatedUsd: null,
              checkOutcomes: {},
              memoryLessonHits: [],
              unambiguousFindings: 0,
              ambiguousFindings: 0,
            },
            evidenceRefs: [],
          },
        ],
        createdAt: now - offsetMs - 600_000,
        updatedAt: now - offsetMs,
      })

      let gitIgnored = true
      let autoEnabled = false
      const diskYaml = yamlOriginal

      const win = window as unknown as { __qlStudioCalls?: string[] }
      win.__qlStudioCalls = []

      const api = {
        list: async () => ({
          checkoutId: "chk-1",
          defaultFactory: "local/feature-delivery",
          factories: [
            {
              id: "local/feature-delivery",
              name: "feature-delivery",
              builtIn: false,
              extendsRef: "ql/standard",
              kind: "task",
              relDir: ".qualitylayer/factories/feature-delivery",
              valid: true,
              errorCount: 0,
              warningCount: 0,
              stageCount: 3,
              stages: [],
              triggerSummary: "cron 13 * * * *",
              gitShareState: gitIgnored ? "ignored" : "committed",
            },
          ],
        }),
        get: async () => ({
          spec,
          treeDigest: "tree-1",
          readiness: {
            ref: { projectId: "proj-1", checkoutId: "chk-1", factoryId: "local/feature-delivery" },
            validDefinition: true,
            readyOnThisMachine: true,
            unsupportedCapabilities: [],
            bindings: [
              {
                workerId: "lead",
                workerRole: "foreman",
                role: "ql/builder",
                resolvedAgent: "claude-code",
                resolvedModel: "sonnet",
                resolvedEffort: "medium",
                modelFamily: "anthropic",
                permissionCeiling: "own",
                requiresPerRunBypassConfirm: false,
                status: "ready",
                source: "settings",
              },
            ],
            requiredTools: [],
            gitVisibility: {
              overall: gitIgnored ? "ignored" : "committed",
              files: gitIgnored
                ? [
                    {
                      relPath: ".qualitylayer/factories/feature-delivery/factory.yaml",
                      state: "ignored",
                      ignoreSource: ".gitignore",
                      ignoreLine: 42,
                      ignorePattern: "/.qualitylayer/",
                    },
                  ]
                : [],
              runtimeFilesStillIgnored: true,
              suggestedGitignorePatch: "!/.qualitylayer/factories/",
            },
          },
        }),
        validateDraft: async () => ({ valid: true, diagnostics: [] }),
        readiness: async () => (await api.get()).readiness,
        readFile: async () => ({
          content: diskYaml,
          digest: "dig-1",
          files: ["factory.yaml", "automations/pr-watcher/automation.md"],
        }),
        commitDraft: async () => {
          win.__qlStudioCalls?.push("commitDraft")
          return {
            conflict: true,
            conflicts: [
              {
                relPath: "factory.yaml",
                diskDigest: "dig-2",
                diskContent: `${diskYaml}\n# modified elsewhere`,
              },
            ],
          }
        },
        applyGitignorePatch: async () => {
          gitIgnored = false
          win.__qlStudioCalls?.push("applyGitignorePatch")
          return {
            applied: true,
            gitVisibility: { overall: "uncommitted", files: [], runtimeFilesStillIgnored: true },
          }
        },
        saveStandardOverlay: async () => ({ saved: true, revision: "rev-2", spec }),
        resetStandardOverlay: async () => ({ revision: "rev-1", spec }),
        copyOrEjectToProject: async () => ({
          factoryId: "local/feature-delivery-copy",
          files: ["factory.yaml"],
          gitVisibility: { overall: "uncommitted", files: [], runtimeFilesStillIgnored: true },
        }),
        components: {
          list: async () => ({ components: [], catalogDigest: "cat-1" }),
          get: async () => {
            throw new Error("not used")
          },
          validateDraft: async () => ({ valid: true, diagnostics: [] }),
          componentView: async () => ({ html: "", client: "", viewDigest: "v1" }),
          preview: async () => {
            throw new Error("not used")
          },
        },
        runs: async () => ({
          runs: [
            makeRun("task-1", "completed", 0, 1000),
            makeRun("task-2", "completed", 1, 2000),
            makeRun("task-3", "running", 0, 3000),
          ],
        }),
        sharedPages: async () => [],
        automations: async () => ({
          items: [
            {
              ref: {
                projectId: "proj-1",
                checkoutId: "chk-1",
                factoryId: "local/feature-delivery",
              },
              automationId: "pr-watcher",
              enabledLocally: autoEnabled,
              consentedDefinitionDigest: autoEnabled ? "tree-1" : null,
              consentStale: false,
              hostRunning: true,
              nextRunAt: now + 3_600_000,
              timezone: "Europe/Berlin",
              lastTickAt: now - 300_000,
              lastOutcome: "coalesced-sleep",
              noOpCountSinceLastDispatch: 2,
              missedTicksCoalesced: 3,
              expiredSlotsSkipped: 0,
            },
            {
              ref: {
                projectId: "proj-1",
                checkoutId: "chk-1",
                factoryId: "local/feature-delivery",
              },
              automationId: "weekly",
              enabledLocally: true,
              consentedDefinitionDigest: "tree-1",
              consentStale: false,
              hostRunning: true,
              nextRunAt: now + 3_600_000,
              timezone: "Europe/Berlin",
              waitsFor: { task: "weekly-due", pullRequest: 9, due: true },
              lastTickAt: now - 300_000,
              lastOutcome: "dispatched",
              noOpCountSinceLastDispatch: 0,
              missedTicksCoalesced: 0,
              expiredSlotsSkipped: 0,
            },
          ],
        }),
        setAutomationEnabled: async (_ref: unknown, _id: string, enabled: boolean) => {
          autoEnabled = enabled
          win.__qlStudioCalls?.push(`auto:${enabled}`)
          return {
            ref: { projectId: "proj-1", checkoutId: "chk-1", factoryId: "local/feature-delivery" },
            automationId: "pr-watcher",
            enabledLocally: enabled,
            consentedDefinitionDigest: enabled ? "tree-1" : null,
            consentStale: false,
            hostRunning: true,
            nextRunAt: now + 3_600_000,
            timezone: "Europe/Berlin",
            lastTickAt: now - 300_000,
            lastOutcome: "idle",
            noOpCountSinceLastDispatch: 0,
            missedTicksCoalesced: 0,
            expiredSlotsSkipped: 0,
          }
        },
        testTrigger: async () => ({
          matched: true,
          targetStage: "verify",
          path: ["verify"],
          wouldDispatch: true,
          summary: "Sample PR event matched verify stage.",
        }),
        migrationStatus: async () => ({
          generation: 17,
          status: "already-migrated",
          migratedAt: now,
          customOverridesCount: 0,
          diffs: [],
          bannerDismissed: true,
        }),
        dismissMigrationBanner: async () => ({ dismissed: true }),
        retryMigration: async () => ({
          generation: 17,
          status: "already-migrated",
          migratedAt: now,
          customOverridesCount: 0,
          diffs: [],
          bannerDismissed: true,
        }),
      }

      const host = document.createElement("div")
      host.style.cssText = "display:flex;height:100vh;width:100vw;"
      document.body.replaceChildren(host)
      createRoot(host).render(React.createElement(FactoryPage, { projectId: "proj-1", api }))
    }, mods)

    // What Git ignores is said once, at the panel's end, until the line is taken out.
    const panel = page.getByTestId("factory-panel")
    await expect(panel).toContainText("Git ignores this factory. Only you have it.")
    await expect(page.getByTestId("factory-readiness-bar")).toHaveCount(0)
    await panel.getByRole("button", { name: "Stop ignoring it" }).click()
    await expect(panel).not.toContainText("Git ignores this factory")

    // How the factory runs is an edit of factory.yaml too: the row shows the choice before its Save.
    const runs = panel.locator(".fac-pan-row", { hasText: "Runs" }).locator(".fac-pan-pick")
    await runs.click()
    await page.getByRole("menuitem", { name: /^Background/ }).click()
    await expect(runs).toContainText("Background")
    await expect(panel).toContainText("1 change not saved")
    await runs.click()
    await page.getByRole("menuitem", { name: /^Supervised/ }).click()
    await expect(panel).not.toContainText("not saved")

    // Blueprint Visual shows stage cards with human gate labels, and a click opens the stage's settings.
    await expect(page.getByTestId("factory-blueprint-graph")).toBeVisible()
    await expect(page.getByTestId("factory-blueprint-graph")).toContainText("Final approval")
    await expect(panel).toBeVisible()
    await page.locator('[data-bp-node="build"]').click()
    await expect(panel.getByRole("heading", { name: "Implement" })).toBeVisible()
    await expect(panel).toContainText("Code health")

    // Another memory rule is an unsaved edit of factory.yaml, marked and with its Save.
    await panel.locator(".fac-pan-row", { hasText: "Memory" }).locator(".fac-pan-pick").click()
    await page.getByRole("menuitem", { name: /^Read-only/ }).click()
    await expect(panel).toContainText("1 change not saved")

    // Split replaces the panel, keeps dirty YAML drafts across tab toggles, and shows 409 conflict diff.
    await page.getByRole("button", { name: "Split", exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(page.getByTestId("factory-yaml-pane")).toBeVisible()
    const yamlEditor = page.getByLabel("factory.yaml editor")
    await yamlEditor.fill(`${await yamlEditor.inputValue()}\n# unsaved draft line`)
    await page.getByRole("tab", { name: "Runs", exact: true }).click()
    await page.getByRole("tab", { name: "Blueprint", exact: true }).click()
    await expect(page.getByLabel("factory.yaml editor")).toHaveValue(/# unsaved draft line/)
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect(page.getByTestId("factory-yaml-conflict")).toContainText("changed on disk")

    // Runs tab shows accurate completed median (10m matching attempt duration).
    await page.getByRole("tab", { name: "Runs", exact: true }).click()
    await expect(page.getByTestId("factory-telemetry-strip")).toContainText("3 runs")
    await expect(page.getByTestId("factory-telemetry-strip")).toContainText("10m to finish")

    // Automations tab shows human cron, untrusted-input shield, local switch, and dry-run Test trigger.
    await page.getByRole("tab", { name: "Automations", exact: true }).click()
    const autoTab = page.getByTestId("factory-automations-tab")
    await expect(autoTab).toContainText("Hourly at :13, UTC")
    await expect(autoTab).toContainText("Text from others")
    // One that waits stands first, and says what for before anything else.
    const first = autoTab.locator("[data-automation-id]").first()
    await expect(first).toHaveAttribute("data-automation-id", "weekly")
    await expect(first.locator(".fac-card-row").first()).toContainText(
      "Waits for pull request #9It was due and starts once its last pull request, #9, is closed.",
    )
    await expect(first.getByRole("link", { name: "Open task" })).toHaveAttribute(
      "href",
      "#/task/proj-1~weekly-due",
    )
    const watcher = autoTab.locator('[data-automation-id="pr-watcher"]')
    await watcher.getByRole("button", { name: "Try without changes" }).click()
    await expect(page.getByTestId("dry-run-pr-watcher")).toContainText(
      "It would start now. Nothing was changed.",
    )

    // Definition code pane is keyboard-focusable (WCAG / axe scrollable-region-focusable).
    await page.getByRole("tab", { name: "Definition", exact: true }).click()
    await expect(page.locator(".fac-def-code")).toHaveAttribute("tabindex", "0")

    // No document horizontal overflow.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

  test("a factory changes by asking: a marked draft, its lines, then Discard or Use it", async ({
    page,
  }) => {
    await page.goto("/app-demo/#/factories/platform/acme-delivery")
    const ask = page.getByTestId("factory-ask")
    const draft = page.getByTestId("factory-draft")
    await expect(page.locator('[data-bp-node="verify"]')).toContainText("3 checks")
    const request = "Run our clients' contract tests before the reviews and drop Simplify."
    // Words already typed stay while the field is closed.
    await ask.getByRole("textbox").fill(request)
    await ask.getByRole("button", { name: "Cancel", exact: true }).click()
    await expect(ask.getByRole("textbox")).toHaveValue(request)
    const start = async () => {
      await ask.getByRole("textbox").fill(request)
      await ask.getByRole("button", { name: "Start", exact: true }).click()
      await expect(draft).toContainText("1 new")
    }
    await start()
    await expect(page.locator('[data-bp-node="contract"]')).toContainText("New")
    await expect(
      page.locator('[data-mark="removed"]').filter({ hasText: "Simplify" }),
    ).toBeVisible()
    await expect(page.getByText(request, { exact: true })).toBeVisible()
    // What it may do from now on stands there before the person presses Use it.
    await expect(draft.getByRole("list", { name: "What this draft newly allows" })).toContainText(
      "Skip Simplify",
    )

    await draft.getByRole("button", { name: "Show changes" }).click()
    await expect(page.getByTestId("factory-diff")).toContainText("factory.yaml")
    // A diff wider than its box is a stop for the keyboard, which scrolls it.
    const lines = page.getByRole("region", { name: /^Changes in .*factory\.yaml$/ })
    await lines.evaluate((el) => {
      el.style.width = "160px"
    })
    await expect(lines).toHaveAttribute("tabindex", "0")
    await accessible(page)
    await lines.focus()
    await page.keyboard.press("ArrowRight")
    await expect.poll(() => lines.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
    await lines.evaluate((el) => {
      el.style.width = "2000px"
    })
    // No stop any more, and the focus it holds is not lost.
    await expect(lines).toHaveAttribute("tabindex", "-1")
    await expect(lines).toBeFocused()
    await draft.getByRole("button", { name: "Show the drawing" }).click()

    await draft.getByRole("button", { name: "Discard…" }).click()
    await page.getByTestId("factory-discard").getByRole("button", { name: "Discard" }).click()
    await expect(draft).toBeHidden()
    await expect(page.locator('[data-bp-node="simplify"]')).toBeVisible()

    await start()
    // Beside the settings it stands at the panel's end, with every value at rest.
    await page
      .getByTestId("factory-side")
      .getByRole("button", { name: "Settings", exact: true })
      .click()
    await expect(page.getByTestId("factory-panel").getByTestId("factory-draft")).toBeVisible()
    await expect(
      page.getByTestId("factory-panel").getByRole("button", { name: /^Reset/ }),
    ).toHaveCount(0)
    await draft.getByRole("button", { name: "Use it", exact: true }).click()
    await expect(draft).toBeHidden()
    await expect(page.locator('[data-bp-node="contract"]')).toBeVisible()
    await expect(page.locator('[data-bp-node="simplify"]')).toHaveCount(0)

    // A stage's instructions are edited where they are read.
    await page.getByRole("tab", { name: "Definition", exact: true }).click()
    const definition = page.getByTestId("factory-definition-tab")
    await definition
      .getByRole("button", { name: /^stages\/.*\.md$/ })
      .first()
      .click()
    const text = definition.getByRole("textbox", { name: /^stages\// })
    await text.fill("Write down who decided what.\n")
    await definition.getByRole("button", { name: "Save", exact: true }).click()
    await expect(definition.getByRole("button", { name: "Save", exact: true })).toHaveCount(0)
    await expect(text).toHaveValue("Write down who decided what.\n")

    // A built-in factory's schedule takes its repository where its switch stands.
    await page.goto("/app-demo/#/factories/ql%2Fcontinuous-pr-maintainer?tab=automations")
    const own = page.getByRole("switch", { name: "Turn Maintain on here" })
    await expect(own).toBeDisabled()
    await page.getByRole("combobox", { name: "Repository" }).click()
    await page.getByRole("option").last().click()
    await expect(own).toBeEnabled()
  })

  test("a page section can be added, corrected, moved and saved", async ({ page }) => {
    await page.goto("/app-demo/?demo#/factories/acme-delivery?project=platform")
    await page.locator('[data-bp-node="plan"]').click()
    const list = page.locator(".fac-pan-fold", { hasText: "Page" })
    await list.getByRole("button", { name: /^Page/ }).click()
    await expect(list).toContainText("API changes")
    await list.getByRole("button", { name: "Edit page" }).click()
    const editor = page.getByTestId("factory-page-editor")
    await editor.getByRole("button", { name: "Add section" }).click()
    const title = editor.locator(".fac-section-title").last()
    await expect(title).toBeFocused()
    await page.keyboard.type("Summary")
    await expect(editor.getByRole("button", { name: "Save" })).toBeDisabled()
    await expect(editor.getByRole("alert")).toContainText("already used")
    await title.fill("When it ships")
    await editor.getByLabel("Hint for When it ships").fill("Give the date.")
    await editor.getByRole("button", { name: "Options for When it ships" }).click()
    await editor.getByLabel("Only if for When it ships").fill("the date is known")
    await editor.getByRole("button", { name: "Move When it ships up" }).click()
    await editor.getByRole("button", { name: "Edit Markdown" }).click()
    await expect(editor.getByRole("textbox")).toHaveValue(
      /## When it ships \(only if the date is known\)\n\nGive the date\.\n+## Rollout/,
    )
    await editor.getByRole("button", { name: "Save" }).click()
    await expect(editor.getByText("Unsaved")).toHaveCount(0)
  })

  test("Standard takes a page from the repository or from the person, and gives it back", async ({
    page,
  }) => {
    await page.goto("/app-demo/?demo#/factories/ql%2Fstandard?project=platform")
    await page.locator('[data-bp-node="plan"]').click()
    const panel = page.getByTestId("factory-panel")
    const row = panel.locator(".fac-pan-fold", { hasText: "Page" })
    const free = panel.getByRole("button", { name: "Page of Plan: the agent chooses" })
    const write = async (file: string, used: string) => {
      const editor = page.getByTestId("factory-page-editor")
      await expect(editor.locator(".fac-yaml-bar code")).toHaveText(file)
      await editor
        .getByRole("radiogroup", { name: "How the parts connect" })
        .getByRole("radio", { name: "Always" })
        .click()
      await editor.getByRole("button", { name: "Save" }).click()
      await expect(editor.getByText("Unsaved")).toHaveCount(0)
      await editor.getByRole("button", { name: "Back to Blueprint" }).click()
      await expect(row).toContainText(used)
      await row.getByRole("button", { name: /^Page/ }).click()
    }
    await accessible(page)
    await free.click()
    await page.getByRole("menuitem", { name: /^My page/ }).click()
    await write("~/.qualitylayer/pages/plan.md", "My page")
    await row.getByRole("button", { name: "Another page" }).click()
    await page.getByRole("menuitem", { name: /^A page for/ }).click()
    await write(".qualitylayer/pages/plan.md", "A page for")
    // The repository's comes first; without it the person's applies again.
    await row.getByRole("button", { name: "Remove page" }).click()
    await expect(row).toContainText("My page")
    await row.getByRole("button", { name: "Remove page" }).click()
    await expect(free).toBeVisible()
  })
})
