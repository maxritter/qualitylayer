const LIST_STEP: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** Arrow keys step through a list (down and right forward, up and left back, wrapping); Home and End jump to its ends. */
export function listTarget(key: string, i: number, count: number): number | undefined {
  if (key in LIST_STEP) return (i + LIST_STEP[key] + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}
