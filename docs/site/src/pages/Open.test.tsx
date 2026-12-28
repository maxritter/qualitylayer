
import { afterEach, describe, expect, it, vi } from "vitest";
import { openLinks } from "@/lib/open-link";

vi.mock("@vercel/analytics/react", () => ({ Analytics: () => <i>analytics</i> }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => <i>speed-insights</i> }));

afterEach(() => vi.unstubAllGlobals());

describe("the link a DM carries", () => {
  it("accepts nothing else: another place, a missing id, an extra segment, a path out of the folder, a long id", () => {
    for (const bad of [
      "/open/ask/..%2f/x",
      "/open/ask/../x",
      "/open/ask/t_9c2",
      "/open/team/t_9c2",
      "/open/task/t_9c2/7f3a",
      "/open/ask/t_9c2/7f3a?token=x",
      "/open/ask/%E0%A4%A/x",
      `/open/ask/${"a".repeat(81)}/x`,
      "/open/ask/t_9c2/a b",
      "/open",
    ]) {
      expect(openLinks(bad), bad).toBeNull();
    }
  });
});
