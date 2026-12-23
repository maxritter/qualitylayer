// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { BillingAccount } from "@/lib/billing";
import Billing from "./Billing";
import { updatesDay } from "./billing/bought-licence";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const NONE: BillingAccount = { email: "buyer@example.invalid", subscriptions: [], paymentMethods: [], invoices: [], licences: [], seats: [] };
const until = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const bought = (date: string) => ({ ...NONE, licences: [{ id: "l1", key: "QL-FIXTURE", label: "Individual", status: "granted", limit: 5, machines: [], updates: { until: date } }] });
const subscribed: BillingAccount = {
  ...NONE,
  subscriptions: [{ id: "s1", productId: "p1", name: "QualityLayer Individual", amount: 1900, currency: "eur", interval: "month", status: "active", periodEnd: until(10), canceled: false, pauseScheduled: false, seats: null, legacy: false, options: [], pending: null }],
};

/** Signed out until `verify-code`, when `signedIn` is false. */
function open(account: BillingAccount, path = "/billing", signedIn = true) {
  const actions: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (!init?.body) return signedIn ? Response.json(account) : Response.json({ error: "Sign in" }, { status: 401 });
    const body = JSON.parse(String(init.body));
    actions.push(body);
    if (body.action === "request-code") return Response.json({ challenge: "c" });
    if (body.action === "verify-code") signedIn = true;
    return Response.json({ url: "https://buy.polar.sh/fixture" });
  }));
  render(<HelmetProvider><MemoryRouter initialEntries={[path]}><Billing /></MemoryRouter></HelmetProvider>);
  return actions;
}
const ADD = "Add a year of updates for €79";

it("shows a buyer until when updates come and sells another year, without speaking of a subscription", async () => {
  const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
  const date = until(100);
  const actions = open(bought(date));
  expect((await screen.findByText(/Updates until/)).parentElement?.textContent).toBe(`Updates until${updatesDay(date)}`);
  expect(screen.queryByText(/subscription/i)).toBeNull();
  expect(screen.queryByRole("heading", { name: "Payment method" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: ADD }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://buy.polar.sh/fixture"));
  expect(actions).toEqual([{ action: "create-checkout", plan: "updates" }]);
});

it("names both currencies, and the same last day of updates wherever it is read", async () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    open(bought("2099-01-01T01:00:00.000Z"));
    expect((await screen.findByText(/Updates until/)).parentElement?.textContent).toContain("Jan 1, 2099");
    expect(screen.getByRole("button", { name: ADD })).toBeTruthy();
    expect(screen.getByText(/same number in US dollars/)).toBeTruthy();
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

it("says that updates ended and that the version keeps working", async () => {
  open(bought(until(-3)));
  expect(await screen.findByText(/Updates ended on/)).toBeTruthy();
  expect(screen.getByText(/keeps working/)).toBeTruthy();
});

it("keeps the wish to add a year through sign-in", async () => {
  open(bought(until(100)), "/billing?add=updates", false);
  await screen.findByRole("heading", { name: "Add a year of updates" });
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "buyer@example.invalid" } });
  fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
  fireEvent.change(await screen.findByLabelText("Sign-in code"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const add = await screen.findByRole("button", { name: ADD });
  await waitFor(() => expect(document.activeElement).toBe(add));
});

it("leaves a subscriber's page as it was and explains why there is no year to add", async () => {
  open(subscribed, "/billing?add=updates");
  await screen.findByRole("heading", { name: "QualityLayer Individual" });
  expect(screen.getByRole("heading", { name: "Payment method" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("A subscription already includes updates.");
  expect(screen.queryByRole("button", { name: ADD })).toBeNull();
});

it("a buyer whose licence was refunded reads of their invoices, not that nothing was bought", async () => {
  open({ ...NONE, invoices: [{ id: "o1", number: "TEST-1", date: until(-5), amount: 14900, currency: "eur", receiptAvailable: true }] });
  expect(await screen.findByRole("heading", { name: "No active licence" })).toBeTruthy();
  expect(screen.queryByText("Nothing bought yet")).toBeNull();
  expect(screen.getByText("TEST-1")).toBeTruthy();
  cleanup();
  open(NONE);
  expect(await screen.findByRole("heading", { name: "Nothing bought yet" })).toBeTruthy();
});
