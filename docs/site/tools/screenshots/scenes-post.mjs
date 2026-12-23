import { conversationText, TOUR_TARGETS } from "./config.mjs";
import { fitDesktopDiagram, fitPhonePlanDiagram, fitPhoneQuestion, fitQuestionCard, positionInScroller } from "./layout.mjs";

async function openConversationSidebar(page, scene) {
  const agent = page.getByRole("tab", { name: "Conversation", exact: true });
  if (!(await agent.isVisible())) await page.getByTestId("sidebar-button").click();
  await agent.click();
  await page.getByTestId("agent-window").waitFor({ state: "visible" });
  await page.locator('[data-testid="agent-window"][data-view="conversation"]').waitFor({ state: "visible" });
  await page.getByTestId("agent-window").locator("#conversation-view").getByText(conversationText[scene], { exact: false }).waitFor({ state: "visible" });
  const reads = page.getByTestId("agent-window").locator("#conversation-view").getByRole("button", { name: /^Read \d+ files/ });
  if (await reads.count()) await reads.first().click();
  const latest = page.getByTestId("agent-window").getByRole("button", { name: "Jump to latest", exact: true });
  if (await latest.isVisible()) await latest.click();
  return "conversation";
}

async function openFilesSidebar(page) {
  const filesTab = page.getByRole("tab", { name: /^Files/ });
  if (!(await filesTab.isVisible())) await page.getByTestId("sidebar-button").click();
  await filesTab.click();
  await page.getByTestId("files-tab").getByTestId("document-row").first().waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const view = document.querySelector('[data-testid="task-view"]');
    const tab = document.querySelector("#rs-tab-files");
    return view?.getAttribute("data-rail") === "open" && tab?.getAttribute("aria-selected") === "true" && parseFloat(getComputedStyle(view).gridTemplateColumns.split(" ").at(-1)) > 0;
  });
  return "files";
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

const POST_HANDLERS = {
  review: async (page, phone) => {
    await page.getByRole("heading", { name: "Review", exact: true, level: 1 }).waitFor({ state: "visible" });
    const proof = page.getByRole("region", { name: "Acceptance test" });
    await proof.getByTestId("acceptance-output").first().waitFor({ state: "visible", timeout: 15000 });
    if (!phone) await positionInScroller(proof, 20);
  },
  "review-code": async (page) => {
    await page.getByRole("button", { name: "Review the code", exact: true }).click();
    await page.getByTestId("review-workspace").waitFor({ state: "visible" });
    await page.getByRole("main", { name: "Diff", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("main", { name: "Diff", exact: true }).getByRole("status").waitFor({ state: "hidden", timeout: 15000 });
    return "code-review";
  },
  "review-approved": async (page) => {
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    const card = page.getByTestId("landing-card");
    await card.getByText("Not merged yet").waitFor({ state: "visible" });
    await page.locator("[data-sonner-toast]").first().waitFor({ state: "detached", timeout: 15000 });
    await card.evaluate((element) => {
      element.style.scrollMarginTop = "20px";
      element.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
    });
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  },
  "pull-request": async (page) => {
    const card = page.getByTestId("pull-request-top");
    await card.waitFor({ state: "visible" });
    await positionInScroller(card, 20);
  },
  outline: async (page, phone) => {
    if (phone) return;
    const slices = page.getByTestId("slices");
    await slices.waitFor({ state: "visible" });
    for (const open of await slices.locator('.ol-head[aria-expanded="true"]').all()) await open.click();
    await positionInScroller(slices, 54);
  },
  implement: async (page, phone) => {
    if (!phone) await positionInScroller(TOUR_TARGETS.implement.slice(page), 0);
  },
};

export async function finalizeScene(page, opts) {
  const { scene, theme, phone, agentCrop, desktopHeight, reviewOutput, rawOutput } = opts;
  let sidebarContext = opts.sidebarContext;
  if ((!phone || agentCrop) && conversationText[scene]) sidebarContext = await openConversationSidebar(page, scene);
  if (!phone && scene === "implement-start") sidebarContext = await openFilesSidebar(page);
  if (!phone && (scene === "plan" || scene === "hero" || scene === "research")) await fitDesktopDiagram(page, scene);
  if (scene === "terminal" && !phone) {
    await page.getByTestId("artifact-slot").first().frameLocator("iframe").getByText(/Every switch is audited/).first().waitFor({ state: "visible" });
  }
  if (sidebarContext === "conversation") await verifyConversationComposer(page, scene);
  const nextContext = await POST_HANDLERS[scene]?.(page, phone);
  if (nextContext) sidebarContext = nextContext;
  if (scene === "plan" && phone) await fitPhonePlanDiagram(page);
  if (!phone) await fitQuestionCard(page, { scene, theme, desktopHeight, reviewOutput, rawOutput });
  if (phone && (scene === "discuss" || scene === "research")) await fitPhoneQuestion(page);
  return sidebarContext;
}
