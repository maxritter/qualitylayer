// What the App needs of a page's diagrams before it reads the page: whether there can be one. The HTML
// parser stays out of here.

const HOLDS = /<(?:pre|div)\b[^>]*\bmermaid\b/i

/** Whether a page can hold a diagram that is not drawn yet; cheap, for the many that hold none. */
export const mayHoldDiagram = (html: string): boolean => HOLDS.test(html)
