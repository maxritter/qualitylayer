import type { ArtifactHistoryList, LastingArtifact, TaskMark } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import type { Query } from "../hooks.ts"
import { Disclosure } from "../kit/Fold.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import { ActivityTab, LastingDetails, PersonalDetails } from "./ArtifactFacts.tsx"
import { ArtifactRecordHistory } from "./ArtifactRecordHistory.tsx"

export function ArtifactFiles({
  api,
  project,
  file,
  lasting,
  personal,
  onOpenTask,
}: {
  api: Api
  project: string
  file: string
  lasting?: {
    artifact: LastingArtifact
    history: Query<ArtifactHistoryList | null>
    alsoIn: ProjectFacts[]
    onStopShowing(project: ProjectFacts): void
    onDraft(task: TaskMark, file: string | null): void
  }
  personal?: {
    title: string
    purpose: string
  }
  onOpenTask(id: string): void
}) {
  return (
    <>
      <ArtifactRecordHistory
        key={JSON.stringify([project, file])}
        api={api}
        project={project}
        file={file}
      />
      {lasting ? (
        <>
          <ActivityTab
            artifact={lasting.artifact}
            history={lasting.history}
            onOpenTask={lasting.onDraft}
          />
          <Disclosure className="ds-rsec" head="Details and history">
            <LastingDetails
              artifact={lasting.artifact}
              alsoIn={lasting.alsoIn}
              where="In the repository, so it goes through pull requests."
              onStopShowing={lasting.onStopShowing}
              onOpenTask={onOpenTask}
            />
          </Disclosure>
        </>
      ) : null}
      {personal ? <PersonalDetails {...personal} file={file} /> : null}
    </>
  )
}
