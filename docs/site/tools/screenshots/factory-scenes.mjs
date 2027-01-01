/**
 * The walkthrough's first scenes, done for real in the demo's App: the Payments factory in Split, two lines
 * typed at the end of its factory.yaml, Save, and New task on it. `?before` is the day before its first task.
 */
const CHECKS = "checks: [project-checks, betterleaks, opengrep]";
const REVIEWS = "reviewed_by: [code, second-opinion, security]";
/** The editor's first line while the last ones are written, the same in every picture. */
const TOP_LINE = 48;

const editor = (page) => page.getByLabel("factory.yaml editor");
const verifyCard = (page) => page.locator('[data-bp-node="verify"]');

/** The box of the editor's lines from the first to the last of `texts`, as wide as their longest one and half a character. */
const lines = (...texts) => (page) => ({
  boundingBox: () => editor(page).evaluate((area, wanted) => {
    const all = area.value.split("\n");
    const at = wanted.map((text) => all.findIndex((line) => line.includes(text)));
    if (at.includes(-1)) throw new Error("factory.yaml has no line " + wanted[at.indexOf(-1)]);
    const shown = all.slice(Math.min(...at), Math.max(...at) + 1);
    const style = getComputedStyle(area), pen = document.createElement("canvas").getContext("2d");
    pen.font = `${style.fontSize} ${style.fontFamily}`;
    const glyph = pen.measureText("0").width, indent = Math.min(...shown.map((line) => line.search(/\S/)));
    const box = area.getBoundingClientRect(), line = Number.parseFloat(style.lineHeight);
    return {
      x: box.x + Number.parseFloat(style.paddingLeft) + (indent - 0.5) * glyph,
      y: box.y + Number.parseFloat(style.paddingTop) + Math.min(...at) * line,
      width: (Math.max(...shown.map((one) => one.length)) - indent + 1) * glyph,
      height: shown.length * line,
    };
  }, texts),
});

/** Where the walkthrough looks on these pictures. */
export const FACTORY_TARGETS = {
  factory: {
    pane: (page) => page.getByTestId("factory-yaml-pane"),
    start: (page) => page.locator('[data-bp-node="__start__"]'),
    choice: lines("when: Small fix", "when: Everything else"),
    way: (page) => page.locator('.fac-bp-epill[title="Small fix"]'),
    other: (page) => page.locator('.fac-bp-epill[title="Everything else"]'),
    verify: verifyCard,
  },
  "factory-typed": {
    checks: lines(CHECKS), reviews: lines(REVIEWS),
    save: (page) => page.getByRole("button", { name: "Save", exact: true }),
  },
  "factory-saved": {
    grown: (page) => verifyCard(page).getByText("3 checks, 3 reviews", { exact: true }),
    "new-task": (page) => page.getByTestId("factory-start"),
  },
  "factory-task": {
    factory: (page) => page.getByTestId("new-task").getByRole("combobox").filter({ hasText: "Payments" }),
    start: (page) => page.getByTestId("new-task").getByRole("button", { name: "Start planning", exact: true }),
  },
};

const settle = (page) => page.locator(".fac-yaml-editor").evaluate((element, first) => {
  const gutter = element.querySelector(".fac-yaml-gutter");
  const top = gutter.children[first - 1].offsetTop - gutter.children[0].offsetTop;
  element.scrollTo({ top, behavior: "instant" });
  if (Math.abs(element.scrollTop - top) > 1) throw new Error("factory.yaml does not scroll to line " + first);
}, TOP_LINE);

async function openSplit(page) {
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await verifyCard(page).waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector(".fac-yaml-textarea")?.value.includes("reviewed_by") === false);
}

/** Verify is picked in the drawing, and empty lines stand where the two will be typed. */
async function emptyLines(page) {
  await openSplit(page);
  await verifyCard(page).click();
  await editor(page).press("Meta+ArrowDown");
  await editor(page).pressSequentially("\n".repeat(6));
}

async function typed(page) {
  await emptyLines(page);
  for (let i = 0; i < 6; i++) await editor(page).press("Backspace");
  await editor(page).pressSequentially(`        ${CHECKS}\n        ${REVIEWS}` + "\n".repeat(5));
}

async function saved(page) {
  await typed(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await FACTORY_TARGETS["factory-saved"].grown(page).waitFor({ state: "visible" });
}

async function newTask(page) {
  await saved(page);
  await settle(page);
  await FACTORY_TARGETS["factory-saved"]["new-task"](page).click();
  const dialog = page.getByTestId("new-task");
  await dialog.getByTestId("new-task-field").fill("No double charges when the bank does not answer");
  await FACTORY_TARGETS["factory-task"].factory(page).waitFor({ state: "visible" });
}

const bottom = (act) => async (page) => { await act(page); await settle(page); };

export const FACTORY_SCENES = {
  factory: openSplit,
  "factory-lines": bottom(emptyLines),
  "factory-typed": bottom(typed),
  "factory-saved": bottom(saved),
  "factory-task": newTask,
};
