import { CAPTURE_SCENES as cases, DESKTOP_ONLY_SCENES } from "../capture-scenes.mjs";

const task = "#/task/platform~demo";
export const desktopOnly = new Set(DESKTOP_ONLY_SCENES);
export const desktopWidth = 1280;
export const newTaskRequest = "Email Finance when an account switches its billing mode";
export const artifactFeedback = "Show who switched this account last, right under the button.";
export const TOUR_WINDOW = { width: 1280, height: 780.75 };

export const STORY = {
  // The drawn Plan ready to approve; the hero is the same page with the whole App around it.
  plan: ["plan-approve", task, { run: true }],
  hero: ["plan-approve", task, { run: true }],
  "plan-screen": ["plan-approve", task, { run: true }],
  implement: ["now", task, { run: true }],
  "implement-code": ["now", task, { run: true }],
  verify: ["verify", task, { run: true }],
  "verify-proof": ["verify", task, { run: true }],
  approved: ["verify", task, { run: true }],
  "verify-checking": ["verify-checking", task, { run: true }],
  // Open, not merged: the last list stands on the page only until the merge.
  "pull-request": ["pr-open", task, { run: true }],
  artifact: ["plan-approve", "#/artifact/platform/.qualitylayer%2Fartifacts%2Fbilling-admin%2Fbilling-mode.html"],
  home: ["plan-approve", "#/"],
  board: ["plan-approve", "#/board/pay"],
  setup: ["plan-approve", "#/settings/workflow", { app: true }],
  memory: ["plan-approve", "#/settings/memory"],
  artifacts: ["plan-approve", "#/artifacts"],
  "artifacts-open": ["plan-approve", "#/artifact/platform/.qualitylayer%2Fartifacts%2Fplatform-backend%2Findex.html"],
  "new-task": ["plan-approve", "#/"],
  automations: ["plan-approve", "#/settings/webhooks"],
  "code-health": ["verify", task],
  question: ["plan-decide", task],
  "verify-review": ["verify", task],
  // Standard's Factory Studio: its blueprint beside the panel, every stage's controls.
  factories: ["plan-approve", "#/factories/ql/standard"],
};

export function storyUrl(scene, phone = false) {
  if (scene === "chat") return "?chat=running" + task;
  const [moment, hash, { run = false, session, app = false } = {}] = STORY[scene === "artifact" && !phone ? "artifacts-open" : scene];
  return "?moment=" + moment + "&story" + (run ? "&run=plan-ready" : "") + (session ? "&gallery=" + session : "") + (app ? "&in=app" : "") + hash;
}

export const ELEMENT_CROPS = {
  question: { find: (page) => page.getByTestId("focus-card").first(), bottom: 16 },
  "code-health": { find: (page) => page.getByTestId("stop-checks").first(), bottom: 16 },
};

function boxFitsViewport(box, view, bottom) {
  if (!box) return false;
  const fitsX = box.x >= 16 && box.x + box.width <= view.width - 16;
  const fitsY = box.y >= 16 && box.y + box.height <= view.height - bottom;
  return fitsX && fitsY;
}

export async function elementClip(page, scene) {
  const { find, bottom } = ELEMENT_CROPS[scene];
  const box = await find(page).boundingBox();
  const view = page.viewportSize();
  if (!boxFitsViewport(box, view, bottom)) {
    throw new Error(scene + ": the complete element and its margin do not fit the capture: " + JSON.stringify(box));
  }
  return { x: Math.floor(box.x - 16), y: Math.floor(box.y - 16), width: Math.ceil(box.width + 32), height: Math.floor(box.height + 16 + bottom) };
}

/** Words of the agent's answer, so a picture never shows a conversation that is still loading. */
const PLAN_SAID = "The Plan is one page: what changes";
const RESULT_SAID = "All six results are proven";
export const conversationText = {
  plan: PLAN_SAID,
  hero: PLAN_SAID,
  "plan-screen": PLAN_SAID,
  implement: "The usage API now returns each account's use",
  verify: RESULT_SAID,
  "verify-proof": RESULT_SAID,
  approved: RESULT_SAID,
  "verify-checking": "Three of the six results are proven",
  "pull-request": "Pull request #412 is open",
};

