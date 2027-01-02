import { CAPTURE_SCENES as cases, DESKTOP_ONLY_SCENES } from "../capture-scenes.mjs";
import { FACTORY_SCENES, FACTORY_TARGETS } from "./factory-scenes.mjs";

const task = "#/task/platform~demo";
export const desktopOnly = new Set(DESKTOP_ONLY_SCENES);
export const desktopWidth = 1280;
export const newTaskRequest = "Tell support when an order has waited for the bank for an hour";
export const artifactFeedback = "Show when support last asked the bank, right under the button.";
export const TOUR_WINDOW = { width: 1280, height: 780.75 };

/** The Payments factory on the day before its first task. */
const factoryScene = ["plan-approve", "#/factories/platform/payments", { before: true }];

export const STORY = {
  ...Object.fromEntries(Object.keys(FACTORY_SCENES).map((scene) => [scene, factoryScene])),
  // The drawn Plan ready to approve; the hero is the same page with the whole App around it.
  plan: ["plan-approve", task, { run: true }],
  hero: ["plan-approve", task, { run: true }],
  "plan-screen": ["plan-approve", task, { run: true }],
  implement: ["now", task, { run: true }],
  "implement-code": ["now", task, { run: true }],
  verify: ["verify", task, { run: true }],
  "verify-screen": ["verify", task, { run: true }],
  approved: ["verify", task, { run: true }],
  "verify-checking": ["verify-checking", task, { run: true }],
  // Open, not merged: the last list stands on the page only until the merge.
  "pull-request": ["pr-open", task, { run: true }],
  artifact: ["plan-approve", "#/artifact/platform/.qualitylayer%2Fartifacts%2Fsupport-admin%2Forder-payments.html"],
  home: ["plan-approve", "#/"],
  board: ["plan-approve", "#/board/pay"],
  setup: ["plan-approve", "#/settings/workflow", { app: true }],
  memory: ["plan-approve", "#/settings/memory"],
  artifacts: ["plan-approve", "#/artifacts"],
  "artifacts-open": ["plan-approve", "#/artifact/platform/.qualitylayer%2Fartifacts%2Fplatform-backend%2Findex.html"],
  "new-task": ["plan-approve", "#/"],
  automations: ["plan-approve", "#/settings/webhooks"],
  // Verify with its checks, for the docs.
  "code-health": ["verify-checking", task],
  // What the other vendor's model found in the finished change, and what became of it.
  "second-opinion": ["verify", task + "/reviews%2Fverify.md"],
  question: ["plan-decide", task],
  "verify-review": ["verify", task],
  // Standard's Factory Studio: its blueprint beside the panel, every stage's controls.
  factories: ["plan-approve", "#/factories/ql/standard"],
  // A schedule of a factory: its switch, when it comes next and Run now.
  "factory-triggers": ["plan-approve", "#/factories/pr-watcher?project=pay&tab=automations"],
};

export function storyUrl(scene, phone = false) {
  if (scene === "chat") return "?chat=running" + task;
  const [moment, hash, { run = false, before = false, session, app = false } = {}] = STORY[scene === "artifact" && !phone ? "artifacts-open" : scene];
  return "?moment=" + moment + "&story" + (before ? "&before" : "") + (run ? "&run=plan-ready" : "") + (session ? "&gallery=" + session : "") + (app ? "&in=app" : "") + hash;
}

export const ELEMENT_CROPS = {
  question: { find: (page) => page.getByTestId("focus-card").first(), margin: 16 },
  "code-health": { find: (page) => page.getByTestId("step-part").first(), margin: 16 },
  // From the review's title to its last finding.
  "second-opinion": {
    find: (page) => page.getByTestId("doc-reader").getByRole("heading", { level: 1 }),
    to: (page) => page.getByTestId("doc-reader").getByRole("list"),
    margin: 20,
  },
};

function boxFitsViewport(box, view, margin) {
  const fitsX = box.x >= margin && box.x + box.width <= view.width - margin;
  const fitsY = box.y >= margin && box.y + box.height <= view.height - margin;
  return fitsX && fitsY;
}

/** The element, or everything from it to the end of `to`, with an even margin. */
export async function elementClip(page, scene) {
  const { find, to = find, margin } = ELEMENT_CROPS[scene];
  const [box, last] = await Promise.all([find(page).boundingBox(), to(page).boundingBox()]);
  if (!box || !last) throw new Error(scene + ": the element to capture is not on the page");
  const whole = { x: box.x, y: box.y, width: last.x + last.width - box.x, height: last.y + last.height - box.y };
  if (!boxFitsViewport(whole, page.viewportSize(), margin)) {
    throw new Error(scene + ": the complete element and its margin do not fit the capture: " + JSON.stringify(whole));
  }
  return { x: Math.floor(whole.x - margin), y: Math.floor(whole.y - margin), width: Math.ceil(whole.width + margin * 2), height: Math.floor(whole.height + margin * 2) };
}

/** Words of the agent's answer, so a picture never shows a conversation that is still loading. */
const PLAN_SAID = "The cause is our own retry";
const RESULT_SAID = "All seven results are proven";
export const conversationText = {
  plan: PLAN_SAID,
  hero: PLAN_SAID,
  "plan-screen": PLAN_SAID,
  implement: "The test for the early message fails as expected",
  verify: RESULT_SAID,
  "verify-screen": RESULT_SAID,
  approved: RESULT_SAID,
  "verify-checking": "five of the seven results are shown",
  "pull-request": "Pull request #436 is open",
};

export const desktopHeights = {
  ...Object.fromEntries(Object.keys(FACTORY_SCENES).map((scene) => [scene, 780])),
  board: 824, plan: 960, "plan-screen": 780, implement: 780, "implement-code": 780, verify: 780, "verify-screen": 780,
  approved: 780, "verify-checking": 780, "pull-request": 780, artifact: 920, "artifacts-open": 920, chat: 780,
  memory: 1080, "new-task": 780, automations: 820, "code-health": 1200, "second-opinion": 780, question: 1400, "verify-review": 780, factories: 860,
};

/** The page the agent drew, inside its frame. */
export const drawnPage = (page) => page.getByTestId("stop-page").frameLocator("iframe").first();
export const codeButton = (page) => page.getByTestId("code-tab").first();
/** The step the agent works on, with what it does and said. */
export const stepInWork = (page) => page.getByTestId("build-now");
const approvePlan = (page) => page.getByRole("button", { name: "Approve Plan", exact: true }).first();
const approve = (page) => page.getByRole("button", { name: "Approve result", exact: true }).first();

/** What the walkthrough points at on each picture (src/lib/showcase.ts). */
export const TOUR_TARGETS = {
  ...FACTORY_TARGETS,
  plan: { diagram: (page) => drawnPage(page).locator("#bank .duo") },
  "plan-screen": { views: (page) => drawnPage(page).locator("#screen-order .head").getByRole("button", { name: "After", exact: true }).locator("xpath=.."), approve: approvePlan },
  implement: { item: stepInWork, code: codeButton },
  "implement-code": { diff: (page) => page.getByRole("region", { name: "Diff", exact: true }) },
  verify: { numbers: (page) => drawnPage(page).locator(".tiles") },
  "verify-screen": { shot: (page) => drawnPage(page).locator("#screen-order .shot:visible"), approve },
  "verify-checking": { security: (page) => page.getByTestId("stage-item").filter({ hasText: "Security review" }) },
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
