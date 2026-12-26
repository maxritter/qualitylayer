import { Fragment, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { byCode } from "@ql/core/code-order";
import { scrollStop } from "@ql/ui/components/ui/scroll-stop";
import Page from "@/components/Page";
import SEO from "@/components/SEO";
import { AGENT_TOOLS, COMPARISONS, ROUNDUP_FAQS, ROUNDUP_PATH, SPEC_TOOLS, type Comparison, type ComparisonSource } from "@/lib/comparisons";
import { PRICE_SUMMARY, TRIAL_DAYS } from "@/lib/pricing";
import { SITE_URL } from "@/lib/product";
import { pageMetadata } from "@/lib/seo";
import { faqStructuredData } from "@/lib/structured-data";
import "@/styles/comparisons.css";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
};
/** The earliest and the latest date these comparisons were checked. */
const span = (comparisons: Comparison[]) => {
  const dates = comparisons.map((c) => c.checked).sort(byCode);
  return { from: dates[0], checked: dates.at(-1)! };
};

function Sources({ sources, checked, from }: { sources: ComparisonSource[]; checked: string; from?: string }) {
  return (
    <section className="cp-sources" aria-labelledby="sources">
      <h2 id="sources">Sources, checked {MONTHS[Number(checked.slice(5, 7)) - 1]} {checked.slice(0, 4)}</h2>
      <p>{from !== undefined && from !== checked ? <>Checked between {longDate(from)} and <time dateTime={checked}>{longDate(checked)}</time></> : <>Checked on <time dateTime={checked}>{longDate(checked)}</time></>}. This compares public documentation; it is not a hands-on benchmark. QualityLayer's claims follow its <a href="/docs/steps/plan">Plan</a>, <a href="/docs/steps/implement">Implement</a>, <a href="/docs/steps/verify">Verify</a> and <a href="/docs/steps/pull-request">pull request</a> guides.</p>
      <ol>
        {sources.map(({ label, url }, index) => <li key={url} id={`source-${index + 1}`}><a href={url}>{label}</a></li>)}
      </ol>
    </section>
  );
}

