import { renderToStaticMarkup } from "react-dom/server";
import { HelmetProvider } from "react-helmet-async";
import { StaticRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import SEO from "./SEO";

describe("page component metadata", () => {
  it("keeps HTML and script-closing text inside valid, inert JSON-LD", () => {
    const data = { "@type": "Thing", name: '</script><script>alert("unexpected")</script><b>& text' };
    const html = renderToStaticMarkup(<HelmetProvider><StaticRouter location="/"><SEO structuredData={data} /></StaticRouter></HelmetProvider>);
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script[^>]*>/gi)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0][1]).toContain('type="application/ld+json"');
    expect(scripts[0][2]).not.toContain("<");
    expect(JSON.parse(scripts[0][2])).toEqual(data);
  });
});
