import type { Faq } from "./content";
import { BUSINESS, INDIVIDUAL, PRICE_CURRENCY } from "./pricing";
import { AUTHOR_NAME, AUTHOR_URL, FACTORY_LICENSE_URL, FACTORY_URL, GITHUB_URL, LICENSE_URL, SHARE_DESCRIPTION, SITE_URL } from "./product";

const PLANS_URL = `${SITE_URL}/pricing#plans`;

/** A seat's charge for one billing period ("P1M" or "P1Y"). */
const seat = (price: number, billingDuration: string) => ({
  "@type": "UnitPriceSpecification", price: String(price), priceCurrency: PRICE_CURRENCY, billingDuration, unitText: "seat",
});

const OFFERS = [
  { "@type": "Offer", name: "Individual", description: "Bought once by one person, with a year of updates", price: String(INDIVIDUAL.once), priceCurrency: PRICE_CURRENCY, url: PLANS_URL },
  { "@type": "Offer", name: "Business, monthly", price: String(BUSINESS.monthly), priceCurrency: PRICE_CURRENCY, priceSpecification: seat(BUSINESS.monthly, "P1M"), url: PLANS_URL },
  { "@type": "Offer", name: "Business, yearly", price: String(BUSINESS.yearly), priceCurrency: PRICE_CURRENCY, priceSpecification: seat(BUSINESS.yearly, "P1Y"), url: PLANS_URL },
];

export const SOFTWARE_APPLICATION = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "@id": `${SITE_URL}/#software`,
  name: "QualityLayer",
  description: SHARE_DESCRIPTION,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "macOS, Linux, Windows",
  author: { "@type": "Person", name: AUTHOR_NAME, url: AUTHOR_URL },
  url: `${SITE_URL}/`,
  image: `${SITE_URL}/og.png`,
  offers: OFFERS,
  license: LICENSE_URL,
  sameAs: [GITHUB_URL],
};

/** The open part: the blueprints and building blocks in factory/. */
export const FACTORY_SOURCE_CODE = {
  "@context": "https://schema.org",
  "@type": "SoftwareSourceCode",
  name: "QualityLayer factories and building blocks",
  codeRepository: FACTORY_URL,
  license: FACTORY_LICENSE_URL,
  programmingLanguage: "YAML",
  targetProduct: { "@id": SOFTWARE_APPLICATION["@id"] },
};

export function faqStructuredData(faqs: Faq[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };
}

