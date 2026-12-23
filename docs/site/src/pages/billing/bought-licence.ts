import type { BillingAccount } from "@/lib/billing";

type Licence = BillingAccount["licences"][number];
/** A licence bought once. Only its `updates` tell it apart: subscriptions have none. */
export type BoughtLicence = Licence & { updates: { until: string } };

export function boughtLicences(account: BillingAccount): BoughtLicence[] {
  return account.licences
    .filter((licence): licence is BoughtLicence => licence.status === "granted" && !!licence.updates);
}

/** The day updates end in UTC, as the App and the command line name it: the day never depends on where it is read. */
export const updatesDay = (until: string): string => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(until));

/** The billing address the App and its messages open to buy another year. */
export const wantsUpdates = (search: string): boolean => new URLSearchParams(search).get("add") === "updates";