/** Every comparison as a card: the tool, what it is best for and the link. */
function ComparisonCards({ current }: { current?: string }) {
  return (
    <ul className="cp-cards">
      {COMPARISONS.filter(({ slug }) => slug !== current).map(({ slug, name, bestFor }) => (
        <li key={slug}>
          <Link to={`/compare/${slug}`}>
            <span className="cp-card-name">QualityLayer vs {name}</span>
            <span className="cp-card-fit">{bestFor}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const QUALITYLAYER_ROW = {
  bestFor: "Reading one page before the build and one with the proof after it",
  plansWith: "One drawn page: what changes, the screens before and after, and how it will be proven",
  runsIn: "Claude Code, Codex, Cursor, Grok, Antigravity, Pi, Oh My Pi, OpenCode and GitHub Copilot, with the App",
};

/** One row per tool, QualityLayer first, the same three questions for each. */
function Glance({ tools, label }: { tools: Comparison[]; label: string }) {
  return (
    <section className="cp-table-scroll" ref={scrollStop} aria-label={label}>
      <table className="cp-glance">
        <thead><tr><th scope="col">Tool</th><th scope="col">Consider it for</th><th scope="col">Plans with</th><th scope="col">Runs in</th></tr></thead>
        <tbody>
          <tr className="cp-ours"><th scope="row">QualityLayer</th><td>{QUALITYLAYER_ROW.bestFor}</td><td>{QUALITYLAYER_ROW.plansWith}</td><td>{QUALITYLAYER_ROW.runsIn}</td></tr>
          {tools.map(({ slug, name, bestFor, plansWith, runsIn }) => (
            <tr key={slug}><th scope="row"><Link to={`/compare/${slug}`} aria-label={`QualityLayer vs ${name}`}>{name}</Link></th><td>{bestFor}</td><td>{plansWith}</td><td>{runsIn}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The two products a head-to-head page compares, for search engines. */
function comparedProducts(c: Comparison) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `QualityLayer vs ${c.name}`,
    itemListElement: [
      { "@type": "ListItem", position: 1, item: { "@type": "SoftwareApplication", name: "QualityLayer", url: SITE_URL, applicationCategory: "DeveloperApplication" } },
      { "@type": "ListItem", position: 2, item: { "@type": "SoftwareApplication", name: c.name, url: c.sources[0].url, applicationCategory: "DeveloperApplication" } },
    ],
  };
}

/** Every comparison the hub lists, in its order. */
const comparisonList = {
  "@context": "https://schema.org",
  "@type": "ItemList",
  name: "QualityLayer comparisons",
  itemListElement: COMPARISONS.map(({ slug, name }, index) => ({
    "@type": "ListItem", position: index + 1, name: `QualityLayer vs ${name}`, url: `${SITE_URL}/compare/${slug}`,
  })),
};

/** What QualityLayer carries from the approved Plan to the merged pull request, said once per page. */
function ProofAndReview() {
  return (
    <section className="cp-proof" aria-labelledby="proof">
      <h2 id="proof">How QualityLayer carries proof into review</h2>
      <ul>
        <li><b>Before code</b><span>You read one page and approve it: what changes, what stays, and how it will be proven. You can <a href="/docs/artifacts#share">share it as a link</a> first.</span></li>
        <li><b>After the build</b><span><a href="/docs/steps/verify">Verify</a> records output, screenshots or files for each outcome. You then read <a href="/docs/steps/verify#items">one page with the result</a>, with the code beside it. It names every check that failed or did not run. An agent that did not write the code checks the change, unless it is small and routine or you turn that review off.</span></li>
        <li><b>Until it merges</b><span>With GitHub's <code>gh</code> CLI, QualityLayer <a href="/docs/steps/pull-request">follows PR checks and reviews</a>. You control the merge.</span></li>
      </ul>
    </section>
  );
}

function Frame({ title, lead, sources, checked, from, children, faq = false, data = [] }: {
  title: string;
  lead: string;
  sources: ComparisonSource[];
  checked: string;
  from?: string;
  /** Structured data this page adds: what it compares, or the comparisons it lists. */
  data?: Record<string, unknown>[];
  children: ReactNode;
  faq?: boolean;
}) {
  const { pathname } = useLocation();
  const metadata = pageMetadata(pathname);
  const breadcrumbs = [{ name: "Home", path: "/" }, { name: "Compare", path: "/compare" }];
  if (pathname !== "/compare") breadcrumbs.push({ name: title, path: pathname });
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": `${metadata.canonicalUrl}#webpage`,
      url: metadata.canonicalUrl,
      name: metadata.title,
      description: metadata.description,
      inLanguage: "en",
      lastReviewed: checked,
      dateModified: checked,
      publisher: { "@type": "Organization", name: "QualityLayer", url: SITE_URL },
      citation: sources.map(({ url }) => url),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: breadcrumbs.map(({ name, path }, index) => ({
        "@type": "ListItem", position: index + 1, name, item: `${SITE_URL}${path}`,
      })),
    },
    ...(faq ? [faqStructuredData(ROUNDUP_FAQS)] : []),
    ...data,
  ];
  return (
    <>
      <SEO structuredData={structuredData} />
      <Page className="cp-page">
        <article className="w7-wrap cp-article">
          <nav aria-label="Breadcrumb" className="cp-breadcrumb">
            <ol>{breadcrumbs.map(({ name, path }, index) => <li key={path}>{index === breadcrumbs.length - 1 ? <span aria-current="page">{name}</span> : <Link to={path}>{name}</Link>}</li>)}</ol>
          </nav>
          <header className="cp-header">
            <h1>{title}</h1>
            <p className="w7-lead">{lead}</p>
          </header>
          {children}
          <Sources sources={sources} checked={checked} {...(from !== undefined ? { from } : {})} />
        </article>
      </Page>
    </>
  );
}

function HeadToHead({ comparison: c }: { comparison: Comparison }) {
  return (
    <Frame title={`QualityLayer vs ${c.name}`} lead={c.lead} sources={c.sources} checked={c.checked} data={[comparedProducts(c)]}>
      <section aria-labelledby="workflow">
        <h2 id="workflow">At a glance</h2>
        <section className="cp-table-scroll" ref={scrollStop} aria-label={`${c.name} and QualityLayer workflow table`}>
          <table>
            <thead><tr><th scope="col">Your task</th><th scope="col">QualityLayer</th><th scope="col">{c.name}</th></tr></thead>
            <tbody>
              <tr><th scope="row">Consider it for</th><td>{QUALITYLAYER_ROW.bestFor}</td><td>{c.bestFor}</td></tr>
              {c.rows.map(({ topic, qualitylayer, other, source }) => (
                <tr key={topic}><th scope="row">{topic}</th><td>{qualitylayer}</td><td>{other} <a href={`#source-${source}`}>[{source}]</a></td></tr>
              ))}
              <tr><th scope="row">Runs in</th><td>{QUALITYLAYER_ROW.runsIn}</td><td>{c.runsIn} <a href={`#source-${c.runsInSource ?? c.sources.length}`}>[{c.runsInSource ?? c.sources.length}]</a></td></tr>
            </tbody>
          </table>
        </section>
        <p className="cp-note">{c.agents}</p>
      </section>
      <section aria-labelledby="choose">
        <h2 id="choose">Which fits your work?</h2>
        <div className="cp-choose">
          <div>
            <h3>Where {c.name} is strong</h3>
            <p>{c.strengths}{(c.strengthsSources ?? [1]).map((n) => <Fragment key={n}>{" "}<a href={`#source-${n}`}>[{n}]</a></Fragment>)}</p>
            <p>{c.chooseOther}</p>
          </div>
          <div className="cp-ours">
            <h3>Where QualityLayer fits</h3>
            <p>{c.chooseQualityLayer}</p>
            <p className="cp-cta"><Link to="/download">Download the App</Link><Link to="/pricing">See pricing</Link></p>
          </div>
        </div>
      </section>
      <ProofAndReview />
      <section aria-labelledby="related">
        <h2 id="related">Other comparisons</h2>
        <ComparisonCards current={c.slug} />
        <p className="cp-more"><Link to="/compare">All comparisons</Link><Link to={ROUNDUP_PATH}>Spec-driven development tools by use case</Link></p>
      </section>
    </Frame>
  );
}

function CompareIndex() {
  return (
    <Frame title="Compare QualityLayer" lead="How QualityLayer differs from spec-driven tools, plan modes and coding agents, from their public documentation." sources={COMPARISONS.map((c) => c.sources.at(-1)!)} {...span(COMPARISONS)} data={[comparisonList]}>
      <section aria-labelledby="glance">
        <h2 id="glance">At a glance</h2>
        <p>Pick a tool to see it side by side with QualityLayer.</p>
        <h3>Spec-driven tools and plan modes</h3>
        <Glance tools={SPEC_TOOLS} label="Spec-driven development tools at a glance" />
        <h3>Coding agents and agent managers</h3>
        <Glance tools={AGENT_TOOLS} label="Coding agents and agent managers at a glance" />
        <p className="cp-more"><Link to={ROUNDUP_PATH}>Spec-driven development tools by use case</Link><a href="/docs/steps/verify">How Verify works</a></p>
      </section>
      <ProofAndReview />
    </Frame>
  );
}

/** A tool's price and licence row with its source, or, for a built-in plan mode, the agent it is part of. */
function priceCell(rows: Comparison["rows"], sources: ComparisonSource[], runsIn: string) {
  const price = rows.find(({ topic }) => topic.startsWith("Price"));
  if (!price) return `Part of ${runsIn}, at no extra cost.`;
  return <>{price.other} <a href={sources[price.source - 1].url}>Source</a></>;
}

function Roundup() {
  const sources = SPEC_TOOLS.flatMap((c) => c.sources);
  return (
    <Frame title="Best spec-driven development tools for your workflow" lead={`Find the structure you need for specs, agent coordination or review. Compare QualityLayer with ${SPEC_TOOLS.length} alternatives through their public documentation.`} sources={sources} {...span(SPEC_TOOLS)} faq>
      <section aria-labelledby="criteria">
        <h2 id="criteria">How to choose</h2>
        <p>Try each tool on the same change. Compare where it keeps the spec, which agent builds it, who checks the result and how it records blocked checks.</p>
        <p>This guide uses the public docs linked below, without scores or a performance ranking.</p>
      </section>
      <section aria-labelledby="tools">
        <h2 id="tools">Tools by use case</h2>
        <section className="cp-table-scroll" ref={scrollStop} aria-label="Spec-driven development tools by use case">
          <table>
            <caption>A starting point for evaluating your own workflow</caption>
            <thead><tr><th scope="col">Tool</th><th scope="col">Consider it for</th><th scope="col">What the docs describe</th><th scope="col">Price and licence</th></tr></thead>
            <tbody>
              {SPEC_TOOLS.map(({ slug, name, bestFor, plansWith, sources, rows, runsIn }) => <tr key={slug}><th scope="row"><Link to={`/compare/${slug}`}>{name}</Link></th><td>{bestFor}</td><td>Plans with: {plansWith}. <a href={sources[0].url}>Docs</a></td><td>{priceCell(rows, sources, runsIn)}</td></tr>)}
              <tr><th scope="row"><Link to="/">QualityLayer</Link></th><td>One page to read before the build, and one with the proof after it</td><td>Approve the Plan page, let agents build and check it, then approve the result page with the code beside it. <a href="/docs/steps/verify">Docs</a></td><td>{PRICE_SUMMARY} <Link to="/pricing">Pricing</Link></td></tr>
            </tbody>
          </table>
        </section>
      </section>
      <section aria-labelledby="agent-fit">
        <h2 id="agent-fit">Keeping Claude Code or Codex</h2>
        <p>QualityLayer, <a href="https://github.com/humanlayer/skills#rpi">HumanLayer's RPI skills</a>, <a href="https://github.github.io/spec-kit/integrations/index.html">Spec Kit</a> and <a href="https://openspec.dev/docs/supported-tools">OpenSpec</a> all support Claude Code and Codex.</p>
        <p><a href="https://kiro.dev/docs/specs/">Kiro's docs</a> describe specs across its own IDE, CLI and web surfaces. Consider Kiro if you want that integrated environment; compare the other options if you want a process in your existing agent session.</p>
      </section>
      <section aria-labelledby="verify-code">
        <h2 id="verify-code">How to verify AI generated code</h2>
        <p>Turn acceptance criteria into observable behavior. Run the relevant tests, types, lint and build, then exercise those behaviors in the program.</p>
        <p>Save the evidence, including failed and blocked checks. Consider whether the reviewer wrote the code and whether the risk needs a second reviewer.</p>
        <p>The tools overlap here too. <a href="https://github.github.io/spec-kit/reference/agentic-sdd.html">Spec Kit has convergence checks</a>; <a href="https://openspec.dev/docs/skills#openspec-verify-change">OpenSpec has optional verification</a>; <a href="https://kiro.dev/docs/specs/correctness/">Kiro documents property-based testing in its IDE</a>. Compare the evidence and approval process around those checks.</p>
      </section>
      <ProofAndReview />
      <section aria-labelledby="questions">
        <h2 id="questions">Common questions</h2>
        {ROUNDUP_FAQS.map(({ question, answer }) => <div key={question}><h3>{question}</h3><p>{answer}</p></div>)}
      </section>
      <section aria-labelledby="next">
        <h2 id="next">Evaluate it on a real change</h2>
        <p>Use a task with a testable outcome and an edge case. Compare how much you understand before implementation and what you can verify afterward.</p>
        <p><Link to="/compare">Read the detailed comparisons</Link>, including coding agents such as Cline, Aider and Devin, explore <a href="/docs/steps/plan">Plan</a> and <a href="/docs/steps/verify">Verify</a>, or <Link to="/download">try QualityLayer for {TRIAL_DAYS} days</Link>. <Link to="/pricing">See pricing</Link>.</p>
      </section>
    </Frame>
  );
}

export default function Compare() {
  const { pathname } = useLocation();
  if (pathname === ROUNDUP_PATH) return <Roundup />;
  const comparison = COMPARISONS.find(({ slug }) => pathname === `/compare/${slug}`);
  return comparison ? <HeadToHead comparison={comparison} /> : <CompareIndex />;
}
