import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { folderArtifactOf } from "../../core/artifact/format.ts"
import { useTerminalLayout } from "../agent-window/layout.tsx"
import type { Api, ArtifactWhere } from "../api.ts"
import { ArtifactPage } from "../artifact/ArtifactPage.tsx"
import { openPageOf } from "../artifact/artifact-folder-page.ts"
import { useReceived } from "../artifact/ReceivedPins.tsx"
import { versionOf } from "../artifact/received-places.ts"
import { markSeen } from "../artifact/seen.ts"
import { useArtifactRecipient } from "../artifact/use-artifact-recipient.ts"
import { useMissingRestoredFallback, useQuery } from "../hooks.ts"
import { readInstalledAgentsWith } from "../quick-ask/agent-start.ts"
import { QuickAskHost } from "../quick-ask/QuickAsk.tsx"
import { closeQuickAsk, openQuickAsk } from "../quick-ask/store.ts"
import { knownProjects, projectFacts } from "../sidebar/project-model.ts"
import { ArtifactFiles } from "./ArtifactFiles.tsx"
import type { ArtifactRouteProps } from "./ArtifactRoute.tsx"
import { ArtifactViewerShell, useArtifactSide } from "./ArtifactViewerShell.tsx"
import { artifactContextTarget } from "./artifact-context.ts"
import { DraftMenuItems, useDraftActions } from "./DraftActions.tsx"
import { FavoriteFeedback, FavoriteMenuItem } from "./FavoriteButton.tsx"
import {
  deleteFavorite,
  moveFavorite,
  personalFavoriteKey,
  useArtifactFavorites,
} from "./favorites.ts"
import { StandaloneArtifactSidebar } from "./StandaloneArtifactSidebar.tsx"
import { useBoardMenu } from "./use-board-menu.tsx"
import { useLibraryTell } from "./use-library-tell.ts"

function personalManagerApi(api: Api, project: string, selectedFile: string, title: string) {
  return new Proxy(api, {
    get(target, key) {
      const value = Reflect.get(target, key, target)
      if (key !== "artifactMutate" || typeof value !== "function")
        return typeof value === "function" ? value.bind(target) : value
      const mutate = value as NonNullable<Api["artifactMutate"]>
      return (...args: Parameters<typeof mutate>) => {
        const [address, file, change] = args
        const remove = () => mutate.apply(target, args)
        const own = address.scope === "project" && address.id === project && file === selectedFile
        return (change.action === "delete" || change.action === "deleteDraft") && own
          ? deleteFavorite(personalFavoriteKey(project, file), title, remove)
          : remove()
      }
    },
  })
}

