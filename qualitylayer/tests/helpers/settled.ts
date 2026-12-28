import type { Page } from "./chrome.ts"

/**
 * Waits until the task page's layout has stopped moving. The sidebar columns open and close with a
 * 200 ms grid-column transition, so a
 * slow runner that reads right after a click sees a half-open sidebar (25 to 180 px). Settled means the element kept its box for
 * `frames` animation frames in a row.
 */
export async function layoutSettled(page: Page, selector = ".tb-bars", frames = 12) {
  // A page that is still `hidden` runs no animation frames and its transitions do not advance.
  await page.waitFor("document.visibilityState === 'visible'")
  await page.waitFor(`new Promise(resolve => {
    const box = () => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) return '';
      const rect = node.getBoundingClientRect();
      const side = document.querySelector('.rs-side')?.getBoundingClientRect().width ?? 0;
      return [rect.x, rect.y, rect.width, rect.height, side, document.documentElement.scrollWidth].join(',');
    };
    let last = box(), steady = 0, ticks = 0;
    const tick = () => {
      const now = box();
      steady = now !== '' && now === last ? steady + 1 : 0;
      last = now;
      if (steady >= ${frames}) resolve(true);
      else if (++ticks > 600) resolve(false);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`)
}
