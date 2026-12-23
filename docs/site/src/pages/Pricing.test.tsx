// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Pricing from "./Pricing";

const assign = vi.fn();
beforeEach(() => { vi.spyOn(window.location, "assign").mockImplementation(assign); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); assign.mockReset(); });

const answer = (body: unknown, status = 200) => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const sent = (fetch: ReturnType<typeof answer>) => JSON.parse(String(fetch.mock.calls[0][1]?.body));
const show = () => render(<HelmetProvider><MemoryRouter initialEntries={["/pricing"]}><Pricing /></MemoryRouter></HelmetProvider>);
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

it("asks for exactly the one-time licence and opens the checkout Polar returned", async () => {
  const fetch = answer({ url: "https://buy.polar.sh/fixture" });
  show();
  fireEvent.click(button("Buy for €149"));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://buy.polar.sh/fixture"));
  expect(sent(fetch)).toEqual({ action: "create-checkout", plan: "once" });
});

it("counts seats and the billing period into the total and the request", async () => {
  const fetch = answer({ url: "https://buy.polar.sh/fixture" });
  show();
  const business = within(screen.getByRole("article", { name: "Business" }));
  expect(button("Subscribe for €87 a month")).toBeTruthy();
  fireEvent.click(business.getByRole("button", { name: /Yearly/ }));
  fireEvent.click(business.getByRole("button", { name: "One seat more" }));
  expect(business.getByText("€23")).toBeTruthy();
  fireEvent.click(button("Subscribe for €1,104 a year"));
  await waitFor(() => expect(assign).toHaveBeenCalled());
  expect(sent(fetch)).toEqual({ action: "create-checkout", plan: "team-yearly", seats: 4 });
});

it.each([
  ["a refusal", { error: "Billing is unavailable. Please try again." }, 503, "Billing is unavailable. Please try again."],
  ["an address that is not https", { url: "http://buy.invalid/" }, 200, "The checkout is unavailable. Please try again."],
])("says why after %s and lets the person try again", async (_case, body, status, message) => {
  answer(body, status);
  show();
  fireEvent.click(button("Buy for €149"));
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(button("Buy for €149").disabled).toBe(false);
  expect(assign).not.toHaveBeenCalled();
});
