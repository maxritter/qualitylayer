import { CAPTURE_SCENES as cases, DESKTOP_ONLY_SCENES } from "../capture-scenes.mjs";

const task = "#/task/platform~demo";
export const desktopOnly = new Set(DESKTOP_ONLY_SCENES);
export const desktopWidth = 1280;
export const newTaskRequest = "Email Finance when an account switches its billing mode";
export const artifactFeedback = "Show who switched this account last, right under the button.";
export const TOUR_WINDOW = { width: 1280, height: 780.75 };
const RAIL_STEPS = ["Plan", "Implement", "Verify"];

export const STORY = {
  plan: ["plan-decide", task, { run: true }],
  hero: ["plan-decide", task, { run: true }],
  implement: ["now", task, { run: true }],
  verify: ["verify", task, { run: true }],
  "verify-checking": ["verify-checking", task, { run: true }],
  "pull-request": ["pr-merged", task, { run: true }],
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
  // Standard's Factory Studio: its blueprint beside the Config, every stage's controls.
  factories: ["plan-approve", "#/factories/ql/standard"],
};

export function storyUrl(scene, phone = false) {
  if (scene === "chat") return "?chat=running" + task;
  const [moment, hash, { run = false, session, app = false } = {}] = STORY[scene === "artifact" && !phone ? "artifacts-open" : scene];
  return "?moment=" + moment + "&story" + (run ? "&run=plan-ready" : "") + (session ? "&gallery=" + session : "") + (app ? "&in=app" : "") + hash;
}

export const ELEMENT_CROPS = {
  question: { find: (page) => page.getByTestId("focus-card").first(), bottom: 16 },
  "code-health": { find: (page) => page.locator('details[data-fold="Checks"]').first(), bottom: 0 },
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

export const conversationText = {
  discuss: "The first question is yours to decide",
  research: "The request id survives retries",
  plan: "The Plan counts each request once at the gateway",
  hero: "The Plan counts each request once at the gateway",
  terminal: "You chose A: keep serving",
  outline: "The first slices meter one request end to end",
  implement: "T15 is done",
  verify: "The change is ready for your review",
  "verify-checking": "the independent review is reading point",
  review: "The change is ready for code review and approval",
  "pull-request": "Pull request #412 is merged",
};

export const desktopHeights = {
  board: 824, discuss: 780, research: 780, plan: 960, outline: 780, implement: 780, verify: 780, review: 780,
  "review-approved": 780, "pull-request": 780, team: 960, artifact: 920, "artifacts-open": 920,
  "implement-start": 780, chat: 780, memory: 1080, "new-task": 780, automations: 820,
  "code-health": 1200, question: 1400, "verify-review": 780, factories: 860,
};

const turn = (page) => page.locator("#conversation-view .cv-turn").last();
export const TOUR_TARGETS = {
  discuss: { question: (page) => page.getByTestId("focus-card").first().getByRole("heading", { level: 3 }).first(), choice: (page) => page.getByTestId("focus-choice").first(), diagram: (page) => page.getByTestId("mermaid").first(), choose: (page) => page.getByTestId("focus-card").getByRole("button", { name: "Choose this", exact: true }).first(), turn },
  research: { question: (page) => page.getByTestId("focus-card").first().getByRole("heading", { level: 3 }).first(), choice: (page) => page.getByTestId("focus-choice").first(), diagram: (page) => page.getByTestId("mermaid").first(), choose: (page) => page.getByTestId("focus-card").getByRole("button", { name: "Choose this", exact: true }).first(), turn },
  plan: { choice: (page) => page.getByTestId("focus-card").first().locator(".cl-row").first(), diagram: (page) => page.getByTestId("mermaid").first(), choose: (page) => page.getByTestId("focus-card").getByRole("button", { name: "Choose this", exact: true }).first() },
  outline: { slices: (page) => page.getByTestId("slices"), scenario: (page) => page.getByTestId("scenarios").getByTestId("numbered-row").first(), turn },
  implement: { slice: (page) => page.locator('[data-testid="slice"][data-status="run"]').first(), task: (page) => page.locator('[data-testid="slice"][data-status="run"] .sp-task-row[aria-expanded="true"]').first(), testFirst: (page) => page.locator('[data-testid="slice"][data-status="run"]').getByRole("button", { name: "Test first", exact: true }).first(), turn },
  verify: { facts: (page) => page.getByTestId("fact-row").first(), review: (page) => page.getByTestId("review-code-row").first(), approve: (page) => page.getByRole("button", { name: "Approve", exact: true }).first(), pullRequest: (page) => page.getByTestId("read-pull-request").first(), turn },
  review: { proof: (page) => page.getByRole("region", { name: "Acceptance test" }).getByTestId("numbered-row").first(), output: (page) => page.getByTestId("acceptance-output").first(), approve: (page) => page.getByRole("button", { name: "Approve", exact: true }).first(), turn },
  "review-approved": { landing: (page) => page.getByTestId("landing-card").first(), pr: (page) => page.getByRole("button", { name: "Open a pull request", exact: true }).first() },
  "pull-request": { merged: (page) => page.getByTestId("pull-request-top").first(), card: (page) => page.getByTestId("pull-request-card").first(), turn },
};

export async function measureTour(page, scene) {
  const round = (box) => [box.x, box.y, box.width, box.height].map((v) => Math.round(v * 10) / 10);
  const rail = {};
  for (const name of RAIL_STEPS) {
    const tab = page.getByTestId("task-view").locator("button.q-tab:visible", { hasText: new RegExp(`^${name}`) }).first();
    const box = await tab.boundingBox();
    if (!box) throw new Error(`${scene}: the step rail's ${name} has no bounds`);
    rail[name.toLowerCase()] = round(box);
  }
  const targets = {};
  for (const [name, find] of Object.entries(TOUR_TARGETS[scene])) {
    const box = await find(page).boundingBox();
    if (!box || box.width < 4 || box.height < 4) throw new Error(`${scene}: the tour's ${name} is not on the page`);
    if (box.y < 0 || box.y + box.height > TOUR_WINDOW.height + 1) {
      throw new Error(`${scene}: the tour's ${name} lies outside the tour's ${TOUR_WINDOW.height} px window: ${JSON.stringify(round(box))}`);
    }
    targets[name] = round(box);
  }
  return { rail, targets };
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
