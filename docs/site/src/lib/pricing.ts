/**
 * What QualityLayer costs, for every page, comparison and search listing. Polar charges the same
 * amounts, so a price changes here and there together. The number is the same in euros and dollars.
 */
export const INDIVIDUAL = { once: 149, updates: 79, updateMonths: 12, computers: 5 } as const;
/** Per seat: the monthly charge and the yearly one. */
export const BUSINESS = { monthly: 29, yearly: 276 } as const;
export const TRIAL_DAYS = 14;
export const PRICE_CURRENCY = "EUR";

export const formatPrice = (amount: number): string =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: PRICE_CURRENCY, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);

/** The price in one line, for comparison tables. */
export const PRICE_SUMMARY = `${formatPrice(INDIVIDUAL.once)} once for one person, with a year of updates. Companies pay ${formatPrice(BUSINESS.monthly)} a seat a month. ${TRIAL_DAYS}-day trial. Source-available.`;
