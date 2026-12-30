import { InfoIcon } from "lucide-react"
import { type ReactNode, useCallback, useState } from "react"
import { toast } from "sonner"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import {
  type Artifact,
  LASTING_ARTIFACTS,
  type LastingArtifact,
  lastingDoc,
  lastingDocOf,
} from "../../core/artifact/format.ts"
import { useTerminalLayout } from "../agent-window/layout.tsx"
import type { Back } from "../artifact/ArtifactBar.tsx"
import type { ArtifactManager } from "../artifact/ArtifactManage.tsx"
import { ArtifactPage } from "../artifact/ArtifactPage.tsx"
import { openPageOf } from "../artifact/artifact-folder-page.ts"
import { useReceived } from "../artifact/ReceivedPins.tsx"
import { versionOf } from "../artifact/received-places.ts"
import { useArtifactRecipient } from "../artifact/use-artifact-recipient.ts"
import { useMissingRestoredFallback } from "../hooks.ts"
import { readInstalledAgentsWith } from "../quick-ask/agent-start.ts"
import { QuickAskHost } from "../quick-ask/QuickAsk.tsx"
import { closeQuickAsk, openQuickAsk } from "../quick-ask/store.ts"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import { ArtifactFiles } from "./ArtifactFiles.tsx"
import {
  ArchivedArtifactNotice,
  ArtifactLibraryStatus,
  useLibraryRestore,
} from "./ArtifactLibraryStatus.tsx"
import { ArtifactViewerShell, useArtifactSide } from "./ArtifactViewerShell.tsx"
import { artifactContextTarget } from "./artifact-context.ts"
import { FavoriteFeedback, FavoriteMenuItem } from "./FavoriteButton.tsx"
import { favoriteKey } from "./favorites.ts"
import { LastingDesign } from "./LastingDesign.tsx"
import { useLibraryMenu } from "./LibraryActions.tsx"
import { originOf } from "./origin.ts"
import { StandaloneArtifactSidebar } from "./StandaloneArtifactSidebar.tsx"
import { useBoardMenu } from "./use-board-menu.tsx"
import { useLibraryTell } from "./use-library-tell.ts"
import { type LastingViewerProps, useLastingArtifact } from "./useLastingArtifact.tsx"

type LibraryData = ReturnType<typeof useLastingArtifact>

async function stopShowing(
  props: LastingViewerProps,
  artifact: LastingArtifact,
  project: ProjectFacts,
) {
  const ref = `${props.route.project}:${artifact.name}`
  try {
    await props.api.stopShowingArtifact(project.id, ref)
    props.overview.reload()
    toast.success(`“${artifact.title}” no longer shows in ${project.label}. It stays here.`, {
      action: {
        label: "Undo",
        onClick: () =>
          void props.api
            .alsoShowArtifact(project.id, ref)
            .then(props.overview.reload)
            .catch((cause: unknown) =>
              toast.error(cause instanceof Error ? cause.message : String(cause)),
            ),
      },
    })
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : String(cause))
  }
}

function LastingSidebar({
  props,
  data,
  entry,
  file,
  side,
  manager,
}: {
  props: LastingViewerProps
  data: LibraryData
  entry: LastingArtifact
  file: string
  side: ReturnType<typeof useArtifactSide>
  manager: ArtifactManager
}) {
  const openTask = (id: string) => props.go({ view: "task", id, doc: null })
  return (
    <StandaloneArtifactSidebar
      title={entry.title}
      open={side.open}
      sheet={props.compact}
      focusKey={side.focusKey}
      onClose={() => side.show(false)}
      agent={props.artifactAgent?.({ address: { ...data.where, file }, title: entry.title })}
    >
      <ArtifactFiles
        api={props.api}
        project={props.route.project}
        file={file}
        manager={manager}
        lasting={{
          artifact: entry,
          history: data.history,
          alsoIn: entry.alsoIn.map(data.factsOf),
          onStopShowing: (project) => void stopShowing(props, entry, project),
          onDraft: (task, draft) => {
            if (props.compact) side.show(false)
            props.go({ view: "task", id: task.id, doc: draft })
          },
        }}
        onOpenTask={openTask}
      />
    </StandaloneArtifactSidebar>
  )
}

