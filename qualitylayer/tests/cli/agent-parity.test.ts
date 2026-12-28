// Half of the people let their agent run QualityLayer, so whatever the App can change, a command can
// change too (Max, 23 December 2026). Each action the App sends to its server is listed here with its
// command, or with why it stays with the person or only with the App. A new action without an entry
// fails: give it a command, or say here why not.

import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { appActions } from "../helpers/app-actions.ts"

const PERSON = "person: "
const APP = "app: "

const ACTIONS: Record<string, string> = {
  "agent-history-api.ts read":
    "app: resumes an agent's own earlier session; the agent does it itself",
  "api-artifacts.ts annotationStatus": "app: moves notes of an old format when they are opened",
  "api-artifacts.ts artifactCanvas": "artifact canvas",
  "api-artifacts.ts artifactComment": "artifact comments",
  "api-artifacts.ts artifactMutate": "artifact push",
  "api-artifacts.ts artifactOpen": "artifact open",
  "api-artifacts.ts artifactResolve": "artifact comments",
  "api-artifacts.ts draftOnArtifact": "artifact new",
  "api-artifacts.ts foldArtifact": "app: no screen calls it; the review folds a draft back",
  "api-artifacts.ts keepArtifact": "artifact keep",
  "api-artifacts.ts manageLibraryArtifact": "artifact library",
  "api-artifacts.ts newArtifact": "artifact keep",
  "api-artifacts.ts saveInstructions": "instructions add",
  "api-artifacts.ts selectedDesign": "artifact canvas",
  "api-artifacts.ts updateShownArtifacts": "app: which other project's list also shows an artifact",
  "api-components.ts prepareConsent": "person: allowing a component",
  "api-components.ts confirmConsent": "person: allowing a component",
  "api-components.ts preview": "component preview",
  "api-components.ts revokeGrant": "component revoke",
  "api-components.ts validateDraft": "component validate",
  "api-endpoints.ts activateLicence": "licence activate",
  "api-endpoints.ts add": "automations add",
  "api-endpoints.ts apply": "memory import-pilot",
  "api-endpoints.ts cancel": "app: closes the import dialog's own scan",
  "api-endpoints.ts change": "automations set",
  "api-endpoints.ts confirm": "memory confirm",
  "api-endpoints.ts export": "memory export",
  "api-endpoints.ts importPilot": "memory import-pilot",
  "api-endpoints.ts move": "memory move",
  "api-endpoints.ts pin": "memory pin",
  "api-endpoints.ts postSetup": "agents repair",
  "api-endpoints.ts reconcile": "memory reconcile",
  "api-endpoints.ts records": "app: pages through the import dialog's own scan",
  "api-endpoints.ts remove": "automations remove",
  "api-endpoints.ts restore": "memory restore",
  "api-endpoints.ts retire": "memory retire",
  "api-endpoints.ts review": "app: the import dialog's own choices",
  "api-endpoints.ts scan": "app: the import dialog's own scan",
  "api-endpoints.ts settings": "memory pause",
  "api-endpoints.ts sharing": "memory share",
  "api-endpoints.ts test": "automations test",
  "api-endpoints.ts testDraft": "automations test",
  "api-factories.ts applyGitignorePatch": "factory check-ignore",
  "api-factories.ts commitDraft": "factory draft",
  "api-factories.ts copyOrEjectToProject": "factory copy",
  "api-factories.ts dismissMigrationBanner": "app: closes a banner",
  "api-factories.ts post": "factory draft",
  "api-factories.ts reset": "factory defaults",
  "api-factories.ts resetStandardOverlay": "factory defaults",
  "api-factories.ts retryMigration": "factory migrate",
  "api-factories.ts saveStandardOverlay": "factory defaults",
  "api-factories.ts setAutomationEnabled": "factory triggers",
  "api-factories.ts testTrigger": "factory triggers",
  "api-factories.ts validateDraft": "factory validate",
  "api-factories.ts write": "factory defaults",
  "api-factories.ts writeSharedPage":
    "app: writes a page's file; agents edit the file (docs: page places)",
  "api-product.ts applyDesignOps": "design apply",
  "api-product.ts applyMakekit": "product apply",
  "api-product.ts changeProduct": "product library",
  "api-product.ts chooseMakekitFolder": "product library",
  "api-product.ts compareMakekit": "product compare",
  "api-product.ts editStory": "product story",
  "api-product.ts importMakekit": "product import-makekit",
  "api-product.ts initProduct": "product init",
  "api-product.ts linkResearch": "product research",
  "api-product.ts linkStoryDesign": "product story",
  "api-product.ts openInMakekit": "product open",
  "api-product.ts openMakekitSource": "product open",
  "api-product.ts previewIdea": "product library",
  "api-product.ts previewMakekit": "product compare",
  "api-product.ts startStoryTask": "product story",
  "api-product.ts syncAgentDocs": "product check",
  "api-product.ts syncPrd": "product prd",
  "api-product.ts updateProductDoc": "product doc",
  "api-share.ts check": "app: a likely key is asked about before an export; the command tells it",
  "api-share.ts file": "artifact export",
  "api-share.ts link": "artifact share",
  "api-share.ts lookAtFile": "open-shared",
  "api-share.ts lookAtLink": "open-shared",
  "api-share.ts open": "open-shared",
  "api-share.ts remove": "share delete",
  "api-share.ts save": "share key",
  "api-share.ts test": "share key",
  "api.ts anotherReview": "review ask",
  "api.ts answerItem": "question answered",
  "api.ts answerQuestion": "question answered",
  "api.ts buildHere": "build start",
  "api.ts finding": "review finding",
  "api.ts gate": "gate decide",
  "api.ts putComments": "inbox comment",
  "api.ts approveChange": "person: approving commits made after the approval",
  "api.ts archive": "task archive",
  "api.ts askAgain": "comments resolve",
  "api.ts buildComment": "inbox comment",
  "api.ts cancelMore": "question cancel",
  "api.ts changeAnswer": "question answered",
  "api.ts checkAgents": "agents check",
  "api.ts checkTools": "agents check",
  "api.ts chooseProjectFolder": "projects add",
  "api.ts clearTaskChanges": "app: clears the App's own saved view of changes; the files stay",
  "api.ts deleteTask": "task delete",
  "api.ts documentComment": "inbox comment",
  "api.ts exportFile": "artifact export",
  "api.ts factoryGate": "gate decide",
  "api.ts factoryPublish": "ship skip",
  "api.ts factoryRecover": "factory retry",
  "api.ts feedbackPreview": "feedback",
  "api.ts handPullRequestThread": "pr hand",
  "api.ts homeQuestion": "question answered",
  "api.ts leavePullRequest": "pr leave",
  "api.ts markMerged": "pr merged",
  "api.ts needSet": "need resolved",
  "api.ts openFile": "app: opens a file in the person's editor or Finder",
  "api.ts openIn": "app: opens a file in the person's editor",
  "api.ts pickProjectFolder": "app: the system's folder dialog",
  "api.ts postReviewComment": "review post",
  "api.ts promoteChat": "chat promote",
  "api.ts publishStep": "ship create",
  "api.ts pushFix": "app: pushes a fix; the agent uses git when the person asks",
  "api.ts putConfig": "settings set",
  "api.ts putProfile": "task set",
  "api.ts refreshLicence": "licence refresh",
  "api.ts rememberBrowser": "person: pairing a browser",
  "api.ts repairAgent": "agents repair",
  "api.ts restartServer": "app restart",
  "api.ts revealHome": "app: opens a folder in Finder",
  "api.ts review": "review finding",
  "api.ts selectReviewCandidate": "review choose",
  "api.ts start": "build start",
  "api.ts stopIdle": "sessions stop",
  "api.ts updateAction": "update",
  "api.ts viewing": "app: which page this window shows",
  "api.ts wakeReview": "task wake",
  "api.ts wakeTask": "task wake",
  "artifact/edit/page-edit-api.ts changePage":
    "app: writes a page's file; agents edit the file (docs: artifacts)",
  "artifact/feedback-api.ts helper":
    "app: starts a helper for a comment; the agent answers it itself",
  "artifact/feedback-api.ts post": "artifact comments",
  "artifact/feedback-api.ts state": "artifact comments",
  "board/api.ts next": "board create",
  "board/api.ts saveCheckout": "board assign",
  "machines/machines-api.ts answerPairing": "person: the password or code of a machine",
  "machines/machines-api.ts cancelPairing": "machines remove",
  "machines/machines-api.ts done": "machines update",
  "machines/machines-api.ts pairAgain": "machines pair",
  "machines/machines-api.ts removeMachine": "machines remove",
  "machines/machines-api.ts renameMachine": "machines rename",
  "machines/machines-api.ts retryMachine": "machines retry",
  "machines/machines-api.ts startPairing": "machines add",
  "machines/machines-api.ts trustHostKey": "machines trust",
  "run/OutsideConversation.tsx sendOutsidePickerAnswer":
    "person: answering another agent's own prompt",
  "runs-api-adapter.ts conversationClosed": "app: this window closed a conversation",
  "runs-api-calls.ts answerRunApproval": "person: allowing what another agent wants to run",
  "runs-api-calls.ts answerRunPicker": "person: answering another agent's own prompt",
  "runs-api-calls.ts attachRunFiles": "build start",
  "runs-api-calls.ts callRunApi": "sessions list",
  "runs-api-calls.ts handoffRunWorkflow": "chat promote",
  "runs-api-helpers.ts cancelLimitResume": "usage resume",
  "runs-api-helpers.ts uploadHandoffAttachments": "build start",
  "schedules-api.ts cancelBuildSchedule": "build unschedule",
  "schedules-api.ts createBuildSchedule": "build schedule",
  "schedules-api.ts rescheduleBuildStart": "build reschedule",
  "schedules-api.ts startScheduledBuildNow": "build start-now",
  "sidebar/look-api.ts renameTask": "task rename",
  "sidebar/look-api.ts revealProject": "app: opens a folder in Finder",
  "sidebar/look-api.ts setLook": "projects rename",
  "sidebar/look-api.ts setOrder": "app: the order of the sidebar",
  "start-branch.ts create": "branch new",
  "steps/step-item-submit.ts submitConfirmItem": "attest",
  "steps/step-item-submit.ts submitStandardItem": "question answered",
  "steps/verify/JiraSyncCard.tsx requestJiraSync": "task jira-sync",
  "steps/verify/review-drafts.ts sendPins": "inbox comment",
  "tour/TourRecovery.tsx useTourDemoEffects": "app: the tour's own example task",
  "turn/GateTrackParts.tsx persistGateAnswer": "question answered",
  "turn/RequestReviewParts.tsx outsideApi": "gate open",
  "turn/actions.ts cancelBatchMore": "question cancel",
  "turn/actions.ts mutateTurn": "question answered",
  "turn/actions.ts post": "question answered",
  "turn/actions.ts sendItemAnswer": "question answered",
  "turn/actions.ts undoAnswer": "question answered",
}

