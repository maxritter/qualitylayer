import { conversationText, drawnPage } from "./config.mjs";

async function openConversationSidebar(page, scene) {
  const agent = page.getByRole("tab", { name: "Conversation", exact: true });
  if (!(await agent.isVisible())) await page.getByTestId("sidebar-button").click();
  await agent.click();
  const agentWindow = page.getByTestId("agent-window");
  await page.locator('[data-testid="agent-window"][data-view="conversation"]').waitFor({ state: "visible" });
  await agentWindow.locator("#conversation-view").getByText(conversationText[scene], { exact: false }).waitFor({ state: "visible" });
  const latest = agentWindow.getByRole("button", { name: "Jump to latest", exact: true });
  if (await latest.isVisible()) await latest.click();
  return "conversation";
}

async function verifyConversationComposer(page, scene) {
  const frame = await page.getByTestId("agent-window").boundingBox();
  const composer = await page.locator(".cv-compose").boundingBox();
  if (!frame || !composer || composer.y + composer.height > frame.y + frame.height + 1) {
    throw new Error(scene + ": conversation composer is clipped");
  }
  await page.getByRole("log", { name: "Claude Code conversation", exact: true }).evaluate((log) => log.scrollTo({ top: log.scrollHeight, behavior: "instant" }));
  await page.getByTestId("agent-window").getByRole("button", { name: "Jump to latest", exact: true }).waitFor({ state: "hidden" });
}

/** The drawn page has reported its length, so nothing below it moves any more. */
export async function pageDrawn(page) {
  await drawnPage(page).locator("h1").waitFor({ state: "visible", timeout: 15000 });
  const height = () => page.getByTestId("stop-page").evaluate((element) => element.getBoundingClientRect().height);
  for (let last = -1, now = await height(); now !== last || now < 1000; last = now, now = await height()) await page.waitForTimeout(250);
}

/** Scrolls the stage so that a part of the page, inside the frame or under it, starts `margin` px below its top. */
export async function scrollPageTo(page, target, margin) {
  const [box, view] = [await target.boundingBox(), await page.getByTestId("task-scroll").boundingBox()];
  if (!box || !view) throw new Error("The page's part has no bounds");
  await page.getByTestId("task-scroll").evaluate((element, by) => element.scrollBy({ top: by, behavior: "instant" }), box.y - view.y - margin);
}

const POST_HANDLERS = {
  // From the page's own title on: with Approve Plan above it, that is the picture. The hero shows the stage's header too.
  plan: async (page) => {
    await pageDrawn(page);
    await scrollPageTo(page, drawnPage(page).locator("h1"), 53);
  },
  hero: pageDrawn,
  verify: pageDrawn,
  "plan-screen": async (page) => {
    await pageDrawn(page);
    await scrollPageTo(page, drawnPage(page).locator("#screen-account h2"), 24);
  },
  "verify-proof": async (page) => {
    await pageDrawn(page);
    await page.getByTestId("stop-proof").scrollIntoViewIfNeeded();
    await page.getByTestId("task-scroll").evaluate((element) => element.scrollTo({ top: element.scrollHeight, behavior: "instant" }));
  },
  approved: async (page) => {
    await pageDrawn(page);
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    // The example holds one unsent comment on a line of code, and Approve asks about it first.
    const discard = page.getByRole("button", { name: "Discard notes and approve", exact: true });
    const create = page.getByTestId("open-create-pr-sheet");
    await discard.or(create).first().waitFor({ state: "visible" });
    if (await discard.isVisible()) await discard.click();
    await create.waitFor({ state: "visible" });
    await page.locator("[data-sonner-toast]").first().waitFor({ state: "detached", timeout: 15000 });
  },
  "pull-request": async (page) => {
    await page.getByTestId("pull-request-top").getByTestId("stage-item").first().waitFor({ state: "visible" });
    await pageDrawn(page);
  },
};

export async function finalizeScene(page, { scene, phone, sidebarContext }) {
  const context = !phone && conversationText[scene] ? await openConversationSidebar(page, scene) : sidebarContext;
  if (context === "conversation") await verifyConversationComposer(page, scene);
  await POST_HANDLERS[scene]?.(page);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  return context;
}