export const desktopHeights = {
  board: 824, plan: 960, "plan-screen": 780, implement: 780, "implement-code": 780, verify: 780, "verify-proof": 780,
  approved: 780, "verify-checking": 780, "pull-request": 780, artifact: 920, "artifacts-open": 920, chat: 780,
  memory: 1080, "new-task": 780, automations: 820, "code-health": 1200, question: 1400, "verify-review": 780, factories: 860,
};

/** The page the agent drew, inside its frame. */
export const drawnPage = (page) => page.getByTestId("stop-page").frameLocator("iframe").first();
export const codeButton = (page) => page.getByTestId("code-tab").first();
/** The task the agent works on: the only one with its details open. */
export const stepInWork = (page) => page.locator("[data-task-id]").filter({ has: page.getByTestId("task-detail") }).first();
const approvePlan = (page) => page.getByRole("button", { name: "Approve Plan", exact: true }).first();
const approve = (page) => page.getByRole("button", { name: "Approve result", exact: true }).first();

/** What the walkthrough points at on each picture (src/lib/showcase.ts). */
export const TOUR_TARGETS = {
  plan: { title: (page) => drawnPage(page).locator("#top h1"), lead: (page) => drawnPage(page).locator("#top p").first() },
  "plan-screen": { views: (page) => drawnPage(page).locator("#screen-account .head").getByRole("button", { name: "After", exact: true }).locator("xpath=.."), approve: approvePlan },
  implement: { item: stepInWork, code: codeButton },
  "implement-code": { diff: (page) => page.getByRole("region", { name: "Diff", exact: true }) },
  verify: { facts: (page) => page.getByTestId("task-facts").locator("button[data-fact]:visible").first() },
  "verify-proof": { proof: (page) => page.getByTestId("proof-rows").first(), approve },
  approved: { create: (page) => page.getByTestId("open-create-pr-sheet").first() },
  "pull-request": { list: (page) => page.getByTestId("pull-request-top").getByTestId("stage-list").first() },
};

export async function measureTour(page, scene) {
  const round = (box) => [box.x, box.y, box.width, box.height].map((v) => Math.round(v * 10) / 10);
  const targets = {};
  for (const [name, find] of Object.entries(TOUR_TARGETS[scene])) {
    const box = await find(page).boundingBox();
    if (!box || box.width < 4 || box.height < 4) throw new Error(`${scene}: the tour's ${name} is not on the page`);
    if (box.y < 0 || box.y + box.height > TOUR_WINDOW.height + 1) {
      throw new Error(`${scene}: the tour's ${name} lies outside the tour's ${TOUR_WINDOW.height} px window: ${JSON.stringify(round(box))}`);
    }
    targets[name] = round(box);
  }
  return { targets };
}

export function parseScreenshotArgs(args) {
  const value = (name) => {
    const at = args.indexOf(name);
    if (at < 0) return undefined;
    const v = args[at + 1];
    if (!v || v.startsWith("--")) throw new Error(name + " needs a value");
    return v;
  };
  const selected = value("--only")?.split(",") ?? cases;
  if (selected.some((scene) => !cases.includes(scene))) throw new Error("Unknown screenshot scene");
  const reviewOutput = value("--output-dir");
  const desktopOverride = value("--desktop-height");
  const heightNum = Number(desktopOverride);
  if (desktopOverride && (!Number.isInteger(heightNum) || heightNum < 500 || heightNum > 1600)) {
    throw new Error("--desktop-height must be 500–1600");
  }
  if (desktopOverride && !reviewOutput) {
    throw new Error("Custom height requires --output-dir; published screenshots use each scene’s reviewed framing");
  }
  const base = value("--base-url");
  if (base && !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(base)) {
    throw new Error("Use a loopback source demo, not a real account");
  }
  return { selected, reviewOutput, desktopCaptureOnly: args.includes("--desktop-only"), desktopOverride, base };
}
