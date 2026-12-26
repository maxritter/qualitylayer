// The stories a design's flows generate, each keeping what a person changed in it since the last sync.

import type { DesignFlow, DesignModel } from "../design/schema.ts"
import type { PrdDocument, PrdEpic, PrdStory } from "./schema.ts"

/** Compare each field with the last generated text, never with the new screen name. */
function stepText(screen: string, flow: string, number: number) {
  return {
    title: `${flow}: ${screen}`,
    summary: `Deliver screen "${screen}" for step ${number} of "${flow}".`,
    userStory: `As a user, I want to complete "${screen}" during "${flow}" so that I can move to the next step cleanly.`,
    acceptanceCriteria: [
      `Screen "${screen}" renders with its master frame and primary action.`,
      `All linked hotspots and navigation paths from "${screen}" work without dead ends.`,
    ],
  }
}

function keepStory(prev: PrdStory | undefined, fresh: PrdStory): PrdStory {
  if (!prev) return fresh
  const saved = prev.generatedStep
  // Older stories only have the generated summary. Preserve ambiguous text.
  const legacy =
    !saved && prev.stepId
      ? /^Deliver screen "([^"]+)" for step (\d+) of "([^"]+)"\.$/.exec(prev.summary)
      : null
  const original = saved
    ? stepText(saved.screen, saved.flow, saved.number)
    : legacy
      ? stepText(legacy[1] ?? "", legacy[3] ?? "", Number(legacy[2]))
      : null
  return {
    ...prev,
    ...fresh,
    removedFromFlow: undefined,
    title: prev.title === original?.title ? fresh.title : prev.title,
    summary: prev.summary === original?.summary ? fresh.summary : prev.summary,
    userStory: prev.userStory === original?.userStory ? fresh.userStory : prev.userStory,
    acceptanceCriteria:
      JSON.stringify(prev.acceptanceCriteria) === JSON.stringify(original?.acceptanceCriteria)
        ? fresh.acceptanceCriteria
        : prev.acceptanceCriteria,
    ruleRefs: prev.ruleRefs?.length ? prev.ruleRefs : fresh.ruleRefs,
  }
}

export function existingRecords(existing: PrdDocument) {
  const byStep = new Map<string, PrdStory>()
  const byBranch = new Map<string, PrdStory>()
  for (const st of existing.stories) {
    if (st.removedFromFlow) continue
    if (st.flowId && st.stepId) byStep.set(`${st.flowId}:${st.stepId}`, st)
    else if (st.flowId) byBranch.set(st.flowId, st)
  }
  const epicByFlow = new Map<string, PrdEpic>()
  for (const ep of existing.epics) if (ep.flowId) epicByFlow.set(ep.flowId, ep)
  return { byStep, byBranch, epicByFlow }
}

export function storyIds(existing: PrdDocument) {
  let last = existing.stories
    .flatMap((st) => [st.id, ...(st.aliases ?? [])])
    .reduce((max, id) => {
      const m = /^S(\d+)$/.exec(id)
      return m ? Math.max(max, Number(m[1])) : max
    }, 0)
  return () => {
    last += 1
    return `S${last}`
  }
}

export type Generation = ReturnType<typeof existingRecords> & {
  design: DesignModel
  ruleRefs: string[]
  nextId: () => string
}

export function stepStories(from: Generation, flow: DesignFlow, epicId: string) {
  return flow.steps.map((step, index) => {
    const screenName = from.design.screens[step.screenId]?.name ?? step.screenId
    const prev = from.byStep.get(`${flow.id}:${step.id}`)
    return keepStory(prev, {
      id: prev?.id ?? from.nextId(),
      epicId,
      generatedStep: { screen: screenName, flow: flow.name, number: index + 1 },
      ...stepText(screenName, flow.name, index + 1),
      flowId: flow.id,
      stepId: step.id,
      screenIds: [step.screenId],
      ruleRefs: from.ruleRefs,
    })
  })
}

export function branchStory(from: Generation, branch: DesignFlow, epicId: string) {
  const { id: flowId, name, type } = branch
  const screenIds = branch.steps.map((s) => s.screenId)
  const prev = from.byBranch.get(flowId)
  return keepStory(prev, {
    id: prev?.id ?? from.nextId(),
    epicId,
    title: `${name} (${type})`,
    summary: `Handle ${type} branch "${name}" across ${screenIds.length} screen(s).`,
    acceptanceCriteria: [
      `${type} branch "${name}" handles its edge/error state and returns cleanly to the main flow.`,
    ],
    flowId,
    screenIds,
    ruleRefs: from.ruleRefs,
  })
}
