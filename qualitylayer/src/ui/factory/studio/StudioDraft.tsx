// The agent's draft of the open factory: at the panel's end, or above the page where no panel shows.
import { FactoryDraftBar } from "../FactoryDraftBar.tsx"
import type { Studio } from "./use-studio.ts"

export function StudioDraft({ studio }: { studio: Studio }) {
  const { changes, stages, settling, session, view, tell } = studio
  if (!changes) return null
  const onBlueprint = view.tab === "blueprint"
  return (
    <FactoryDraftBar
      draft={changes}
      stages={stages ?? []}
      moved={settling.moved}
      showsChanges={settling.showsChanges && onBlueprint}
      busy={settling.busy}
      agentWorks={session.live}
      onShowChanges={() => {
        settling.setShowsChanges(!onBlueprint || !settling.showsChanges)
        view.showBlueprint()
      }}
      onAsk={(text) => void tell(text)}
      {...(session.live ? { onMerge: () => void settling.merge() } : {})}
      onSave={(over) => void settling.save(over)}
      onDiscard={() => void settling.discard()}
    />
  )
}
