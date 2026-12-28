// The editor of factory.yaml and the files behind it: what a switch of the factory leaves of a read
// still under way, and where the text stands once it is there.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import type { FactoryRef, FactorySpec } from "../../src/factory-contracts.ts"
import type { FactorySource } from "../../src/ui/factory/studio/use-factory-detail.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { resetDrafts, setDraft } = await import("../../src/ui/factory/factory-drafts.ts")
const { useDefinitionFile } = await import("../../src/ui/factory/studio/use-definition-file.ts")
const { useFactoryYaml, yamlDraftKey } = await import(
  "../../src/ui/factory/studio/use-factory-yaml.ts"
)
const { BlueprintYaml } = await import("../../src/ui/factory/blueprint/BlueprintYaml.tsx")
const { FactoryAutomationCard } = await import("../../src/ui/factory/FactoryAutomationCard.tsx")

beforeEach(() => resetDrafts())
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const refOf = (factoryId: string): FactoryRef => ({ projectId: "p", checkoutId: "c", factoryId })

const sourceOf = (activeRef: FactoryRef, api: FactorySource["api"]): FactorySource => ({
  api,
  activeRef,
  ready: true,
  setError: () => {},
})
/** The files never arrive. */
const unanswered = {
  readFile: () => new Promise<never>(() => {}),
} as unknown as FactorySource["api"]

test("switching the factory during a read of its YAML stops the loading", async () => {
  const [first, second] = [refOf("first"), refOf("second")]
  setDraft(yamlDraftKey(second), { content: "name: Second\n", baseDigest: null })
  const { result, rerender } = rtl.renderHook(
    ({ activeRef }) => {
      const source = sourceOf(activeRef, unanswered)
      return useFactoryYaml(source, useDefinitionFile(source))
    },
    { initialProps: { activeRef: first } },
  )
  await rtl.act(async () => void result.current.load())
  expect(result.current.loading).toBe(true)

  rerender({ activeRef: second })
  await rtl.act(() => result.current.load())
  expect(result.current.content).toBe("name: Second\n")
  expect(result.current.loading).toBe(false)
})

test("switching the factory during a read of one file stops the loading", async () => {
  const { result, rerender } = rtl.renderHook(
    ({ activeRef }) => useDefinitionFile(sourceOf(activeRef, unanswered)),
    { initialProps: { activeRef: refOf("first") } },
  )
  await rtl.act(async () => void result.current.open("stages/plan.md"))
  expect(result.current.loading).toBe(true)

  rerender({ activeRef: refOf("second") })
  expect(result.current.selected).toBe("factory.yaml")
  expect(result.current.loading).toBe(false)
})

test("the text scrolls to the selected stage once it is loaded", () => {
  const spec = {
    id: "team",
    relDir: ".qualitylayer/factories/team",
    blueprint: {
      stageOrder: ["build"],
      stages: { build: { span: { startLine: 8, endLine: 9 } } },
    },
  } as unknown as FactorySpec
  const scrolls: ScrollToOptions[] = []
  const prototype = window.HTMLElement.prototype
  const scrollTo = Object.getOwnPropertyDescriptor(prototype, "scrollTo")
  Object.defineProperty(prototype, "scrollTo", {
    configurable: true,
    value: (to: ScrollToOptions) => scrolls.push(to),
  })
  const text = Array.from({ length: 12 }, (_, line) => `line${line}: x`).join("\n")
  const editor = (content: string, loading: boolean) => (
    <BlueprintYaml
      spec={spec}
      selectedStageId="build"
      followsCursor
      onSelectStage={() => {}}
      content={content}
      digest={null}
      loading={loading}
      readOnly={false}
      mistakeLine={undefined}
      dirty={false}
      onChange={() => {}}
      onDiscard={undefined}
      onOpenDefinition={() => {}}
      check={{ diagnostics: [], conflicts: null, message: null } as never}
    />
  )
  try {
    const { rerender } = rtl.render(editor("", true))
    expect(scrolls).toEqual([])
    rerender(editor(text, false))
    expect(scrolls).toHaveLength(1)
    // Typing does not move the text under the person's cursor.
    rerender(editor(`${text}\nmore: x`, false))
    expect(scrolls).toHaveLength(1)
  } finally {
    if (scrollTo) Object.defineProperty(prototype, "scrollTo", scrollTo)
    else Reflect.deleteProperty(prototype, "scrollTo")
  }
})

test.each([0, 1, 3])("the schedule line ends with one full stop (%i missed runs)", (missed) => {
  const { container } = rtl.render(
    <FactoryAutomationCard
      def={{ id: "nightly", triggers: [], missed: "coalesce", automationFile: "a.md" } as never}
      runtime={{ missedTicksCoalesced: missed, noOpCountSinceLastDispatch: 0 } as never}
      spec={{ kind: "task" } as never}
      busy={false}
      repositoryChosen
      onToggle={() => {}}
      onTest={() => {}}
      onOpenFile={() => {}}
    />,
  )
  const note = [...container.querySelectorAll(".fac-note")]
    .map((each) => each.textContent ?? "")
    .find((each) => each.startsWith("Starts when"))
  expect(note).toMatch(/[a-z]\.$/)
})
