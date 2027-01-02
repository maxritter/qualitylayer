import { artifactFeedback, codeButton, newTaskRequest } from "./config.mjs";
import { FACTORY_SCENES } from "./factory-scenes.mjs";
import { positionInScroller } from "./layout.mjs";

async function openCode(page) {
  await codeButton(page).click();
  await page.getByTestId("review-workspace").waitFor({ state: "visible" });
  const diff = page.getByRole("region", { name: "Diff", exact: true });
  await diff.waitFor({ state: "visible" });
  await diff.getByRole("status").waitFor({ state: "hidden", timeout: 15000 });
}

const INITIAL_HANDLERS = {
  chat: async (page) => {
    await page.getByTestId("chat-page").waitFor({ state: "visible" });
    await page.getByRole("radio", { name: "Conversation", exact: true }).click();
    await page.locator("#conversation-view").waitFor({ state: "visible" });
  },
};

const READY_HANDLERS = {
  ...FACTORY_SCENES,
  memory: async (page, phone) => {
    const heading = page.getByRole("heading", { name: "Memory", exact: true });
    await heading.waitFor({ state: "visible" });
    if (phone) await positionInScroller(heading, 40);
  },
  artifact: async (page, phone) => {
    if (!phone) return undefined;
    const frame = page.frameLocator('[data-testid="artifact-page-frame"]');
    await frame.getByText(/Only asks, never charges/).first().waitFor({ state: "visible" });
    await page.getByTestId("sidebar-button").click();
    await page.getByRole("tab", { name: /conversation$/i }).last().click();
    const card = page.getByTestId("artifact-agent-card");
    await card.waitFor({ state: "visible" });
    await card.getByRole("textbox").first().fill(artifactFeedback);
    return "artifact-conversation";
  },
  artifacts: async (page) => {
    await page.getByTestId("artifacts-page").waitFor({ state: "visible" });
    await page.getByRole("button", { name: /^Preview Support admin/ }).first().click();
    await page.getByTestId("library-preview-frame").waitFor({ state: "visible" });
    await page.getByTestId("library-preview-frame").frameLocator("iframe").getByText(/Only asks, never charges/).first().waitFor({ state: "visible" });
  },
  "artifacts-open": async (page) => {
    await page.getByTestId("artifact-header").waitFor({ state: "visible" });
    await page.frameLocator('[data-testid="artifact-page-frame"]').getByText("How a payment travels", { exact: true }).waitFor({ state: "visible" });
  },
  board: async (page, phone) => {
    const idea = page.getByRole("button", { name: /Export a month of invoices at once/ });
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
    const checks = page.getByTestId("step-part").first();
    await checks.getByText("Security scans", { exact: true }).waitFor({ state: "visible" });
    await positionInScroller(checks, 40);
  },
  "second-opinion": async (page) => {
    await page.getByTestId("doc-reader").getByText("4 findings · 3 taken · 1 kept", { exact: true }).waitFor({ state: "visible" });
  },
  question: async (page) => {
    const card = page.getByTestId("focus-card").first();
    await card.waitFor({ state: "visible" });
    await card.getByText(/^The bank gives no answer\. When may we charge again\??$/).waitFor({ state: "visible" });
    await page.getByTestId("mermaid").first().locator(".mermaid-body svg").waitFor({ state: "visible", timeout: 20000 });
    await positionInScroller(card, 40);
  },
  factories: async (page) => {
    const studio = page.getByTestId("factory-studio-page");
    await studio.waitFor({ state: "visible" });
    await studio.getByTestId("factory-panel").getByText("Session", { exact: true }).waitFor({ state: "visible" });
    await studio.getByText("Final approval", { exact: true }).first().waitFor({ state: "visible" });
  },
  "implement-code": openCode,
  "verify-review": async (page) => {
    await openCode(page);
    // The file with the person's comment on a line.
    await page.getByTestId("review-workspace").locator('.rw-row[data-path$="services/payments/src/charge.ts"] .rw-file-go').first().click();
    const thread = page.getByTestId("comment-thread").first();
    await thread.waitFor({ state: "visible" });
    await thread.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  },
};

export async function prepareSceneBeforeRoot(page, scene) {
  await INITIAL_HANDLERS[scene]?.(page);
}

export async function prepareSceneAfterRoot(page, scene, phone) {
  const sidebarContext = await READY_HANDLERS[scene]?.(page, phone);
  if (!phone && (scene === "artifact" || scene === "artifacts-open")) {
    const heading = page.frameLocator('[data-testid="artifact-page-frame"]').getByText("How a payment travels", { exact: true });
    await heading.waitFor({ state: "visible" });
    const [box, canvas] = await Promise.all([heading.boundingBox(), page.getByTestId("artifact-canvas").boundingBox()]);
    if (!box || !canvas) throw new Error("The artifact diagram has no visible bounds");
    await page.getByTestId("artifact-canvas").evaluate((element, by) => element.scrollBy({ top: by, behavior: "instant" }), box.y - canvas.y - 24);
  }
  return sidebarContext;
}
