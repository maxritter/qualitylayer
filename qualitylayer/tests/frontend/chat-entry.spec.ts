import { test as outsideTest } from "@playwright/test"
import { expect, geometry, openNavigation, test } from "./fixtures.ts"

// Shared-only history (teammates' tasks) left with teams; local-first Chat starts from empty history.
test("New task Chat reaches its own Conversation with empty history", async ({ page }) => {
  await page.goto("/app-demo/?chat-entry=empty&tier=solo#/home")
  await openNavigation(page)
  await page.getByTestId("sidebar").getByTestId("new-task-button").click()
  await page.getByRole("menuitem", { name: /^Chat/ }).click()
  const dialog = page.getByTestId("new-task")
  // The + menu's Chat opens New chat: Chat is not a kind to pick.
  await expect(dialog.getByRole("radio", { name: "Chat", exact: true })).toHaveCount(0)
  await dialog.getByTestId("new-task-field").fill("Investigate the missing archived exports")
  await dialog.getByRole("combobox", { name: "Project / folder" }).click()
  await page
    .getByRole("option", { name: /platform/ })
    .first()
    .click()
  await expect(page.getByRole("listbox")).toBeHidden()
  await dialog.getByRole("button", { name: "Start chat", exact: true }).click()
  await expect(page.getByTestId("chat-page")).toBeVisible()
  await expect(page).toHaveURL(/#\/task\/platform~demo-/)
  const composer = page.getByRole("textbox", { name: "Message Claude Code", exact: true })
  await expect(composer).toBeFocused()
  await composer.fill("Check this reporting period first")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(composer).toHaveValue("")
  await expect(page.getByRole("navigation", { name: /task.s steps/i })).toHaveCount(0)
  await geometry(page)
})

outsideTest(
  "outside Chat keeps native history, progress and each answer destination at both widths",
  async ({ page }) => {
    const component = `/@fs${new URL("../../src/ui/run/OutsideLead.tsx", import.meta.url).pathname}`
    for (const agent of ["claude-code", "codex"])
      for (const width of [1360, 760]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto("/app-demo/")
        let answered = false
        // Codex asks at the wide pass only, so the narrow pass shows its progress.
        const codexAsks = agent === "codex" && width === 1360
        await page.route("**/api/agent-sessions/outside/**", (route) =>
          route.fulfill({
            json: {
              run: {
                id: "outside",
                generation: 1,
                agent,
                purpose: { kind: "task", task: "repo~chat" },
                task: "repo~chat",
                cwd: "/tmp/repo",
                nativeSession: "native-thread",
                status: "running",
                startedAt: new Date().toISOString(),
                title: "Outside",
                resumeLine: "",
              },
              snapshot: {
                agent,
                source: "transcript",
                cursor: "one",
                reset: true,
                truncated: false,
                events: [
                  { id: "one", kind: "assistant", text: "The native outside session's history" },
                ],
                checklist: {
                  scope: "native",
                  revision: "1",
                  coverage: "snapshot",
                  items: [
                    { id: "one", text: "Inspect archived account exports", status: "in_progress" },
                  ],
                },
                // Claude Code's question is answered here; Codex's waits in Codex.
                question: (agent === "claude-code" ? !answered : codexAsks)
                  ? {
                      id: "scope",
                      agent,
                      answerable: agent === "claude-code",
                      questions: [
                        {
                          id: "q",
                          header: "Scope",
                          question: "Which accounts?",
                          multiSelect: false,
                          options: [{ label: "All" }],
                        },
                      ],
                    }
                  : null,
              },
            },
          }),
        )
        await page.route("**/api/tasks/repo~chat/picker", (route) => {
          answered = true
          return route.fulfill({ json: { ok: true, status: "submitted" } })
        })
        await page.evaluate(
          async ({ module, agent }) => {
            const entry = await (await fetch("/qualitylayer-cockpit-demo.tsx")).text()
            const dependency = (name: string) => {
              const found = [...entry.matchAll(/from "([^"]+)"/g)].find((match) =>
                match[1]?.includes(`/${name}.js`),
              )?.[1]
              if (!found) throw new Error(`Missing dependency ${name}`)
              return found
            }
            const React = (await import(dependency("react"))).default
            const { createRoot } = (await import(dependency("react-dom_client"))).default
            const { OutsideLead } = await import(module)
            const mount = document.createElement("div")
            mount.style.cssText =
              "position:fixed;inset:0;z-index:100;background:var(--ql-bg);overflow:auto"
            document.body.append(mount)
            createRoot(mount).render(
              React.createElement(OutsideLead, {
                task: {
                  id: "repo~chat",
                  title: "Inspect exports",
                  type: "chat",
                  stage: "chat",
                  helpers: [],
                  outside: {
                    agent,
                    sessionId: "native-thread",
                    session: "key",
                    folder: "/workspace/customer-billing-platform/services/reports/usage-export",
                    phase: "planning",
                    events: [],
                    since: Date.now(),
                  },
                },
                continueHere: React.createElement("p", null, "Start here"),
              }),
            )
          },
          { module: component, agent },
        )
        await expect(page.getByText("The native outside session's history")).toBeVisible()
        if (agent === "claude-code") {
          await page.getByRole("radio", { name: /All/ }).click()
          await page.getByRole("button", { name: "Submit", exact: true }).click()
          await expect.poll(() => answered).toBe(true)
        } else if (codexAsks) {
          await expect(page.getByText("Answer in Codex", { exact: true })).toBeVisible()
          // The Tasks bar stays above a pending question.
          await expect(page.getByRole("button", { name: /Tasks/ })).toBeVisible()
          await page.unroute("**/api/agent-sessions/outside/**")
          await page.unroute("**/api/tasks/repo~chat/picker")
          continue
        } else await expect(page.getByText("Answer in Codex", { exact: true })).toHaveCount(0)
        await expect(page.getByRole("button", { name: /Tasks/ })).toBeVisible()
        await page.getByRole("button", { name: "Continue it here", exact: true }).click()
        await expect(page.getByTestId("outside-wait")).toBeVisible()
        await geometry(page)
        await page.screenshot({
          path: `${import.meta.dirname}/../../../docs/plans/2026-10-23-users-max-repos-pilot-shell-https-github/evidence/slice-7-outside-${agent}-${width}.png`,
          fullPage: true,
        })
        await page.unroute("**/api/agent-sessions/outside/**")
        await page.unroute("**/api/tasks/repo~chat/picker")
      }
  },
)
