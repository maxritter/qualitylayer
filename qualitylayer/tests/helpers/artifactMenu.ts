import { PAGE_WAIT_FACTOR, type Page } from "./chrome.ts"

/** Picks an item of the artifact's ⋯ menu; inside a task the menu holds the task's items too. */
export async function artifactMenu(page: Page, item: string) {
  const trigger = '[data-testid="artifact-actions"], [data-testid="task-more"]'
  if (
    await page.evaluate<boolean>(
      `document.querySelector(${JSON.stringify(trigger)})?.getAttribute('aria-expanded') !== 'true'`,
    )
  )
    await page.click(trigger)
  // The menu mounts a frame after the click: its items are waited for, then read.
  await page.waitFor(
    `[...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].some(el => el.textContent.trim().startsWith(${JSON.stringify(item)}))`,
  )
  const { selector, role } = await page.evaluate<{
    selector: string
    role: string | null
  }>(`(() => {
    const items = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')];
    const node = items.find(el => el.textContent.trim().startsWith(${JSON.stringify(item)}));
    if (!node) throw new Error('Artifact menu item missing: ' + ${JSON.stringify(item)});
    // The item is marked itself: a position among its siblings named a separator instead whenever
    // the item sat in a group inside the menu (the Windows nightly clicked a 1px line three times).
    for (const old of document.querySelectorAll('[data-test-menu-pick]')) old.removeAttribute('data-test-menu-pick');
    node.setAttribute('data-test-menu-pick', '1');
    return { selector: '[data-test-menu-pick="1"]', role: node.getAttribute('role') };
  })()`)
  await page.click(selector)
  // An item that took the click closes its menu (a radio item keeps it open by design). On the Windows
  // nightly the menu stayed open after the click on its item (the click came while the popup was still
  // settling, and the Compare screen never drew), in three first attempts and then on both attempts
  // of one run: a person clicks again, and then presses the item itself, which needs no place to land.
  if (role !== "menuitem") return
  const closes = () =>
    page.waitFor(`!document.querySelector('[role="menu"]')`, 3_000 * PAGE_WAIT_FACTOR).then(
      () => true,
      () => false,
    )
  if (await closes()) return
  await page.click(selector)
  if (await closes()) return
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`)
  if (await closes()) return
  const where = await page.evaluate<string>(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return 'the item is gone';
    const r = node.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return JSON.stringify({ item: [r.x, r.y, r.width, r.height], atItsCentre: top ? top.tagName + ' ' + (top.getAttribute('role') ?? '') + ' ' + top.textContent.slice(0, 40) : null, menus: document.querySelectorAll('[role="menu"]').length });
  })()`)
  throw new Error(`The artifact menu stayed open after three clicks on "${item}": ${where}`)
}
