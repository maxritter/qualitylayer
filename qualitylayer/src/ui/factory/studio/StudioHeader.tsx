// Above the open factory: its name and actions, then the one thing that needs a decision now, an
// agent's draft or what keeps the factory from running on this computer.
import { type ComponentGrant, STANDARD_FACTORY_ID } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import { FactoryDraftBar } from "../FactoryDraftBar.tsx"
import { type CommandConsentApi, FactoryReadinessBar } from "../FactoryReadinessBar.tsx"
import { FactoryStudioHead } from "../FactoryStudioHead.tsx"
import { draftedFactoryIds } from "../factory-drafts.ts"
import type { StudioProps } from "./studio-props.ts"
import type { Studio } from "./use-studio.ts"

/** The list was read before the open factory was edited: its name is the definition's. */
function namedFactories({ factories, activeFactoryId, detail: { spec } }: Studio) {
  if (!spec || spec.builtIn || !spec.name) return factories
  return factories.map((entry) =>
    entry.id === activeFactoryId ? { ...entry, name: spec.name } : entry,
  )
}

function StudioHead({ props, studio }: { props: StudioProps; studio: Studio }) {
  const { nav, navigate, projects, defaultFor, onNewTask, onNewFactory } = props
  const { activeFactoryId, projectId, project, requestedCheckout, detail, view } = studio

  function selectFactory(nextId: string) {
    if (nextId === activeFactoryId) return
    navigate({ factoryId: nextId, ...(projectId ? { project: projectId } : {}) })
  }

  return (
    <FactoryStudioHead
      factoryId={activeFactoryId || STANDARD_FACTORY_ID}
      factories={namedFactories(studio)}
      drafted={draftedFactoryIds(projectId, studio.checkoutId)}
      spec={detail.spec}
      readiness={detail.readiness}
      project={project}
      projects={projects}
      defaultFor={defaultFor}
      {...(requestedCheckout ? { checkoutId: requestedCheckout } : {})}
      tab={view.tab}
      onTab={view.setTab}
      onBack={() => navigate(projectId ? { scope: projectId } : {})}
      onSelect={selectFactory}
      onDefaultsFor={(next) =>
        navigate({
          factoryId: STANDARD_FACTORY_ID,
          ...(next ? { project: next } : {}),
          ...(nav.tab ? { tab: nav.tab } : {}),
        })
      }
      onNewFactory={() => onNewFactory(projectId || undefined)}
      {...(onNewTask ? { onNewTask } : {})}
      onCopy={() => studio.openCopy("copy")}
      onAsk={studio.askAgent}
    />
  )
}

function StudioDraft({ studio }: { studio: Studio }) {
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

/** Allows the factory's own commands on this computer, then reads it again. */
function commandConsent({ api, scope, detail, refresh }: Studio): CommandConsentApi {
  const expectedEpoch = detail.grantsEpoch
  return {
    prepare: ({ kind, id, digest }) =>
      api.components.prepareConsent(scope, {
        kind: kind as ComponentGrant["kind"],
        id,
        digest,
        expectedEpoch,
      }),
    confirm: async ({ challenge, digest }) => {
      await api.components.confirmConsent(scope, { challenge, digest, expectedEpoch })
      await refresh()
    },
  }
}

function StudioReadiness({ studio }: { studio: Studio }) {
  const { api, activeRef, changes, detail, view, showPanel, refresh } = studio
  const { spec, readiness } = detail
  if (!spec || !readiness || changes) return null
  return (
    <FactoryReadinessBar
      spec={spec}
      readiness={readiness}
      onApplyGitignorePatch={async () => {
        try {
          await api.applyGitignorePatch(activeRef, readiness.gitVisibility.gitignoreDigest ?? null)
        } finally {
          await refresh()
        }
      }}
      onOpenConsent={() => {
        view.setTab("blueprint")
        showPanel("config")
      }}
      commandConsent={commandConsent(studio)}
    />
  )
}

function StudioError({ studio: { error, refresh } }: { studio: Studio }) {
  if (!error) return null
  return (
    <div style={{ padding: "10px 16px" }}>
      <div className="fac-error" role="alert">
        <span>{error}</span>
        <Button size="xs" variant="outline" onClick={() => refresh()}>
          Retry
        </Button>
      </div>
    </div>
  )
}

export function StudioHeader(shown: { props: StudioProps; studio: Studio }) {
  return (
    <>
      <StudioHead {...shown} />
      <StudioDraft studio={shown.studio} />
      <StudioReadiness studio={shown.studio} />
      <StudioError studio={shown.studio} />
    </>
  )
}
