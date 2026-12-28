/**
 * What Polar sells. `solo` is the Individual subscription of version 15: its subscribers keep it, nobody
 * can buy it any more. `individual` is the licence bought once and its further years of updates.
 * An id that is no UUID stops the checkout, the release preflight and the deploy script.
 */
export const QUALITYLAYER_PRODUCTS = {
  solo: { monthly: "2c32ada8-ffa7-410f-8d7c-b3ffaf36300c", yearly: "9e437386-31a9-4020-9f12-40dbdfc1a3c6" },
  team: { monthly: "61672e6f-ac7e-4164-b7ef-a78ae70fe0d0", yearly: "b162c66c-df70-4800-b896-9983bbd48c8c" },
  individual: { once: "bc1b7b2a-f19c-494d-b8f9-14e55c7c9552", updates: "b283476b-da00-4af7-99f1-e9115a9b6e87" },
} as const;

/** The licence-key benefit of `individual.once` alone: it tells a bought key from a subscription's. */
export const INDIVIDUAL_BENEFIT_ID: string = "bc83e24e-459a-4d5a-9a3a-f71ae488d8e9";

export const isPolarId = (id: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