const CLI = join(import.meta.dir, "..", "..", "src")

async function commandText(): Promise<string> {
  const files = [join(CLI, "main.ts")]
  for await (const file of new Bun.Glob("*.ts").scan({ cwd: join(CLI, "cli", "commands") }))
    files.push(join(CLI, "cli", "commands", file))
  return files.map((file) => readFileSync(file, "utf8")).join("\n")
}

test("every action of the App has its command, or a reason why it has none", async () => {
  const found = await appActions()
  expect(found.length).toBeGreaterThan(100)
  expect(found.filter((action) => ACTIONS[action] === undefined)).toEqual([])
  expect(Object.keys(ACTIONS).filter((action) => !found.includes(action))).toEqual([])
})

test("each command named here is in the help", async () => {
  const text = await commandText()
  const commands = Object.values(ACTIONS).filter(
    (answer) => !answer.startsWith(PERSON) && !answer.startsWith(APP),
  )
  const known = (command: string) => {
    const [group, verb] = command.split(" ")
    return text
      .split("\n")
      .some(
        (line) =>
          line.includes(`qualitylayer ${group}`) &&
          (verb === undefined || new RegExp(`(?<![\\w-])${verb}(?![\\w-])`).test(line)),
      )
  }
  expect([...new Set(commands)].filter((command) => !known(command))).toEqual([])
})