/** The artifact itself, once it is known: its page or its design, its menu and its agent. */
function LastingViewer({
  props,
  data,
  entry,
  artifact,
  side,
  toolbar,
  back,
  notice,
}: {
  props: LastingViewerProps
  data: LibraryData
  entry: LastingArtifact
  artifact: Artifact
  side: ReturnType<typeof useArtifactSide>
  toolbar: { host: HTMLElement | null; set: (host: HTMLDivElement | null) => void }
  back: Back
  notice: ReactNode
}) {
  const { api, route, name, overview, go } = props
  const { where, facts, page, history } = data
  const layout = useTerminalLayout()
  const [selectedPage, setSelectedPage] = useState<string | null>(null)
  const shownFile = entry.pages.some((value) => value.file === selectedPage)
    ? (selectedPage as string)
    : lastingDoc(name, props.page)
  const recipient = useArtifactRecipient({ ...where, file: shownFile }, props.artifactAgentId)
  const openAgent = () => {
    if (recipient.sibling?.purpose.kind === "artifact") {
      go({ view: "artifact", project: route.project, file: recipient.sibling.purpose.file })
      return
    }
    layout?.setPanel("terminal")
    side.show(true)
  }
  const askTarget = artifactContextTarget(window.location.href, route.project, shownFile)
  const { tell, request, ask } = useLibraryTell({
    ...{ api, target: askTarget, title: entry.title, file: shownFile, recipient, open: openAgent },
  })
  const received = useReceived(
    { where, file: artifact.file },
    { page: openPageOf(entry.pages, shownFile), version: versionOf(artifact) },
  )
  const manage = useLibraryMenu({
    ...{ api, artifact: entry, owner: route.project, projects: data.choices, go },
    reload: overview.reload,
  })
  const [place, setPlace] = useState(route.at)
  const board = useBoardMenu({
    ...{ project: route.project, title: entry.title, go },
    target: { file: shownFile, section: entry.kind === "design" ? place : route.at },
  })
  const manager: ArtifactManager = {
    api,
    where,
    file: shownFile,
    readOnly: false,
    archived: entry.archivedAt !== undefined,
    fixed: entry.archivedAt !== undefined || entry.folder !== `${LASTING_ARTIFACTS}/${entry.name}`,
    onOpenTask: (id) => go({ view: "task", id, doc: null }),
    onChanged: () => {
      overview.reload()
      page.reload()
      history.reload()
    },
  }
  const openFiles = () => {
    layout?.setPanel("files")
    side.show(true)
  }
  const moreItems = (
    <DropdownMenuItem onClick={openFiles}>
      <InfoIcon aria-hidden="true" />
      Artifact information and history
    </DropdownMenuItem>
  )
  const ownItems = (
    <>
      {board.item}
      <FavoriteMenuItem id={favoriteKey(route.project, entry.name)} title={entry.title} />
      {manage.items}
    </>
  )
  const panel = props.artifactAgent
    ? {
        open: side.open,
        onToggle: () => side.show(!side.open),
        agent: recipient.agent,
        name: recipient.name,
        state: recipient.state,
      }
    : undefined
  const shared = {
    title: entry.title,
    project: facts,
    back,
    menu: props.menu,
    toolbarHost: toolbar.host,
    menuButton: board.button,
    moreItems,
    ownItems,
    panel,
    notice,
  }
  return (
    <ArtifactViewerShell
      props={props}
      open={side.open}
      show={side.show}
      toolbar={toolbar.set}
      sidebar={
        <LastingSidebar
          props={props}
          data={data}
          entry={entry}
          file={shownFile}
          side={side}
          manager={manager}
        />
      }
    >
      {entry.kind === "design" ? (
        <LastingDesign
          {...shared}
          props={props}
          entry={entry}
          file={shownFile}
          openAgent={openAgent}
          onSection={setPlace}
        />
      ) : (
        <ArtifactPage
          {...shared}
          artifact={artifact}
          html={page.data}
          error={page.data === null ? (page.error?.message ?? null) : null}
          tell={tell}
          {...(received ? { received } : {})}
          onMark={(mark) => openQuickAsk(request(mark))}
          onUnmark={() => closeQuickAsk()}
          loadPage={data.loadPage}
          onRetry={page.reload}
          onPageChange={setSelectedPage}
          initialPage={lastingDocOf(route.file)?.page !== entry.entry ? route.file : undefined}
          section={route.at}
          pageMarks={data.marks}
          manager={manager}
          onOpenBrowser={(location) =>
            void api
              .artifactOpen(where, location.file ?? shownFile, "browser", {
                viewer: true,
                section: location.section,
              })
              .catch((cause: Error) => toast.error(cause.message))
          }
          fullScreen={props.fullScreen}
          onFullScreen={props.onFullScreen}
        />
      )}
      {manage.dialog}
      {board.links}
      <QuickAskHost {...ask} />
    </ArtifactViewerShell>
  )
}

export function LastingArtifactView(props: LastingViewerProps) {
  const { api, route, name, go } = props
  // The quick field's agent picker reads the installed agents through this page's API (App or demo).
  readInstalledAgentsWith(api.subagents)
  const data = useLastingArtifact(props)
  const { entry, artifact, facts, page } = data
  const goHome = useCallback(() => go({ view: "home" }), [go])
  useMissingRestoredFallback(page.data === null ? page.error : null, goHome)
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const side = useArtifactSide(`${route.project}:${name}`, props.fullScreen)
  const restore = useLibraryRestore(props, entry, facts)
  const from = originOf(route.project, route.file)
  const back = () => {
    props.onFullScreen(false)
    go({ view: "artifacts" })
  }
  const backToTask = () => {
    if (from) {
      props.onFullScreen(false)
      window.location.hash = from.hash
    }
  }
  if (data.unavailable || !entry || !artifact)
    return (
      <ArtifactViewerShell
        props={props}
        open={false}
        show={side.show}
        toolbar={setToolbar}
        sidebar={null}
      >
        <ArtifactLibraryStatus
          props={props}
          data={data}
          state={restore}
          toolbar={toolbar}
          from={from}
          backToTask={backToTask}
          back={back}
        />
      </ArtifactViewerShell>
    )
  return (
    <LastingViewer
      props={props}
      data={data}
      entry={entry}
      artifact={artifact}
      side={side}
      toolbar={{ host: toolbar, set: setToolbar }}
      back={{ label: from?.title ?? "Artifacts", onClick: from ? backToTask : back }}
      notice={
        <>
          <FavoriteFeedback />
          <ArchivedArtifactNotice entry={entry} state={restore} />
        </>
      }
    />
  )
}