export function PersonalArtifactView(props: ArtifactRouteProps) {
  const { api, route, go } = props
  const draft = useDraftActions()
  readInstalledAgentsWith(api.subagents)
  const goHome = useCallback(() => go({ view: "home" }), [go])
  const layout = useTerminalLayout()
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const [selectedPage, setSelectedPage] = useState<string | null>(null)
  const favorites = useArtifactFavorites()
  const where: ArtifactWhere = useMemo(
    () => ({ scope: "project", id: route.project }),
    [route.project],
  )
  const list = useQuery(
    () => api.projectArtifacts(route.project, false),
    [api, route.project, props.version],
  )
  const artifact = list.data?.artifacts.find((value) => value.file === route.file) ?? null
  const entry =
    artifact ??
    list.data?.artifacts.find((item) => item.pages?.some((page) => page.file === route.file))
  const shownFile = artifact?.pages?.some((page) => page.file === selectedPage)
    ? (selectedPage as string)
    : route.file
  const recipient = useArtifactRecipient({ ...where, file: shownFile }, props.artifactAgentId)
  const html = useQuery(
    () => api.artifactPage(where, route.file),
    [api, where, route.file, artifact?.updated, artifact?.revision],
  )
  useMissingRestoredFallback(html.data === null ? html.error : null, goHome)
  const title = artifact?.title ?? route.file.replace(/^.*\//, "").replace(/\.html$/, "")
  const managerApi = useMemo(
    () => personalManagerApi(api, route.project, route.file, title),
    [api, route.project, route.file, title],
  )
  useEffect(() => {
    if (artifact) markSeen(where, { file: route.file, updated: artifact.updated })
  }, [artifact, where, route.file])
  const side = useArtifactSide(
    `${where.scope}:${where.id}:${folderArtifactOf(route.file)?.name ?? route.file}`,
    props.fullScreen,
  )
  const history = useQuery(
    () => api.artifactProvenance?.(where, route.file) ?? Promise.resolve(null),
    [api, where, route.file, artifact?.updated, artifact?.revision],
  )
  const loadPage = useCallback((file: string) => api.artifactPage(where, file), [api, where])
  const back = () => {
    props.onFullScreen(false)
    go({ view: "artifacts" })
  }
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
    ...{ api, target: askTarget, title, file: shownFile, recipient, open: openAgent },
  })
  const received = useReceived(
    { where, file: route.file },
    { page: openPageOf(artifact?.pages, shownFile), version: versionOf(artifact) },
  )
  const board = useBoardMenu({
    ...{ project: route.project, title, go },
    target: { file: shownFile, section: route.at },
  })
  const known = knownProjects(props.projects, props.tasks)
  const facts = projectFacts(
    known.find((value) => value.id === route.project) ?? { id: route.project, name: route.project },
    props.looks,
  )
  const manager = {
    api: managerApi,
    where,
    file: route.file,
    readOnly: false,
    onOpenTask: (id: string) => go({ view: "task", id, doc: null }),
    onChanged: (next: string, deleted?: boolean) => {
      const key = personalFavoriteKey(route.project, route.file)
      if (!deleted && favorites.ids.includes(key) && next !== route.file)
        moveFavorite(key, personalFavoriteKey(route.project, next), title)
      list.reload()
      go(deleted ? { view: "artifacts" } : { view: "artifact", project: route.project, file: next })
    },
  }
  const sidebar = (
    <StandaloneArtifactSidebar
      title={title}
      open={side.open}
      sheet={props.compact}
      focusKey={side.focusKey}
      onClose={() => side.show(false)}
      agent={props.artifactAgent?.({ address: { ...where, file: shownFile }, title })}
    >
      <ArtifactFiles
        api={api}
        project={route.project}
        file={shownFile}
        manager={{ ...manager, file: shownFile }}
        personal={{
          title,
          purpose: artifact?.purpose ?? "",
          history: history.data,
          historyLoading: history.data === null && history.error === null,
          historyError: history.error?.message,
        }}
        onOpenTask={(id) => go({ view: "task", id, doc: null })}
      />
    </StandaloneArtifactSidebar>
  )
  return (
    <ArtifactViewerShell
      props={props}
      open={side.open}
      show={side.show}
      toolbar={setToolbar}
      sidebar={sidebar}
    >
      {draft.dialog}
      <ArtifactPage
        title={title}
        artifact={artifact}
        toolbarHost={toolbar}
        html={html.data}
        error={html.data === null ? (html.error?.message ?? null) : null}
        section={route.at}
        manager={manager}
        collection={{
          artifacts: list.data?.artifacts ?? [],
          load: loadPage,
          onOpen: (next) => go({ view: "artifact", project: route.project, file: next.file }),
        }}
        loadPage={loadPage}
        onPageChange={setSelectedPage}
        ownItems={
          <>
            {board.item}
            {entry ? (
              <FavoriteMenuItem
                id={personalFavoriteKey(route.project, entry.file)}
                title={entry.title}
              />
            ) : null}
            {entry && api.artifactMutate ? (
              <DraftMenuItems
                choose={(action) =>
                  void draft.begin(
                    {
                      api,
                      artifact: entry,
                      owner: route.project,
                      reload: list.reload,
                      go,
                      onDeleted: back,
                    },
                    action,
                  )
                }
              />
            ) : null}
          </>
        }
        menuButton={board.button}
        project={facts}
        {...(props.artifactAgent
          ? {
              panel: {
                open: side.open,
                onToggle: () => side.show(!side.open),
                agent: recipient.agent,
                name: recipient.name,
                state: recipient.state,
              },
            }
          : {})}
        notice={<FavoriteFeedback />}
        tell={tell}
        {...(received ? { received } : {})}
        onMark={(mark) => openQuickAsk(request(mark))}
        onUnmark={() => closeQuickAsk()}
        back={{ label: "Artifacts", onClick: back }}
        onRetry={html.reload}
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
        menu={props.menu}
      />
      {board.links}
      <QuickAskHost {...ask} />
    </ArtifactViewerShell>
  )
}
