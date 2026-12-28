// Three small App surfaces that no larger model page draws, one gallery each (their .html pages call these):
// the server-down line (Trouble.tsx), the read-only answer control of a task whose agent runs in the terminal
// (OutsideDecide.tsx) and the Add as a page dialog (artifact/AddPageDialog.tsx). Texts are the App's; names and
// paths are illustrative.
(function () {
  const QL = (window.QL = window.QL || {});
  const { useState } = React;
  const { Mark, Btn, Icon } = QL;

  function useTheme() {
    const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    React.useEffect(() => {
      const viewer = (event) => { if (event.detail?.theme) setTheme(event.detail.theme); };
      window.addEventListener("ql:artifact-mode", viewer);
      return () => window.removeEventListener("ql:artifact-mode", viewer);
    }, []);
    return theme;
  }

  function Gallery({ title, lead, points, children }) {
    const theme = useTheme();
    return <div className="sf-page" data-theme={theme}>
      <header className="sf-intro">
        <h1>{title}</h1>
        <p>{lead}</p>
        {points?.length ? <ul>{points.map((point) => <li key={point}>{point}</li>)}</ul> : null}
      </header>
      {React.Children.map(children, (child) => child && React.cloneElement(child, { theme }))}
    </div>;
  }

  function Scene({ theme, id, title, why, width, children, bare }) {
    return <figure className="sf-card" id={id} data-screen-label={title}>
      <figcaption><b>{title}</b><span>{why}</span></figcaption>
      <div className="sf-frame"><div className={"ql sf-ql" + (bare ? " bare" : "")} data-theme={theme} style={width ? { maxWidth: width } : undefined}>{children}</div></div>
    </figure>;
  }

  /* ── Trouble.tsx: the App cannot reach QualityLayer ── */
  function ServerDownLine() {
    return <div className="q-trouble" role="alert" data-testid="server-down">
      <Mark state="stop" />
      <span>The App cannot reach QualityLayer on this computer. It tries again every few seconds.</span>
      <a className="q-link" href="https://qualitylayer.dev/docs/" target="_blank" rel="noopener noreferrer">What to do</a>
    </div>;
  }
  function ServerDownModel() {
    return <Gallery title="The App says when it cannot reach QualityLayer" lead="When the App's server does not answer on this computer, one red line stands at the top of the page and the page asks again every few seconds, until the server answers. Nothing else on the page changes."
      points={["The line is above whatever page is open and below the top bar; it goes by itself when the server is back.", "It says what happened in one sentence and links What to do to the documentation; there is no button, because the page already retries.", "A gateway that answers 502, 503 or 504 reads the same as no answer; any other error shows its own message on the page.", "When the server comes back as another version (an update installed meanwhile), the page reloads itself once, so it never runs the old App against the new server. No line or button says so."]}>
      <Scene id="line" title="At the top of a page" why="The line over a page that was already open. The page below keeps what it had read."><ServerDownLine /><div className="sf-stub"><b>Usage-based billing</b><span>The page stays as it was last read.</span></div></Scene>
      <Scene id="narrow" title="In a narrow window" why="The link wraps under the sentence." width={420}><ServerDownLine /></Scene>
    </Gallery>;
  }

  /* ── OutsideDecide.tsx: the decision is made in the terminal ── */
  function OutsideDecide({ labels = [], agent, move = "Decide" }) {
    return <span className="sp-outside" data-testid="decide-outside">
      {labels.length > 0 ? <span className="sp-outside-opts">{labels.join(" · ")}</span> : null}
      <span className="sp-outside-note"><Icon name="terminal" size={13} />{move} in {agent || "your own agent"}</span>
    </span>;
  }
  function OutsideModel() {
    return <Gallery title="One place asks: the App or your agent" lead="Settings › General says where questions are asked and where approvals are given. With In my own agent, that agent asks in its own window, and the App shows the same thing to read, with one quiet line saying where to answer. Nothing can be answered twice, and no dialog is left standing."
      points={["A question keeps its choices, facts and diagrams; only the controls are gone.", "The top bar says Approve in Claude Code where Approve would stand. The page to read stays in the App.", "Once that agent's session has ended, nobody asks there any more, and the App takes the answer.", "The server refuses an answer from a window that was open before, and says where to answer."]}>
      <Scene id="question" title="A question of the Plan" why="Everything to read, then where to answer." width={760}>
        <div className="sf-body sf-call"><div><b>What happens to a request that arrives late?</b><p>1 · It goes on the next invoice (Recommended)</p><p>2 · The sent invoice is corrected</p></div><div className="sf-call-f"><OutsideDecide move="Answer" agent="Claude Code" /></div></div>
      </Scene>
      <Scene id="approve" title="The Plan's approval, in the top bar" why="The line stands where Request changes and Approve Plan would." width={760}>
        <div className="sf-body sf-call"><div><b>Usage-based billing</b><p>Plan · ready to approve</p></div><div className="sf-call-f"><OutsideDecide move="Approve" agent="Claude Code" /></div></div>
      </Scene>
      <Scene id="decision" title="A decision of the Plan" why="The Plan's call, with the line where its buttons would be." width={760}>
        <div className="sf-body sf-call"><div><b>Seat accounts never enter the usage path</b><p>The invoice builder routes an account by its billing mode. A seat account gets the invoice it gets today.</p></div><div className="sf-call-f"><OutsideDecide labels={[]} /></div></div>
      </Scene>
      <Scene id="item" title="An item with answers" why="A point on the page: the options it offers, then where to decide." width={760}>
        <div className="sf-body sf-call"><div><b>Finance controls each account's billing mode</b><p>Confirm this when you have switched an account to usage billing and back.</p></div><div className="sf-call-f"><OutsideDecide labels={["Confirmed", "Not yet", "Needs a change"]} /></div></div>
      </Scene>
    </Gallery>;
  }

  /* ── AddPageDialog.tsx ── */
  function AddPageDialogModel_({ artifact, draft, many, replaces }) {
    const [page, setPage] = useState(draft);
    const file = page.endsWith(".html") ? page : page + ".html";
    const gained = many || [file];
    const shown = gained.map((x) => x.replace(/\.html$/, ""));
    const hits = many ? (replaces || []) : (replaces || file === "settings.html") ? [file] : [];
    return <div className="scrim sf-scrim"><section className="dialog kd" role="dialog" aria-modal="true" aria-labelledby={"apd-" + draft} data-testid="add-page-dialog" style={{ width: 520 }}>
      <h3 id={"apd-" + draft} className="kd-title"><Icon name="file" size={16} />Add as a page of {artifact}</h3>
      <form className="kd-form" onSubmit={(event) => event.preventDefault()}>
        <div className="ap-flow" data-testid="add-page-flow">
          <span className="ap-node ap-from"><Icon name="file" size={14} /><code>{draft}</code></span>
          <Icon name="arrow-right" size={14} className="ap-arrow" />
          <span className="ap-node ap-to"><Icon name="shapes" size={14} /><b>{artifact}</b><small>+ {gained.length} {gained.length === 1 ? "page" : "pages"}{gained.length <= 3 ? " (" + shown.join(", ") + ")" : ""}</small></span>
        </div>
        {!many ? <label className="kd-field">Page name<input className="kd-input" value={page} autoComplete="off" spellCheck={false} onChange={(event) => setPage(event.target.value)} /></label> : null}
        {hits.length ? <p className="ap-warn" role="status"><Icon name="triangle-alert" size={14} />{hits.join(", ")} already {hits.length === 1 ? "exists" : "exist"} in {artifact}: it is replaced.</p> : null}
        <p className="ap-fold"><Icon name="git-merge" size={14} />Folds in when this task ships</p>
        <div className="kd-actions"><Btn quiet>Cancel</Btn><Btn pri type="submit" disabled={!many && page.trim() === ""}>Add as a page</Btn></div>
      </form>
    </section></div>;
  }
  function DraftMenu() {
    const items = [["eye", "Open"], null, ["pin", "Save to library…"], ["file", "Add as a page of App Model…"], null, ["pencil", "Rename…"], ["copy", "Duplicate…"], ["copy", "Copy path"], null, ["trash-2", "Delete…", true]];
    return <div className="pop menu dmenu" role="menu" aria-label="Draft actions" style={{ position: "static", width: 270 }}>
      {items.map((item, i) => item ? <button key={item[1]} type="button" role="menuitem" className={"mi" + (item[1].startsWith("Add as") ? " on" : "")} style={item[2] ? { color: "var(--danger)" } : undefined}><Icon name={item[0]} size={14} /><span>{item[1]}</span></button> : <div key={i} className="menu-sep" />)}
    </div>;
  }
  function AddPageModel() {
    return <Gallery title="A task's draft can become a page of a Library artifact" lead="From a task's Files, a draft that builds on no Library artifact offers Add as a page of the artifacts the task drafts on, or of any in the project. The draft is recorded as a draft on it and folds in at Review as a new page; nothing in the Library changes before then."
      points={["The draft and the artifact are two nodes; the artifact's node says what it gains, and one line says when it folds in.", "A one-page draft takes the page name asked for. A warning appears only when that name is a page of the artifact already.", "A folder draft keeps its pages' names; a warning appears only when one of them collides.", "Cancel changes nothing."]}>
      <Scene id="menu" title="In the draft's menu" why="The entry sits under Save to library…, for a draft that is not yet a draft on a Library artifact." bare><div className="sf-body"><DraftMenu /></div></Scene>
      <Scene id="single" title="One page, new name" why="The default name is the draft's own and shows in the artifact's node; nothing collides, so there is no warning." width={720}><div className="sf-stage"><AddPageDialogModel_ artifact="App Model" draft="plan-limits" /></div></Scene>
      <Scene id="replaces" title="One page, same name as a page of the artifact" why="Only now a warning line says that page would be replaced when the task ships." width={720}><div className="sf-stage"><AddPageDialogModel_ artifact="App Model" draft="settings" /></div></Scene>
      <Scene id="folder" title="A folder of pages" why="Its pages keep their names, so there is no name to ask for." width={720}><div className="sf-stage"><AddPageDialogModel_ artifact="App Model" draft="billing-flow" many={["home.html", "permissions.html"]} /></div></Scene>
      <Scene id="folder-collides" title="A folder of pages, one page collides" why="Its pages keep their names; the warning names the one that replaces a page of the artifact." width={720}><div className="sf-stage"><AddPageDialogModel_ artifact="App Model" draft="billing-flow" many={["home.html", "permissions.html"]} replaces={["home.html"]} /></div></Scene>
    </Gallery>;
  }

  Object.assign(QL, { ServerDownModel, OutsideModel, AddPageModel });
})();
