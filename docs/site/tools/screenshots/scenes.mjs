import { artifactFeedback, newTaskRequest } from "./config.mjs";
import { positionInScroller } from "./layout.mjs";

const INITIAL_HANDLERS = {
  terminal: async (page) => {
    const reveal = page.getByRole("button", { name: /^Show Files and Feedback/ });
    if (await reveal.isVisible()) await reveal.click();
    await page.getByRole("tab", { name: "Conversation", exact: true }).click();
    await page.getByTestId("agent-window").waitFor({ state: "visible" });
    await page.getByRole("tab", { name: "Conversation", exact: true }).waitFor({ state: "visible" });
    await page.locator('[data-testid="agent-window"][data-view="conversation"]').waitFor({ state: "visible" });
  },
  "implement-start": async (page) => {
    const card = page.getByTestId("implement-start");
    await card.waitFor({ state: "visible" });
    await card.locator("section.q-start-context").waitFor({ state: "visible" });
    await card.getByRole("button", { name: "Start the build", exact: true }).waitFor({ state: "visible" });
  },
  chat: async (page) => {
    await page.getByTestId("chat-page").waitFor({ state: "visible" });
    await page.getByRole("radio", { name: "Conversation", exact: true }).click();
    await page.locator("#conversation-view").waitFor({ state: "visible" });
  },
};

const READY_HANDLERS = {
  discuss: async (page) => {
    await page.getByTestId("batch-strip-item").nth(2).click();
    await page.getByTestId("focus-card").getByText(/^Late events older than seven days/).waitFor({ state: "visible" });
  },
  memory: async (page, phone) => {
    const heading = page.getByRole("heading", { name: "Memory", exact: true });
    await heading.waitFor({ state: "visible" });
    if (phone) await positionInScroller(heading, 40);
  },
  artifact: async (page, phone) => {
    if (!phone) return undefined;
    const frame = page.frameLocator('[data-testid="artifact-page-frame"]');
    await frame.getByText(/Every switch is audited/).first().waitFor({ state: "visible" });
    await page.getByTestId("sidebar-button").click();
    await page.getByRole("tab", { name: "Conversation", exact: true }).last().click();
    const card = page.getByTestId("artifact-agent-card");
    await card.waitFor({ state: "visible" });
    await card.getByRole("textbox").first().fill(artifactFeedback);
    return "artifact-conversation";
  },
  team: async (page, phone) => {
    if (phone) await page.getByRole("button", { name: "Menu" }).first().click();
    await page.getByTestId("sidebar").getByRole("button", { name: /^Team/ }).click();
    if (phone) await page.keyboard.press("Escape");
    await page.locator(".q-team-space").waitFor({ state: "visible" });
    await page.getByTestId("mermaid").first().locator(".mermaid-body svg").waitFor({ state: "visible", timeout: 20000 });
  },
  artifacts: async (page) => {
    await page.getByTestId("artifacts-page").waitFor({ state: "visible" });
    await page.getByRole("button", { name: /^Preview Billing admin/ }).first().click();
    await page.getByTestId("library-preview-frame").waitFor({ state: "visible" });
    await page.getByTestId("library-preview-frame").frameLocator("iframe").getByText(/Every switch is audited/).first().waitFor({ state: "visible" });
  },
  "artifacts-open": async (page, phone) => {
    await page.getByTestId("artifact-header").waitFor({ state: "visible" });
    await page.frameLocator('[data-testid="artifact-page-frame"]').getByText("How a request travels", { exact: true }).waitFor({ state: "visible" });
    if (phone) {
      await page.getByRole("button", { name: "More view options", exact: true }).click();
      await page.getByRole("menuitemradio", { name: "Phone", exact: true }).click();
      await page.keyboard.press("Escape");
      await page.getByTestId("artifact-canvas").evaluate((element) => element.scrollTo({ left: 0, top: 0, behavior: "instant" }));
    }
  },
  board: async (page, phone) => {
    const idea = page.getByText("Export a month of invoices at once", { exact: true });
    await idea.waitFor({ state: "visible" });
    if (phone) {
      await idea.click();
      await page.getByRole("dialog").getByRole("textbox", { name: "Outcome" }).waitFor({ state: "visible" });
    }
  },
  home: async (page) => {
    await page.getByTestId("needs-you").waitFor({ state: "visible" });
  },
  "new-task": async (page) => {
    await page.getByTestId("needs-you").waitFor({ state: "visible" });
    await page.getByTestId("new-task-button").click();
    await page.getByText("Feature or bug fix", { exact: true }).click();
    const dialog = page.getByTestId("new-task");
    await dialog.waitFor({ state: "visible" });
    await dialog.getByTestId("new-task-field").fill(newTaskRequest);
    await dialog.getByText("Choose a project folder", { exact: true }).click();
    await page.getByRole("option", { name: /^acme\/platform/ }).first().click();
    await dialog.getByRole("button", { name: "Start planning", exact: true }).waitFor({ state: "visible" });
    if (await dialog.getByRole("button", { name: "Start planning", exact: true }).isDisabled()) {
      throw new Error("new-task: the request and project did not enable Start planning");
    }
  },
  automations: async (page) => {
    await page.getByRole("heading", { name: "Webhooks", exact: true }).waitFor({ state: "visible" });
  },
  "code-health": async (page) => {
    const checks = page.locator('details[data-fold="Checks"]').first();
    await checks.locator("summary").first().click();
    await checks.getByText("Security scans", { exact: true }).waitFor({ state: "visible" });
    await positionInScroller(checks, 40);
  },
  question: async (page) => {
    const card = page.getByTestId("focus-card").first();
    await card.waitFor({ state: "visible" });
    await card.getByText(/^What happens when a customer reaches their limit\??$/).waitFor({ state: "visible" });
    await page.getByTestId("mermaid").first().locator(".mermaid-body svg").waitFor({ state: "visible", timeout: 20000 });
    await positionInScroller(card, 40);
  },
  factories: async (page) => {
    const studio = page.getByTestId("factory-studio-page");
    await studio.waitFor({ state: "visible" });
    await studio.getByTestId("standard-config").getByText("Session mode", { exact: true }).waitFor({ state: "visible" });
    await studio.getByText("Final approval", { exact: true }).first().waitFor({ state: "visible" });
  },
  "verify-review": async (page) => {
    await page.getByRole("button", { name: "Review the code", exact: true }).click();
    await page.getByTestId("review-workspace").waitFor({ state: "visible" });
    await page.getByRole("main", { name: "Diff", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("main", { name: "Diff", exact: true }).getByRole("status").waitFor({ state: "hidden", timeout: 15000 });
  },
};

export async function prepareSceneBeforeRoot(page, scene) {
  await INITIAL_HANDLERS[scene]?.(page);
}

export async function prepareSceneAfterRoot(page, scene, phone) {
  const sidebarContext = await READY_HANDLERS[scene]?.(page, phone);
  if (!phone && (scene === "artifact" || scene === "artifacts-open")) {
    const heading = page.frameLocator('[data-testid="artifact-page-frame"]').getByText("How a request travels", { exact: true });
    await heading.waitFor({ state: "visible" });
    const [box, canvas] = await Promise.all([heading.boundingBox(), page.getByTestId("artifact-canvas").boundingBox()]);
    if (!box || !canvas) throw new Error("The artifact diagram has no visible bounds");
    await page.getByTestId("artifact-canvas").evaluate((element, by) => element.scrollBy({ top: by, behavior: "instant" }), box.y - canvas.y - 24);
  }
  return sidebarContext;
}
