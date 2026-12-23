/**
 * The facts the backend shares with the website. They stand alone because the deployed backend pins this
 * file byte for byte (qualitylayer/scripts/backend-preparation): the website's words in product.ts can
 * change without it.
 */
export const SITE_URL = "https://qualitylayer.dev";
export const CONTACT_EMAIL = "hello@qualitylayer.dev";
