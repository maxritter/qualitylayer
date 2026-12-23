// The App Model's shared page frame: the head, parts and folds that the shell, Settings, Chat and the Existing plan pages draw with.
// A stage's page is the Workflow model's (qualitylayer/artifacts/app/workflow/*.html); here QL.StepPages stands in for it.
(function () {
  const QL = (window.QL = window.QL || {});
  const { Icon, fmt } = QL;
  const clock = (ms) => fmt.clock(ms);
  /** A closed or archived task is read-only: its pages say so in one line. */
  const asOf = (app) => (app.v.stage === "shipped" || app.s.archived ? "As of " + clock(QL.data.T0) + " · read only" + (app.s.archived ? " · archived" : " · the pull request is merged") : null);

  /** The person's cards come first on a page. */
  function Move({ children }) {
    const kids = React.Children.toArray(children).filter(Boolean);
    return kids.length ? <section className="sp-move" id="sp-move" aria-label="Your move">{kids}</section> : null;
  }
  function Gist({ app, title, meta, read, state, quote, label, summary, bullets, facts, id }) {
    const BlkC = QL.Blk;
    const note = asOf(app);
    return (
      <header className="sp-head">
        <div className="sp-titlerow"><h1>{title}</h1></div>
        {state ? (
          <ul className="sp-statechips" aria-label="State">
            {state.map(([icon, text, tip, work]) => <li key={icon} className={work ? "work" : undefined} title={tip}><Icon name={icon} size={14} />{text}</li>)}
          </ul>
        ) : null}
        {meta ? (
          <div className="sp-metarow">
            <div className="sp-meta">{meta}{QL.whereOf && QL.STEPS.indexOf(app.v.stage) >= QL.STEPS.indexOf(app.s.route.step || "plan") ? (() => { const w = QL.whereOf(app, app.s.route.step || "plan"); return <span className="sp-ran" role="img" aria-label={w.label} title={w.label}><Icon name={w.icon} size={13} /></span>; })() : null}</div>
            {read ? <span className="sp-read" title={"About " + read + " to read"}><Icon name="clock" size={12} />{read}</span> : null}
          </div>
        ) : null}
        {note ? <div className="sp-asof"><Icon name="lock" size={12} />{note}</div> : null}
        {quote ? (
          <details className="sp-quote">
            <summary><Icon name="chevron-right" size={12} /><span>{quote}</span></summary>
            <p>{quote}</p>
          </details>
        ) : null}
        {summary ? (
          <div className={"sp-sum" + (label ? " labelled" : "")}>
            {label ? <span className="sp-lbl">{label}</span> : null}
            <BlkC app={app} id={id || "sum-" + app.s.route.step}>
              <p>{summary}</p>
              {bullets && bullets.length ? <ul className="sp-bul">{bullets.map((b, i) => <li key={i}>{b}</li>)}</ul> : null}
            </BlkC>
          </div>
        ) : null}
        {facts && facts.length ? (
          <ul className="sp-facts" aria-label="Counts">
            {facts.slice(0, 5).map(([v, l, o], i) => (
              <li key={i} title={o && o.tip}>{o && o.icon ? <Icon name={o.icon} size={14} /> : null}<b>{v}</b>{l ? <span>{l}</span> : null}</li>
            ))}
          </ul>
        ) : null}
      </header>
    );
  }
  function Part({ title, id, n, children }) {
    return (
      <section className="sp-part" aria-label={title} id={id} data-screen-label={title} tabIndex={-1}>
        <h2>{title}{n != null ? <span className="n">{n}</span> : null}</h2>
        {children}
      </section>
    );
  }
  /** A fold is its heading, a count and the takeaway on one line; it opens inline. The id sits on the summary so a jump opens it. */
  function SFold({ id, title, n, line, open, children }) {
    return (
      <details className="sp-fold" open={open || undefined}>
        <summary id={id} tabIndex={-1}>
          <Icon name="chevron-right" size={13} />
          <b>{title}</b>
          {n != null && n !== "" ? <span className="n">{n}</span> : null}
          {line ? <span className="sp-fl" title={typeof line === "string" ? line : undefined}>{line}</span> : null}
        </summary>
        <div className="sp-fb">{children}</div>
      </details>
    );
  }
  const Lines = ({ rows }) => <ul className="sp-lines">{rows.map((r, i) => <li key={i}>{r}</li>)}</ul>;
  /** The page: the person's cards first, then the head, then the rest. */
  function Page({ step, children }) {
    const flatten = (items) => React.Children.toArray(items).flatMap((node) => (React.isValidElement(node) && node.type === React.Fragment ? flatten(node.props.children) : [node]));
    const nodes = flatten(children);
    const move = (node) => React.isValidElement(node) && (node.type === Move || node.props["aria-label"] === "Your turn");
    const head = (node) => React.isValidElement(node) && node.type === Gist;
    return <div className="sp-page" data-step={step}>{nodes.filter(move)}{nodes.filter(head)}{nodes.filter((node) => !move(node) && !head(node))}</div>;
  }

  /**
   * A step's page in this model: one line, and a link to the Workflow model page that draws it. A task has three steps
   * (Plan, Implement, Verify); the model's finer moments open the page of the step they belong to: questions and
   * research are Plan, the cards Implement, the person's review Verify. Verify has two bodies: the list while agents
   * check, the result page once it is yours.
   */
  const THREE = { discuss: "plan", research: "plan", plan: "plan", outline: "implement", implement: "implement", verify: "verify", review: "verify" };
  const PAGE = { plan: ["Plan", "plan"], implement: ["Implement", "implement"], verify: ["Verify", "implement"], review: ["Verify", "verify"] };
  const Elsewhere = (moment) => function StepElsewhere({ app }) {
    const step = THREE[moment];
    const [title, page] = PAGE[moment === "review" ? "review" : step];
    return (
      <Page step={step}>
        <Gist app={app} title={title} meta={moment === "review" ? "The result page · drawn in the Workflow model" : step === "verify" ? "The list while agents check · drawn in the Workflow model" : "Drawn in the Workflow model"} />
        <p className="sp-prose"><a className="lnk" href={"../workflow/" + page + ".html"} target="_blank" rel="noreferrer">Open the {title} page</a></p>
      </Page>
    );
  };
  // Keyed by the model's moment ids (QL.STEPS); each opens the page of its step.
  QL.StepPages = Object.fromEntries(Object.keys(THREE).map((moment) => [moment, Elsewhere(moment)]));
  // The review-files proposal keeps its own Review body (review-files.jsx).
  const Placeholder = QL.StepPages.review;
  QL.StepPages.review = (props) => (window.QL_REVIEW_FILES_PROPOSAL && QL.ReviewFilesReview ? <QL.ReviewFilesReview {...props} /> : <Placeholder {...props} />);
  QL.StepPageParts = { Page, Move, Gist, Part, SFold, Lines };
})();
