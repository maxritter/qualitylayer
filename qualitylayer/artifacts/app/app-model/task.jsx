// The task page: one amber card when something waits, the agent's turn when nothing does,
// the step's document, the build, the checks, the change, the reader and the artifact viewer.
(function () {
  const QL = (window.QL = window.QL || {});
  const { useState, useEffect, useRef } = React;
  const { Icon, Mark, Btn, IconBtn, fmt, Pips, Cmd, Seg, STEP_LABEL, STEPS } = QL;
  const D = () => QL.data.task;
  // Done means points still asked for (one was withdrawn while building).
  const points = () => D().doneMeans.filter((p) => p.state !== "withdrawn");
  const POINTS = () => points().length;

  /* ── building blocks ── */
  function YourTurn({ app, k, title, p, children, foot, keys, count, of, id, status, under, titleCls }) {
    return (
      <section className={"yt" + (app.s.flash ? " flash" : "")} id={id || "your-turn"} aria-label="Your turn" ref={app.turnRef}>
        <div className="yt-tag"><Mark state="you" />Your turn{k ? <span className="k">· {k}</span> : null}<span className="sp" />{of ? <span className="k" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Pips n={of} on={count} />{count} of {of}</span> : null}</div>
        {status}
        {title ? <h2 className={"yt-h" + (titleCls ? " " + titleCls : "")}>{title}</h2> : null}
        {under}
        {p ? <p className="yt-p">{p}</p> : null}
        {children ? <div className="yt-body">{children}</div> : null}
        {foot || keys ? (
          <div className="yt-ft">
            {keys ? <span className="keys">{keys.map(([k, l], i) => <span key={i}>{k.split(" ").map((x, j) => <kbd key={j}>{x}</kbd>)} {l}</span>)}</span> : null}
            <span className="sp" />
            {foot}
          </div>
        ) : null}
      </section>
    );
  }

  /** A choice list outside a question card (the existing-plan intake): the same rows, each the answer itself. */
  function Choices({ options, rec, picked, onPick, hints }) {
    return (
      <div className="qx-list" role="group" aria-label="Choices">
        {options.map((o, i) => (
          <button key={i} type="button" className={"qx-row qx-pick" + (rec === i && picked == null ? " rec" : "") + (picked === i ? " picked" : "")} onClick={() => onPick(i)} aria-pressed={picked === i}>
            <span className="qx-key">{i + 1}</span>
            <span className="qx-copy">{rec === i ? <span className="qx-rec">Recommended</span> : null}<span className="qx-lb">{o}</span>{hints && hints[i] ? <span className="qx-gist">{hints[i]}</span> : null}</span>
          </button>
        ))}
      </div>
    );
  }

  /** What a refused send says: the words and files stay, and the button reads Try again. */
  const SEND_FAILED = "Couldn't send. Your answer and files are kept.";
  function AnswerComposer({ app, id, placeholder, agent, label }) {
    const st = app.s.sent[id];
    const [text, setText] = useState(window.QL_ATTACHMENT_FAILURE_PREVIEW ? "The request failed again. These files show what happened." : "");
    const [files, setFiles] = useState(() => window.QL_ATTACHMENT_PREVIEW ? [
      { name: "server-error.log", size: 18432, type: "text/plain" },
      { name: "expected-behaviour.pdf", size: 248832, type: "application/pdf" }
    ] : []);
    const [previews, setPreviews] = useState(new Map());
    useEffect(() => {
      const urls = new Map(files.filter(file => file instanceof File && file.type.startsWith("image/")).map(file => [file, URL.createObjectURL(file)]));
      setPreviews(urls);
      return () => urls.forEach(url => URL.revokeObjectURL(url));
    }, [files]);
    const conflict = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("answer") === "conflict";
    useEffect(() => { if (conflict) app.toast("This question was already answered. Your answer wasn’t saved."); }, [conflict]);
    const [problem, setProblem] = useState(window.QL_ATTACHMENT_FAILURE_PREVIEW ? SEND_FAILED : "");
    const [dragging, setDragging] = useState(false);
    const field = useRef(null);
    useEffect(() => { app.wordsRef.current = field.current; if (window.QL_ATTACHMENT_PREVIEW) field.current?.focus(); return () => { app.wordsRef.current = null; }; }, []);
    const add = picked => {
      const next = [...files, ...Array.from(picked || [])];
      const error = next.length > 6 ? "Attach at most 6 files." : next.find(file => file.size > 10 * 1024 * 1024) ? "Each file must be 10 MB or smaller." : "";
      setProblem(error);
      if (!error) setFiles(next);
    };
    const send = () => {
      if (!text.trim() && !files.length) return;
      app.send(id, text.trim() || "Attached " + files.length + (files.length === 1 ? " file" : " files"));
    };
    // As the App's Attachments: a picture as a small thumbnail with its name and size, any other file as one compact pill
    // (icon, name, its size or "PDF", and a remove button while the answer is still being written).
    const sizeOf = (file) => file.size < 1024 * 1024 ? Math.max(1, Math.round(file.size / 1024)) + " KB" : (file.size / 1024 / 1024).toFixed(1) + " MB";
    const fileList = removable => files.length ? <ul className="qa-files" aria-label="Attached files">{files.map((file, index) => {
      const remove = removable ? <button type="button" className="qa-x" aria-label={"Remove " + file.name} onClick={() => setFiles(files.filter((_, at) => at !== index))}><Icon name="x" size={12}/></button> : null;
      if (file.type.startsWith("image/") && previews.has(file)) return <li key={file.name + index} className="qa-file qa-image"><img src={previews.get(file)} alt={file.name}/><span className="qa-img-cap"><span>{file.name}</span><span>{sizeOf(file)}</span></span>{remove}</li>;
      return <li key={file.name + index} className="qa-file"><Icon name="file-text" size={14}/><span className="qa-file-n" title={file.name + " · " + sizeOf(file)}>{file.name}</span><span className="k">{file.type === "application/pdf" ? "PDF" : sizeOf(file)}</span>{remove}</li>;
    })}</ul> : null;
    if (st) return <div className="qa-receipt"><div className={"sent" + (st.state === "failed" ? " bad" : "")} role="status">
      <Icon name={st.state === "failed" ? "circle-alert" : st.state === "picked" ? "check-check" : "check"} size={14}/>
      <span>{st.state === "failed" ? "Not sent. Your answer and files are kept." : <><b>Sent:</b> {st.text}</>}</span>
      <span className="sp"/>{st.state === "failed" ? <Btn sm onClick={send}>Try again</Btn> : <button type="button" className="lnk" onClick={() => app.unsend(id)}>Edit</button>}
    </div>{fileList(false)}</div>;
    return <div id={window.QL_ATTACHMENT_PREVIEW ? "answer-files" : undefined} className={"qa-composer" + (dragging ? " dragging" : "")} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={event => { event.preventDefault(); setDragging(false); add(event.dataTransfer.files); }}>
      <textarea ref={field} rows={2} value={text} placeholder={placeholder || "Or write your own answer…"} aria-label={label || "Your own answer"} onChange={event => setText(event.target.value)} onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); add(event.clipboardData.files); } }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }}/>
      {fileList(true)}
      {problem ? <p className="qa-error" role="alert"><Icon name="circle-alert" size={14}/><span>{problem}</span>{problem === SEND_FAILED ? <button type="button" className="lnk qa-report" onClick={() => app.toast("Report this · simulated")}>Report this</button> : null}</p> : null}
      <div className="qa-actions"><label className="btn qa-attach"><Icon name="paperclip" size={14}/>Attach files<input type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.txt,.log,.json,.md,.csv,.yaml,.yml" aria-label="Attach files to your answer" onChange={event => { add(event.target.files); event.target.value = ""; }}/></label><span className="qa-hint">Paste or drop images, PDFs or logs</span><span className="sp"/><Btn sm pri={!!text.trim() || !!files.length} disabled={!text.trim() && !files.length} onClick={send}>{problem === SEND_FAILED ? "Try again" : "Send"}{text.trim() || files.length ? <kbd>↵</kbd> : null}</Btn></div>
    </div>;
  }

  function OwnWords(props) { return <AnswerComposer {...props}/>; }

  /** An artifact inside the card that asks about it: the real page, scaled, with its name and Full size. */
  // As ArtifactPreview.tsx (Plan decision d14, kept by Max on 5 November 2026): a preview stays compact. A short
  // page shows whole; a taller page shows its top within the 320 px cap and never scrolls inside at rest.
  // Enlarge (the picture) or Open full size shows the rest.
  function ArtifactFrame({ app, srcDoc, title, pins, cap = 320, at }) {
    const ref = useRef(null);
    const [full, setFull] = useState(0);
    useEffect(() => {
      const f = ref.current; if (!f) return;
      const apply = () => { try {
        const doc = f.contentDocument;
        doc.documentElement.dataset.theme = app.s.theme;
        f.style.height = "10px";
        const h = doc.documentElement.scrollHeight;
        f.style.height = h + "px";
        // A reference with a section (#alert) shows the picture from that section on.
        const part = at ? doc.getElementById(at) : null;
        const top = part ? Math.max(0, part.getBoundingClientRect().top + doc.documentElement.scrollTop - 24) : 0;
        f.style.marginTop = -Math.round(top / 2) + "px";
        setFull(Math.ceil((h - top) / 2));
      } catch (e) {} };
      f.addEventListener("load", apply); apply();
      return () => f.removeEventListener("load", apply);
    }, [app.s.theme, srcDoc, at]);
    const cut = full > cap + 1;
    return (
      <div className="dz-view" data-cut={cut ? "true" : undefined}>
        <div className="dz-frame" style={full ? { height: Math.min(cap, full), overflow: "hidden" } : undefined}>
          <iframe ref={ref} title={title} srcDoc={srcDoc} tabIndex={-1} data-feedback="off" />
          {pins ? <div className="pins">{pins.map((p, i) => <span key={i} className="pin" style={{ left: p[0] + "%", top: p[1] + "%" }}>{i + 1}</span>)}</div> : null}
        </div>
      </div>
    );
  }
  /* As ArtifactPreview.tsx and PreviewControls.tsx: the bar (window mark, the name, its age and comments, one icon button for full size), then the picture; no footer. */
  function ArtifactInCard({ app, id, section, pins }) {
    const d = D().plan.artifacts.find((x) => x.id === id);
    return (
      <div className="dz pv" data-testid="artifact-preview" data-file={"artifacts/" + d.id + ".html"}>
        <div className="pv-bar">
          <Icon name="app-window" size={14} />
          <div className="pv-heading"><b title={d.title}>{d.title}</b><span className="pv-meta"><span className="pv-ago" title={"Updated " + fmt.ago(Date.now() - d.at)}><Icon name="history" size={13} /><span className="sr">Updated </span>{fmt.ago(Date.now() - d.at)}</span>{d.comments ? " · " + d.comments + (d.comments === 1 ? " comment" : " comments") : ""}</span></div>
          {/* ArtifactPreview.tsx: one labelled Open in card with the focus mark (never the sidebar's panel mark); full size is one step further, inside the card (embed-card.html). In a gallery (the Plan's Interface tabs) this header goes: the tab names the screen and the tab row ends in the age and Open in card. */}
          <div className="pv-actions"><Btn sm icon="focus" onClick={() => app.openArtifact(id)}>Open in card</Btn></div>
        </div>
        <ArtifactFrame app={app} srcDoc={QL.artifactDocuments[id]} title={d.title} pins={pins} />
      </div>
    );
  }

  /**
   * The screen a question, or one of its choices, is about, inside the card (turn/QuestionScreen.tsx, approved by
   * Max on 10 November 2026: "I would follow your recommendations"). One row, as the Plan's Interface keeps for one
   * screen: its name, the age and Open in card; the picture under it, and a click on it opens the card too. The
   * agent names it in the question's or the choice's "artifact"; a choice's screen stands under its facts.
   */
  function QxArts({ app, arts, cap = 320 }) {
    const a = arts[0];
    const open = () => app.toast("Opens " + a.name + " in the card · simulated");
    const ago = fmt.ago(Date.now() - a.at);
    return (
      <div className="qx-arts" data-testid="question-artifacts">
        <div className="gal-head">
          <span className="gal-solo"><Icon name="app-window" size={14} />{a.name}</span>
          <span className="gal-act"><span className="pv-ago" title={"Updated " + ago + " ago"}><Icon name="history" size={13} /><span className="sr">Updated </span>{ago}</span><Btn sm icon="focus" onClick={open}>Open in card</Btn></span>
        </div>
        <QxShot app={app} a={a} cap={cap} onOpen={open} />
      </div>
    );
  }
  /** The compact picture: the page from its top (or from the section the reference names), cut at the cap with a fade; the whole picture is one button. */
  function QxShot({ app, a, cap, onOpen }) {
    return (
      <div className="qx-shot">
        <button type="button" className="qx-shot-b" aria-label={"Open " + a.name + " in card"} title="Open in card" onClick={onOpen}>
          <ArtifactFrame key={a.id + (a.section || "")} app={app} srcDoc={QL.artifactDocuments[a.id]} title={a.name} cap={cap} at={a.section} />
        </button>
      </div>
    );
  }

  /** A diagram is named by its kind, in words with a mark, never by the language it is written in; the tooltip says what the kind shows. */
  const DIAGRAM_KIND = { flow: ["spline", "Flow", "A rule and its outcomes"], sequence: ["arrow-right-left", "Sequence", "Who talks to whom, in order"], state: ["waypoints", "State", "What it can be and what moves it"], architecture: ["blocks", "Architecture", "What exists and how it connects"] };
  function Diagram({ g }) {
    const node = (n, i) => (
      <div key={i} className={"dn" + (n[2] === "code" ? " on" : n[2] === "you" ? " you" : "")}>
        {n[2] === "code" ? <code style={{ fontSize: 12.5 }}>{n[0]}</code> : n[0]}
        {n[1] ? <small>{n[1]}</small> : null}
      </div>
    );
    let body;
    if (g.branch) {
      body = (
        <div className="dgm-row">
          {node(g.nodes[0], 0)}<span className="dl" />{node(g.nodes[1], 1)}<span className="dl" />
          <div className="dgm-col">{g.nodes.slice(2).map(node)}</div>
        </div>
      );
    } else if (g.twoRows) {
      body = (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="dgm-row">{node(g.nodes[0], 0)}<span className="dl" />{node(g.nodes[1], 1)}</div>
          <div className="dgm-row">{node(g.nodes[2], 2)}<span className="dl" />{node(g.nodes[3], 3)}</div>
        </div>
      );
    } else if (g.fan) {
      body = (
        <div className="dgm-row">
          {node(g.nodes[0], 0)}<span className="dl" />{node(g.nodes[1], 1)}<span className="dl" />
          <div className="dgm-col">{g.nodes.slice(2).map(node)}</div>
        </div>
      );
    } else {
      body = <div className="dgm-row">{g.nodes.map((n, i) => <React.Fragment key={i}>{i > 0 ? <span className="dl" /> : null}{node(n, i)}</React.Fragment>)}</div>;
    }
    return (
      <div className="dgm">
        <div className="dgm-h"><span>{g.label}</span><span className="dgm-k" title={DIAGRAM_KIND[g.kind] ? DIAGRAM_KIND[g.kind][2] : undefined}><Icon name={DIAGRAM_KIND[g.kind] ? DIAGRAM_KIND[g.kind][0] : "chart-network"} size={14} />{DIAGRAM_KIND[g.kind] ? DIAGRAM_KIND[g.kind][1] : g.kind}</span></div>
        {body}
      </div>
    );
  }

  /*
   * The question card, drawn as option A of the 6 November 2026 redesign ("A · Compact list"; Max: "Let's do A").
   * No frame: amber marks only the Your turn mark and the current number in the strip. One header line, the title,
   * the reason, one meta line, then ONE column of choice rows at every width. A row without details is the answer
   * itself; a grade 2 or 3 row is a disclosure (its first fact while closed; the recommended row open by default with
   * its facts, the picture under them at the card's width, drawn left to right, and Choose this). The card shows only
   * what helps the person decide: where the agent read it (files, findings, evidence) stays in the agent's file. Every place
   * the App asks (a batch, a single question, a Plan decision, a check in your review, a question asked in the terminal) is
   * made of these parts; the production twins are src/ui/turn/QuestionBatch.tsx and its shared choice list.
   */

  /** A row that is the answer itself (grade 1, a choice without details, a toggle in a multi-select). */
  function QxPick({ i, label, rec, onPick, on, extra, given }) {
    const multi = on !== undefined;
    return (
      <button type="button" aria-keyshortcuts={String(i + 1)} {...(multi ? { role: "checkbox", "aria-checked": on } : {})} className={"qx-row qx-pick" + (rec ? " rec" : "") + (multi && on ? " on" : "")} onClick={() => onPick(i)}>
        {multi ? <span className="qx-tick" aria-hidden="true">{on ? <Icon name="check" size={12} /> : null}</span> : null}
        <span className="qx-key">{i + 1}</span>
        <span className="qx-copy">{rec ? <span className="qx-rec">Recommended</span> : null}<span className="qx-lb">{label}</span>{extra}</span>
        {given ? <Icon name="check" size={16} title="Your answer" /> : null}
      </button>
    );
  }

  /**
   * What kind of fact a choice's line is, so each leads with the mark for it: timing, what it adds, why it holds.
   * Read from the line's own words (src/ui/steps/research/model.ts), never asked of the agent; the tooltip names the kind.
   */
  const FACT_KIND = { timing: ["clock", "Timing"], adds: ["circle-plus", "What it adds"], why: ["info", "Why it holds"] };
  const factKind = (text) => /^(adds?|added|costs?|extra|needs?|requires?|nothing added|no extra|one more)\b/i.test(text.trim()) ? "adds" : /\b(\d+(\.\d+)?\s*(ms|s|sec|seconds?|min|minutes?|h|hours?|days?|weeks?)\b|within|late|later|hour|hourly|minute|nightly|daily|weekly|real[- ]time|latency|delay|instant|immediately|every)\b/i.test(text) ? "timing" : "why";
  function FactMark({ kind }) {
    const [icon, words] = FACT_KIND[kind];
    return <span className="qx-fk" title={words} role="img" aria-label={words}><Icon name={icon} size={15} /></span>;
  }

  /**
   * A choice's picture as a thumbnail: the flow it leads to, a corner label with the kind's mark and word, and one
   * Enlarge button placed outside role="img" so assistive technology reaches it. Beside the facts when it fits the side
   * column (236 to 300 px) at 80 % or more, so it is drawn whole there, top to bottom; otherwise under them, left to right.
   * The frame grows with the drawing up to about 240 px; a larger drawing is scaled down to fit whole, and Enlarge
   * shows it full size. `wide` is the same thumbnail at the card's full width, for the Plan's Your call (a Mermaid diagram
   * there is not a choice's, so it has no facts beside it).
   */
  function QxDiagram({ g, app, wide }) {
    const [mark, word, tip] = DIAGRAM_KIND[g.kind || "flow"] || DIAGRAM_KIND.flow;
    return (
      <div className={"qx-dgw" + (wide ? " wide" : "")}>
        <figure className="qx-dg" role="img" aria-label={word + ": " + g.nodes.concat(g.fan || []).join(", then ")}>
          <span className="qx-dgk" aria-hidden="true" title={tip}><Icon name={mark} size={13} />{word}</span>
          <div className="qx-flow">
            {g.nodes.map((n, i) => <React.Fragment key={n}>{i ? <span className="qx-arrow" /> : null}<span className="qx-node">{n}</span></React.Fragment>)}
            {g.fan ? <><span className="qx-arrow" /><span className="qx-fan">{g.fan.map((n) => <span key={n} className="qx-node">{n}</span>)}</span></> : null}
          </div>
        </figure>
        <button type="button" className="qx-enl" aria-label="Enlarge the diagram" title="Enlarge" onClick={() => app && app.toast("Enlarged diagram · simulated")}><Icon name="maximize-2" size={14} /></button>
      </div>
    );
  }

  /**
   * The one column of choices. Rows with details fold (grade 2 and 3: the recommended row opens by default, any row opens
   * and closes, several may be open); every other row answers on a click. A choice that ends in an ellipsis needs words
   * (Change…, Not yet…): it moves focus to the field instead of answering. Keys 1 to 9 answer directly.
   */
  function QxChoices({ app, q, grade, onPick, multi, onWords, uid, given }) {
    const [open, setOpen] = useState(() => [q.rec]);
    const go = (i) => (onWords && /…$/.test(q.choices[i]) ? onWords(i) : onPick(i));
    return (
      <div className="qx-list" role="group" aria-label={multi ? "Choices, pick one or more" : "Choices"}>
        {q.choices.map((c, i) => {
          const rec = multi ? multi.rec.includes(i) : q.rec === i;
          const facts = (q.facts && q.facts[i]) || [];
          const diagram = grade === 3 && q.diagrams ? q.diagrams[i] : null;
          const art = q.arts ? q.arts[i] : null;
          const detailed = grade >= 2 && !multi && (facts.length || diagram || art);
          if (multi) return <QxPick key={c} i={i} label={c} rec={rec} on={multi.on.includes(i)} onPick={onPick} extra={facts.length ? <ul className="qx-facts qx-facts-in">{facts.map((x) => <li key={x}><FactMark kind={factKind(x)} /><span>{x}</span></li>)}</ul> : null} />;
          if (!detailed) return <QxPick key={c} i={i} label={c} rec={rec} given={given === c} onPick={go} />;
          const on = open.includes(i);
          const id = "qx-" + uid + "-" + i;
          return (
            <div key={c} className={"qx-row" + (rec ? " rec" : "") + (on ? " open" : "")}>
              <button type="button" className="qx-rh" aria-expanded={on} aria-controls={id} aria-keyshortcuts={String(i + 1)} onClick={() => setOpen(on ? open.filter((x) => x !== i) : [...open, i])}>
                <span className="qx-key">{i + 1}</span>
                <span className="qx-copy">{rec ? <span className="qx-rec">Recommended</span> : null}<span className="qx-lb">{c}</span>{on || !facts.length ? null : <span className="qx-gist">{facts[0]}</span>}</span>
                {given === c ? <Icon name="check" size={16} title="Your answer" /> : null}<span className="qx-chev"><Icon name="chevron-down" size={16} /></span>
              </button>
              {on ? (
                <div className="qx-body" id={id}>
                  <div className="qx-detail">
                    {facts.length ? <ul className="qx-facts">{facts.map((x) => <li key={x}><FactMark kind={factKind(x)} /><span>{x}</span></li>)}</ul> : null}
                    {diagram ? <QxDiagram g={diagram} app={app} wide /> : null}
                    {art ? <QxArts app={app} arts={[art]} /> : null}
                  </div>
                  <div className="qx-go"><Btn pri={rec} icon="check" onClick={() => go(i)}>Choose this</Btn></div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  function OwnAnswer(props) { return <AnswerComposer {...props}/>; }

  /** The header line: Your turn, what the batch is about (or where a single question sits), the strip at the right. */
  function QxTop({ app, asked, cur, title, mark }) {
    const { s } = app;
    return (
      <div className="qx-top">
        {mark || <span className="qx-yt"><Mark state="you" />Your turn</span>}
        <span className="qx-bt" title={title}>{title}</span>
        <span className="sp" />
        {asked && asked.length > 1 ? (
          <span className="qx-strip" role="group" aria-label="Questions in this batch">
            {asked.map((q, j) => {
              const done = !!s.answers[q.id];
              const here = cur && q.id === cur.id;
              return <button key={q.id} type="button" className={"qx-si" + (done ? " done" : "") + (here ? " on" : "")} aria-current={here ? "step" : undefined} aria-label={"Question " + (j + 1) + (done ? ", answered" : "")} title={q.text + (done ? " · answered: " + s.answers[q.id] : "")} onClick={() => (done ? app.changeAnswer(q.id) : here ? null : app.set({ curQ: q.id, changing: null }))}>{done ? <Icon name="check" size={12} /> : null}{j + 1}</button>;
            })}
          </span>
        ) : null}
      </div>
    );
  }

  /** The receipt of the answer just given: one line above the next question. */
  // "Question N sent" says the delivery once. A delivery state shows only when it changes, later: "picked up by Claude Code".
  function QxReceipt({ n, text, onChange, pickedUp }) {
    return <p className="qx-rc" role="status"><Icon name="check" size={14} /><span>Question {n} sent</span><b title={text}>{text}</b>{pickedUp ? <span className="dim">{pickedUp}</span> : null}<button type="button" className="lnk" onClick={onChange}>Change</button></p>;
  }

  /** The title, the reason and the meta line: what it settles, and whether the agent waits. */
  function QxHead({ title, why, settles, settlesWord, onSettles, who, off, id }) {
    return (
      <>
        <h2 className="qx-title" id={id} tabIndex={-1}>{title}</h2>
        {why ? <p className="qx-why">{why}</p> : null}
        <div className="qx-meta">
          <span className="qx-settles"><Icon name="list-checks" size={14} /><span>{settlesWord || "Settles"}</span><button type="button" className="lnk" title={settles} onClick={onSettles}>{settles}</button></span>
          {who ? <span className="qx-live"><i className={off ? "off" : ""} aria-hidden="true" />{who}</span> : null}
        </div>
      </>
    );
  }

  /** The step's document while a question waits: one row that opens it in the Reader. */
  function FoldedDoc({ app, file, status, read }) {
    return (
      <div className="qx-doc">
        <Icon name="file-text" size={15} />
        <span className="f">{file}</span>
        <span className="dim">{status}</span>
        <span className="sp" />
        <Btn sm icon="book-open" onClick={() => app.openFile(file)}>{read}</Btn>
      </div>
    );
  }

  /** Tell me more, step 1: a small choice in place under the links. */
  function MorePick({ app, q }) {
    const [text, setText] = useState("");
    const box = useRef(null);
    useEffect(() => { const el = box.current; if (!el) return; if (el.scrollIntoView) el.scrollIntoView({ block: "nearest" }); const b = el.querySelector(".more-btns .btn"); if (b) b.focus({ preventScroll: true }); }, []);
    return (
      <div ref={box} className="more-pick" role="group" aria-label="What would help?" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); app.moreCancel(); } }}>
        <div className="more-h"><b>What would help?</b><span className="sp" /><button type="button" className="lnk" onClick={app.moreCancel}>Cancel <kbd>Esc</kbd></button></div>
        <div className="more-btns">
          <Btn onClick={() => app.moreSend(q.id, "plain")}>I don't get the question</Btn>
          <Btn onClick={() => app.moreSend(q.id, "explain")}>Explain the choices</Btn>
        </div>
        <div className="own">
          <input className="field" value={text} placeholder="Or ask something specific…" aria-label="Ask something specific about this question" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) app.moreSend(q.id, "ask", text.trim()); }} />
          <Btn disabled={!text.trim()} onClick={() => app.moreSend(q.id, "ask", text.trim())}>Send</Btn>
        </div>
      </div>
    );
  }

  /** Tell me more, step 2: the request is seen at the top of the question until the question changes. */
  function MoreStatus({ app, more, agent }) {
    const box = useRef(null);
    // The request is seen where the person is: bring the panel into view when it appears and when it changes.
    useEffect(() => { const el = box.current; if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" }); }, [more.phase]);
    if (more.phase === "updated") {
      return (
        <div ref={box} className="more-st done" role="status">
          <Icon name="check" size={14} />
          <span><b>Updated</b> · {more.kind === "explain" || more.kind === "ask" ? "more context added" : "rewritten in plainer words"}</span>
          <span className="sp" />
          <button type="button" className="lnk" onClick={() => app.set({ more: null })}>Dismiss</button>
        </div>
      );
    }
    const doing = more.kind === "explain" ? "is adding more context to this question." : more.kind === "ask" ? "is answering your question here." : "is rewriting this question in plainer words.";
    const steps = [["Sent", more.step >= 1], [agent + " picked it up", more.step >= 2], ["Updated", false]];
    const curStep = more.step >= 2 ? 2 : 1;
    return (
      <div ref={box} className={"more-st" + (more.late ? " late" : "")} role="status" aria-live="polite">
        <Mark state={more.late ? "you" : "work"} />
        <div className="more-b">
          {more.late
            ? <div className="more-t"><b>{agent} hasn't picked it up yet.</b> It may be finishing something else; your request is queued.</div>
            : <div className="more-t"><b>{agent} {doing}</b> It updates here in a few seconds.</div>}
          <ol className="more-steps" aria-label="Progress">
            {steps.map(([l, done], i) => (
              <li key={i} className={done ? "done" : i === curStep ? "cur" : ""}>{done ? <Icon name="check" size={12} /> : <i className="dot" aria-hidden="true" />}{l}</li>
            ))}
          </ol>
          {more.progress && !more.late ? <div className="more-p">Latest: {more.progress}</div> : null}
          {more.text ? <div className="more-p">You asked: "{more.text}"</div> : null}
        </div>
        <div className="more-r"><span className="dim">You can still answer</span><button type="button" className="lnk" onClick={app.moreCancel}>Cancel</button></div>
      </div>
    );
  }

  /**
   * The helpers row under the field: Tell me more, Use all recommended (a batch with more than one open), Saved at the right.
   * There is no separate Use recommended button (the recommended row is one click; R and A still work) and no key hints show.
   */
  function QxActs({ app, cur, open, batch, choosing, takeRemaining, extra }) {
    const saved = "Answers are saved as you go. Change them under Decided with you until the Plan is written." + (batch ? " " + batch.ahead + ". More questions appear only if your answers open a new choice." : "");
    return (
      <div id="question-footer">
        <div className="qx-acts">
          <button type="button" className="btn sm" aria-keyshortcuts="M" aria-expanded={choosing} onClick={() => (choosing ? app.moreCancel() : app.moreOpen(cur.id))}><Icon name="message-circle-question-mark" size={14} />Tell me more</button>
          {open && open.length > 1 ? <button type="button" className="btn sm" aria-keyshortcuts="A" title="Each open question takes its recommendation" onClick={takeRemaining}><Icon name="chevrons-right" size={14} />Use all recommended</button> : null}
          {extra}
          <span className="qx-saved" tabIndex={0} title={saved} aria-label={"Saved. " + saved}><Icon name="check" size={14} />Saved</span>
        </div>
        {choosing ? <div className="qx-more"><MorePick app={app} q={cur} /></div> : null}
      </div>
    );
  }

  /**
   * A batch of questions from one step: 3 to 6 at once, so the person answers in one sitting. One question is in focus, the
   * strip shows the whole batch, answers reach the agent as they are given and stay changeable. `done` keeps the card on
   * screen after the last answer (the Plan's questions), as the Answered view with the list and Change.
   */
  function BatchCard({ app, step, done }) {
    const t = D();
    const { s } = app;
    const asked = t.questions.filter((q) => q.step === step);
    const batch = t.batches.find((b) => b.step === step);
    const open = asked.filter((q) => !s.answers[q.id]);
    const back = asked.find((q) => q.id === s.changing && s.answers[q.id]);
    const cur = back || open.find((q) => q.id === s.curQ) || open[0];
    const agent = app.v.agent.name;
    const takingAll = useRef(false);
    const openIds = open.map((q) => q.id).join(",");
    const [hint, setHint] = useState("");
    useEffect(() => { takingAll.current = false; }, [openIds]);
    useEffect(() => { setHint(""); }, [cur && cur.id]);
    // The receipt says "sent" once; a moment later the agent picks the answer up, and only that change is added to the line.
    const lastGiven = asked.filter((q) => s.answers[q.id]).pop();
    const lastKey = lastGiven ? lastGiven.id + ":" + s.answers[lastGiven.id] : "";
    const [pickedKey, setPickedKey] = useState("");
    useEffect(() => {
      setPickedKey("");
      if (!lastKey || s.taskWhere === "terminal") return undefined;
      const timer = setTimeout(() => setPickedKey(lastKey), 3000);
      return () => clearTimeout(timer);
    }, [lastKey, s.taskWhere]);
    const takeRemaining = () => {
      if (takingAll.current || open.length < 2) return;
      takingAll.current = true;
      app.answerRest(open.map((q) => q.id));
    };
    useEffect(() => {
      const key = (event) => {
        if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key.toLowerCase() !== "a") return;
        if (event.target?.closest?.('input, textarea, select, button, a, summary, [contenteditable]:not([contenteditable="false"])') || document.querySelector('[role="dialog"], [role="alertdialog"]') || s.more?.phase === "choose") return;
        if (open.length > 1) { event.preventDefault(); takeRemaining(); }
      };
      window.addEventListener("keydown", key);
      return () => window.removeEventListener("keydown", key);
    }, [openIds, app, s.more?.phase]);
    if (!cur) {
      if (!done || !asked.length) return null;
      const next = step === "research" ? "writing the Plan" : "reading the code for the choices";
      return (
        <section className="qx" id="your-turn" aria-label="Questions answered" ref={app.turnRef}>
          <QxTop app={app} asked={asked} cur={null} title={batch.title} mark={<span className="qx-yt off"><Icon name="check" size={13} />Answered</span>} />
          <div className="qx-done"><Icon name="circle-check" size={18} /><div><h2 className="qx-title" tabIndex={-1}>All {asked.length} answered</h2><p className="qx-why">{agent} is {next} with your answers.</p></div></div>
          <ol className="qx-answers">{asked.map((q, j) => <li key={q.id}><span className="qx-key">{j + 1}</span><span className="a"><span className="dim">{q.text}</span><b>{s.answers[q.id]}</b></span><button type="button" className="lnk" onClick={() => app.changeAnswer(q.id)}>Change</button></li>)}</ol>
        </section>
      );
    }
    const outside = s.taskWhere === "terminal";
    const outsideAgent = QL.agentNameOf(s.externalAgent || (/codex/i.test(agent) ? "codex" : "claude"));
    const shownOutside = outside && s.nativeQuestion === cur.id;
    // The answer just given, newest last in the answers; hidden while the person looks at that one again.
    const last = asked.filter((q) => s.answers[q.id]).pop();
    // Tell me more and multi-select: the same question, asked again in plainer words, or with toggles.
    const more = s.more && s.more.q === cur.id ? s.more : null;
    const plain = s.reworded[cur.id] && cur.plain;
    const multi = s.multiOn === cur.id && cur.multi;
    const shown = plain ? Object.assign({}, cur, cur.plain) : multi ? Object.assign({}, cur, { text: multi.text, why: cur.why, choices: multi.choices, facts: multi.facts }) : cur;
    const grade = cur.grade || 1;
    // The same answer again changes nothing.
    const pick = (k) => (back && s.answers[cur.id] === shown.choices[k] ? app.keepAnswer() : app.answerQuestion(cur.id, shown.choices[k]));
    const on = multi ? s.multiPick[cur.id] || [] : null;
    const looking = more && more.phase !== "choose" && more.phase !== "updated";
    const stopped = app.v.agent.state === "stopped";
    const who = looking ? agent + " is looking into it" : stopped ? agent + " stopped waiting" : outside ? null : agent + (app.v.agent.state === "working" ? " works meanwhile" : " waits");
    const choosing = !!(more && more.phase === "choose");
    // Where the answer lands: what the question settles, opened in the Plan.
    const goSettles = () => app.openFile(t.files.docs.discuss[0]);
    return (
      <section className={"qx" + (s.flash ? " flash" : "")} id="your-turn" aria-label={"Question " + cur.n + ": " + shown.text} ref={app.turnRef}>
        {last && last !== back ? <QxReceipt n={asked.indexOf(last) + 1} text={s.answers[last.id]} onChange={() => app.changeAnswer(last.id)} pickedUp={(outside ? s.nativeReceivedQuestion === last.id : pickedKey === lastKey) ? "picked up by " + agent : null} /> : null}
        <QxTop app={app} asked={asked} cur={cur} title={batch.title} />
        {shownOutside ? <p className="qx-why">Shown in {outsideAgent}</p> : null}
        <QxHead id={"qt-" + cur.id} title={plain && more && more.fresh ? <span className="changed">{shown.text}</span> : shown.text} why={shown.why} settles={cur.settles} onSettles={goSettles} who={who} off={stopped} />
        {plain ? (
          <details className="earlier">
            <summary>Earlier wording</summary>
            <div className="earlier-b"><p>{cur.text}</p><ol>{cur.choices.map((c) => <li key={c}>{c}</li>)}</ol></div>
          </details>
        ) : null}
        {more && more.phase !== "choose" ? <MoreStatus app={app} more={more} agent={agent} /> : null}
        {cur.art || cur.artifact ? <QxArts app={app} arts={[cur.art || { id: cur.artifact, name: (D().plan.artifacts.find((x) => x.id === cur.artifact) || {}).title || cur.artifact, at: Date.now() - 3 * 60000 }]} /> : null}
        {s.explained[cur.id] && cur.explain ? <div className="explain"><b>What each choice means</b><ol>{cur.explain.map((x) => <li key={x}>{x}</li>)}</ol></div> : null}
        <QxChoices key={"choices-" + cur.id + (multi ? "-multi" : "")} app={app} q={shown} grade={grade} uid={cur.id} given={back ? s.answers[cur.id] : null} onPick={multi ? (k) => app.multiToggle(cur.id, k) : pick} multi={multi ? { on, rec: multi.rec } : null} />
        {multi ? (
          <div className="multi-ft">
            <span className="dim">Pick one or more{on.length ? " · " + on.length + " of " + multi.choices.length + " on" : ""}</span>
            <Btn sm pri disabled={!on.length} onClick={() => app.multiSend(cur.id)}>{on.length ? "Send " + fmt.plural(on.length, "choice") : "Pick at least one"}</Btn>
          </div>
        ) : null}
        <OwnAnswer key={"own-" + cur.id} app={app} id={cur.id} agent={agent} placeholder={hint || undefined} />
        <QxActs app={app} cur={cur} open={back ? null : open} batch={batch} choosing={choosing} takeRemaining={takeRemaining} extra={back ? <button type="button" className="lnk" onClick={app.keepAnswer}>Keep my answer</button> : null} />
      </section>
    );
  }

  function Blk({ app, id, children, n }) {
    const own = React.useRef(null);
    const [tapped, setTapped] = React.useState(false);
    React.useEffect(() => {
      const pick = (event) => setTapped(own.current?.contains(event.target) === true);
      document.addEventListener("click", pick);
      return () => document.removeEventListener("click", pick);
    }, []);
    return (
      <div ref={own} className={"blk" + (app.s.target === id ? " target" : "") + (tapped ? " tapped" : "")} id={id}>
        <button type="button" className={"cm" + (n ? " has" : "")} aria-label="Ask agent about this passage" onClick={(event) => { const box = own.current?.getBoundingClientRect(); if (QL.askInlineOpen && box) { let heading = "Summary"; for (const h of document.querySelectorAll(".rdr h2")) if (h.compareDocumentPosition(own.current) & Node.DOCUMENT_POSITION_FOLLOWING || h.contains(own.current)) heading = h.textContent.trim(); QL.askInlineOpen({ kind: "plan", page: "03-plan.md", place: "Plan › " + heading, section: id, quote: own.current.textContent.trim().slice(0, 600), point: { x: box.left, y: box.bottom + 6 }, rects: [] }); } else app.quoteBlock(id); }}>{n ? n : <Icon name="plus" size={14} />}</button>
        {children}
      </div>
    );
  }











  function ImplementStart({app}) {
    return <QL.BuildLaunchCard app={app} embedded/>;
  }



  const WAKE_SKIPPED = new URLSearchParams(window.location.search).get("wake") === "skipped";
  /** The pull request after the approval: its checks and reviews, until it is merged. */
  function PullRequestCard({ app, state }) {
    const P = QL.data.pr;
    const min = (n) => n * 60000;
    // A check is its mark and its name; only a failing one adds its log. The words are the accessible name.
    const rows = state === "merged"
      ? [["check", "All checks passed", "5 checks"]]
      : state === "threads"
        ? [["fail", P.failing.name, ""], ["check", "Lint and types", ""], ["check", "Migrations dry run", ""], ["check", "Load test · gateway p99", ""]]
        : P.checks.running.map(([n]) => ["work", n, ""]).concat(P.checks.passed.map(([n]) => ["check", n, ""]));
    return (
      <section className="slc pw-pr" aria-label="Pull request">
        <div className="slc-h"><Icon name="git-pull-request" size={15} style={{ color: state === "merged" ? "var(--check)" : "var(--accent)", alignSelf: "center" }} /><span>Pull request #{P.number}</span><span className="n">{P.branch} → {P.base} · {P.commits} commits · {stat(P.add, P.del)}</span><span className="r"><a href="#pull-412" onClick={(e) => { e.preventDefault(); app.toast("Opens the pull request on GitHub."); }}>Open on GitHub</a></span></div>
        <div className="pw-prb">
          <div className="pw-prk">{state === "merged" ? "Merged" : "Checks"}</div>
          <div>
            {state === "merged" ? <div className="pw-prr"><Mark state="check" sm /><span>Merged into <code>{P.base}</code> by {P.mergedBy} at {fmt.clock(P.mergedAt)} · {P.commits} commits as they were, nothing squashed by QualityLayer</span></div> : null}
            {rows.map(([m, text, r]) => <div key={text} className="pw-prr"><Mark state={m} sm /><span>{text}<span className="sr-only"> · {m === "fail" ? "failed" : m === "work" ? "running" : "passed"}</span></span>{r === "log" ? <a className="s" href="#check-log" onClick={(e) => { e.preventDefault(); app.toast("Opens the check's log on GitHub."); }}>Read the log</a> : <span className="s">{r}</span>}</div>)}
          </div>
          {/* A failing check resumes the task's stopped session and wakes it: once per failure, at most 3 per pull request a day,
              never with less than 10 % of the plan left. ?wake=skipped draws the "not woken" line with its reason. */}
          {state === "threads" ? <>
            <div className="pw-prk">Agent</div>
            <div>{WAKE_SKIPPED
              ? <div className="pw-prr"><Mark state="wait" sm /><span>Agent not woken · less than 10 % of the Claude Max plan left</span><span className="s">28 min ago</span></div>
              : <div className="pw-prr"><Mark state="work" sm /><span>Agent woken · its stopped session resumed for the failing check</span><span className="s">28 min ago</span></div>}</div>
          </> : null}
          <div className="pw-prk">Reviews</div>
          <div>
            {state === "open" ? <div className="pw-prr"><Mark state="wait" sm /><span>Checks running · nothing waits on you</span><span className="s">opened {fmt.clock(P.openedAt)}</span></div> : null}
            {state === "threads" ? <div className="pw-prr"><Mark state="fail" sm /><span>1 check failing · the agent has a fix</span><span className="s">18 min</span></div> : null}
            {state === "merged" ? <div className="pw-prr"><Mark state="check" sm /><span>Merged by you · all checks passed</span><span className="s">{fmt.clock(P.mergedAt - min(40))}</span></div> : null}
          </div>
        </div>
        {state === "merged" ? null : <p className="pw-prf dim">QualityLayer follows the pull request and never merges it. Merge in your own process; the task closes by itself when the pull request is merged.</p>}
      </section>
    );
  }

  /** What Verify shows once the change is approved: open and waiting on GitHub, waiting on you, or merged. */
  function PullRequestStage({ app, state }) {
    const { s } = app;
    const t = D();
    const P = QL.data.pr;
    const cmd = "Using QualityLayer, review task " + t.slug;
    const fold = () => <QL.StepPages.review app={app} />;
    if (state === "threads") {
      return (
        <>
          <YourTurn app={app} k="pull request #412" title="1 failing check waits on you"
            foot={<span>The fix is pushed only when you say so.</span>}>
            <div className="pw-th">
              {P.threads.map((th) => (
                <div key={th.id} className="pw-thr">
                  <span className="av">{th.av}</span>
                  <div><div className="msg-h"><b>{th.by}</b><span>{th.when} · {th.via} · <code>{th.file.split("/").slice(-2).join("/")}:{th.line}</code></span></div><p className="msg-p">{th.text}</p></div>
                  <button type="button" className="lnk" onClick={() => app.toast("Opens the line in the diff below.")}>Open the line</button>
                </div>
              ))}
              <div className="pw-thr"><span className="av" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}><Icon name="x" size={12} /></span><div><div className="msg-h"><b>{P.failing.name}</b><span>failed 18 min ago</span></div><p className="msg-p">1 test in <code>{P.failing.test}</code>: {P.failing.text}</p></div><a href="#check-log" onClick={(e) => { e.preventDefault(); app.toast("Opens the check's log on GitHub."); }}>Read the log</a></div>
            </div>
            <div className="row dim" style={{ fontSize: 12.5 }}>In your agent, in <code>{QL.data.projects[0].folder}</code></div>
            <Cmd text={cmd} copied={s.copied === "review"} onCopy={() => app.copy("review", cmd)} />
            {s.copied === "review" ? <div className="mw"><Mark state="wait" /><div><b>Copied. Waiting for Codex to start…</b> It takes the threads one at a time: fix as asked, fix differently, answer instead, or replan.</div></div> : null}
            <div className="row" style={{ gap: 14, fontSize: 12.5, flexWrap: "wrap" }}><button type="button" className="lnk" onClick={() => app.toast("The threads stay open on GitHub; nothing waits for you in the App until a new one arrives.")}>Leave them for now</button></div>
          </YourTurn>
          <PullRequestCard app={app} state="threads" />
          {fold("as you approved it")}
        </>
      );
    }
    if (state === "merged") {
      return (
        <>
          <section className="calm"><h3>Merged into {P.base} · pull request #{P.number}</h3><div className="nextyou" style={{ margin: "12px -18px -16px" }}><span className="k">Duration</span><span>Plan to merged in 9 h 5 min</span></div></section>
          <PullRequestCard app={app} state="merged" />
          {fold("as it was merged")}
        </>
      );
    }
    return (
      <>
        <section className="calm"><h3>Approved · pull request #{P.number} opened on {P.branch}</h3><p>{POINTS()} results checked. Checks run on GitHub now; you are told when a review or a failing check needs you.</p><div className="nextyou" style={{ margin: "12px -18px -16px" }}><span className="k">Duration</span><span>Plan to the pull request in 7 h 40 min</span></div></section>
        <PullRequestCard app={app} state="open" />
        {fold("as you approved it · feedback on any line, your agent reads it")}
      </>
    );
  }



  /** Your review before the approval is the step page; after it, the pull request until it is merged. */
  function ReviewStage({ app }) {
    const { s } = app;
    if (s.approved) {
      const m = QL.baseMoment(s.moment);
      if (["pr-open", "pr-threads", "pr-merged"].includes(m) || s.reviewShipChoice === "pr")
        return <PullRequestStage app={app} state={m === "pr-threads" ? "threads" : m === "pr-merged" ? "merged" : "open"} />;
      return <QL.StepPages.review app={app} />;
    }
    return <QL.StepPages.review app={app} />;
  }

  function StepEmpty({ app, step }) {
    const current=app.v.stage;
    const copy={research:["The Plan is being written","Helpers read the code for it. They never see your request."],plan:["The Plan is being written","The Plan appears here once your questions are settled."],outline:["Implementation hasn’t started","What the agent builds shows here once you start the build."],implement:["Implementation hasn’t started","What the agent builds shows here once you start the build."],verify:["Verification hasn’t started","The built change will be checked here after implementation."],review:["Your review comes after the checks","You’ll review the finished work and its evidence before the task ships."]}[step];
    return <section className="quiet-empty"><div className="quiet-empty-icon"><Mark state="open" /></div><h1>{copy[0]}</h1><p>{copy[1]}</p><Btn icon="arrow-left" onClick={()=>app.go({view:"task",step:current})}>Back to {STEP_LABEL[current]}</Btn></section>;
  }

  /* ── Opening a task, an artifact, the Artifacts list or Home: the App's own frame stays; only the content waits as a quiet outline under one status line.
     s.loading is "opening", "finding" (an artifact whose own details have not arrived), "slow" (after five seconds, with the time) or "failed" (a card with Try again). An opened artifact page that shows nothing is "blank" (in both themes) or "blank-dark". ?state= picks one. ── */
  const LOADING_STATES = [["opening", "Opening"], ["slow", "Slow"], ["failed", "Failed"]];
  const FINDING = ["finding", "Finding it"];
  const BLANK = [["blank", "Shows nothing"], ["blank-dark", "Nothing in Dark"]];
  function LoadingSwitch({ app, kind }) {
    const [target, setTarget] = useState(null);
    useEffect(() => { setTarget(document.querySelector(".pstrip-bar")); }, []);
    const states = kind === "artifact" ? [LOADING_STATES[0], FINDING].concat(LOADING_STATES.slice(1), BLANK) : LOADING_STATES;
    return target ? ReactDOM.createPortal(<label className="pstrip-k">Loading <select aria-label="Loading state" value={app.s.loading} onChange={(e) => app.set({ loading: e.target.value })}>{states.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>, target) : null;
  }
  /** The page opened and shows nothing: one card stands in its place, with a way on. It leaves by itself once the page shows. */
  function BlankPage({ app, dark }) {
    const ask = () => app.toast("The question field opens beside the button with the request and its cause written, ready to send.");
    return (
      <div className="ld-blank">
        <section className="ld-fail" role="alert">
          <h2><i aria-hidden="true" />This page shows nothing{dark ? " in Dark" : ""}</h2>
          <p>{dark ? "Its own styles hide it here. It shows in Light." : "Its script failed: steps is undefined"}</p>
          <div className="ld-act"><Btn pri onClick={() => app.set({ loading: null })}>{dark ? "Show it in Light" : "Try again"}</Btn><Btn quiet onClick={ask}>Ask the agent to fix it</Btn></div>
        </section>
      </div>
    );
  }
  /** The content while it loads. kind "task" draws a step page's outline; "artifact" a framed page on the canvas; "library" two project groups of rows. */
  function LoadingState({ app, kind, what, why, back }) {
    const state = app.s.loading;
    if (kind === "artifact" && state.startsWith("blank")) return <><LoadingSwitch app={app} kind={kind} /><BlankPage app={app} dark={state === "blank-dark"} /></>;
    const slow = state === "slow", failed = state === "failed";
    const retry = () => app.set({ loading: "opening" });
    const bar = (w, extra) => <div className={"ld-bar " + w + (extra ? " " + extra : "")} />;
    const outline = kind === "artifact"
      ? <div className="ld-frame ld-out ld-sheen" aria-hidden="true"><div className="wf"><i className="side" /><i className="top" /><div className="main"><i className="w7" /><i className="w5" /><i className="big" /><i /><i className="w7" /></div></div></div>
      : kind === "library"
        ? <div className="ld-out ld-sheen ld-list" aria-hidden="true">{[0, 1].map((g) => <div className="ld-group" key={g}><div className="ld-head"><span className="ld-dot" />{bar("w40")}</div><div className="ld-card">{[70, 55, 80].map((w) => <div className="rowl" key={w}><span className="ld-thumb" />{bar("w" + w)}<span className="ld-pill" /></div>)}</div></div>)}</div>
        : <div className="ld-out ld-sheen ld-doc" aria-hidden="true">{bar("h1")}{bar("meta")}{bar("w90")}{bar("w80")}{bar("w60")}<div className="ld-card">{[70, 60, 80].map((w) => <div className="rowl" key={w}><span className="ld-dot" />{bar("w" + w)}<span className="ld-pill" /></div>)}</div><div className="ld-block" />{bar("w90")}{bar("w40")}</div>;
    const status = <p className={kind === "artifact" ? "ld-float" : "ld-status"} role="status"><span className="ld-spin" aria-hidden="true" /><b>{slow ? "Still " + what[0].toLowerCase() + what.slice(1) : what}</b>{slow ? <span className="t">· {kind === "task" ? "7 s" : "6 s"}</span> : null}{slow && kind === "artifact" ? <button type="button" className="lnk" onClick={back[1]}>{back[0]}</button> : null}</p>;
    const fail = { artifact: ["This page didn't load", "Reload"], task: ["This task didn't open", "Try again"], library: ["The Artifacts list didn't open", "Try again"] }[kind];
    return (
      <div className={"ld ld-" + kind} data-state={state} aria-busy={!failed}>
        <LoadingSwitch app={app} kind={kind} />
        {failed ? null : status}
        {slow && kind === "task" ? <p className="ld-sub">Large plans take a moment. You can keep working: <button type="button" className="lnk" onClick={() => app.go({ view: "home" })}>Home</button> · <button type="button" className="lnk" onClick={() => app.set({ search: true })}>another task</button></p> : null}
        {slow && kind === "library" ? <p className="ld-sub">A large library takes a moment. You can keep working: <button type="button" className="lnk" onClick={back[1]}>{back[0]}</button></p> : null}
        {outline}
        {failed ? <div className="ld-over"><section className="ld-fail" role="alert"><h2><i aria-hidden="true" />{fail[0]}</h2><p>{why}</p><div className="ld-act"><Btn pri onClick={retry}>{fail[1]}</Btn>{kind === "artifact" ? <Btn onClick={() => app.toast("Opens the page's source in your editor")}>Show the source</Btn> : null}<Btn quiet onClick={back[1]}>{back[0]}</Btn></div></section></div> : null}
      </div>
    );
  }
  /** Home on its first read: the two sections keep their names and wait as outlines; no count and no sentence says "nothing" before the read lands. */
  function HomeLoading({ app }) {
    const bar = (w) => <div className={"ld-bar " + w} />;
    const rows = (widths) => <div className="ld-rows ld-out ld-sheen" aria-hidden="true">{widths.map((w) => <div className="rowl" key={w}><span className="ld-dot" />{bar("w" + w)}<span className="ld-pill" /></div>)}</div>;
    // The Running mark is the neutral hollow one: no agent is known to work before the list has arrived (as the App's LoadingState).
    return (
      <>
      <header className="pg-head"><div className="pg-row"><h1 className="pg-title">Home</h1></div></header>
      <div className="stage-in wide qh ld-home" data-state={app.s.loading} aria-busy="true">
        <LoadingSwitch app={app} kind="home" />
        <p className="sr" role="status">Opening Home</p>
        <section className="qh-sec" aria-labelledby="qh-needs"><header className="qh-h"><h2 id="qh-needs"><Mark state="you" />Needs you</h2></header>{rows([70, 55])}</section>
        <section className="qh-sec" aria-labelledby="qh-running"><header className="qh-h"><h2 id="qh-running"><Mark state="open" />Running</h2></header>{rows([60, 80, 45])}</section>
      </div>
      </>
    );
  }
  /** The sidebar's project list on the first read: tiles and names wait as outlines, so "No projects yet" is never said before the list is known. */
  function NavLoading() {
    const bar = (w) => <div className={"ld-bar " + w} />;
    return (
      <div className="ld-nav ld-out ld-sheen" aria-hidden="true">
        {[60, 45, 70].map((w) => <div key={w}><div className="rowl"><span className="ld-tile" />{bar("w" + w)}</div>{w === 60 ? <div className="sub">{bar("w70")}{bar("w60")}</div> : null}</div>)}
      </div>
    );
  }
  /** The right sidebar's body while a task or artifact opens: its tabs are real, its body waits. */
  function LoadingRail() {
    return <div className="rs-b ld-rail ld-out ld-sheen" aria-hidden="true"><div className="ld-term"><div className="ld-bar w60" /><div className="ld-bar w80" /><div className="ld-bar w40" /><div className="ld-bar w70" /></div><div className="ld-bar w60" /><div className="ld-bar w40" /></div>;
  }

  /* ── the stage: the step's page, by moment. A step's page is drawn in the Workflow model; a step not reached is one quiet line ── */
  function Stage({ app }) {
    const { s, v } = app;
    const agent = v.agent.name;
    const step = s.route.step;
    const stage = v.stage;
    const idx = STEPS.indexOf(step), cur = stage === "shipped" ? STEPS.length : STEPS.indexOf(stage);
    const P = QL.StepPages;
    let body;
    if (s.loading) body = <LoadingState app={app} kind="task" what={"Opening the " + STEP_LABEL[step]} why="QualityLayer didn't answer within 30 seconds. Nothing was changed, and no agent was started." back={["Home", () => app.go({ view: "home" })]} />;
    else if (s.moment === "new" && step === "discuss") body = <section className="task-preparing"><h1>{agent} is preparing the discussion</h1><p>Your task is ready. The discussion appears here as it is written, and its questions open here in one batch.</p><blockquote>{D().request}</blockquote><p className="dim">You can keep working. QualityLayer notifies you when an answer is needed.</p></section>;
    else if (idx > cur) body = <StepEmpty app={app} step={step} />;
    else if (["discuss", "research"].includes(step) && QL.baseMoment(s.moment) === step + "-q") {
      const count = step === "discuss" ? v.openQ : v.openR;
      body = <div className="sp-page" data-step={step}>
        <section className="sp-move" aria-label="Your move"><BatchCard app={app} step={step} done /></section>
        {count > 0 ? <FoldedDoc app={app} file={D().files.docs[step][0]} status={"Draft · " + count + (count === 1 ? " question open" : " questions open")} read={"Read " + STEP_LABEL[step]} /> : step === "discuss" ? <P.discuss app={app} /> : <P.research app={app} />}
      </div>;
    }
    else if (step === "discuss") body = <P.discuss app={app} />;
    else if (step === "research") body = <P.research app={app} />;
    else if (step === "plan") body = <P.plan app={app} />;
    // Approved and no build session yet: the start card stands on Implement's place.
    else if (step === "outline") body = stage === "outline" && !s.buildWaiting ? <div className="sp-page"><section className="sp-move" aria-label="Your move"><ImplementStart app={app} /></section></div> : <P.outline app={app} />;
    else if (step === "implement") body = <P.implement app={app} />;
    else if (step === "verify") body = <P.verify app={app} />;
    else if (step === "review") body = <ReviewStage app={app} />;
    // The agent's own start-up question (trust this folder, …) shows only in its terminal: the page says so, above whatever it holds.
    // One surface: the Agent tab carries the card while it is in view, the page only when the sidebar is closed or shows another tab.
    const asking = s.run?.state === "starting" && !s.run.recovering && QL.StartupPromptCard && !(s.railOpen && s.railTab === "agent");
    return <div className="stage-in" style={s.reading ? {display:"flex",flexDirection:"column",flex:1,minHeight:0,height:"100%",width:"100%",maxWidth:"none",margin:0} : undefined}>{asking ? <QL.StartupPromptCard app={app} agent={QL.agentNameOf(s.run.agent)} kind={s.run.startup || "trust"} onOpen={() => app.set({ railOpen: true, railTab: "agent", agentView: "terminal" })} /> : null}{body}</div>;
  }

  function BodyInline({ text }) {
    return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|_[^_]+_)/g).map((p, i) => (p.startsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith("`") ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith("[") ? <a key={i} href={p.slice(p.indexOf("](") + 2, -1)} onClick={(e) => e.preventDefault()}>{p.slice(1, p.indexOf("]("))}</a> : p.startsWith("_") && p.endsWith("_") && p.length > 2 ? <em key={i} className="dim">{p.slice(1, -1)}</em> : p));
  }
  function BodyMarkdown({ lines }) {
    const out = []; let i = 0, k = 0;
    const key = () => "b" + k++;
    while (i < lines.length) {
      const l = lines[i];
      if (l.startsWith("```")) { const lang = l.slice(3); const body = []; i++; while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]); i++; out.push(<pre key={key()} className={lang}>{body.map((b, j) => <span key={j} className={lang === "diff" ? (b.startsWith("+") ? "add" : b.startsWith("-") ? "del" : "ctx") : undefined}>{b + "\n"}</span>)}</pre>); continue; }
      if (l.startsWith("## ")) { out.push(<h2 key={key()}>{l.slice(3)}</h2>); i++; continue; }
      if (l.startsWith("### ")) { out.push(<h3 key={key()}>{l.slice(4)}</h3>); i++; continue; }
      if (l.startsWith("- ")) { const items = []; while (i < lines.length && lines[i].startsWith("- ")) items.push(lines[i++].slice(2)); out.push(<ul key={key()}>{items.map((x, j) => <li key={j}><BodyInline text={x} /></li>)}</ul>); continue; }
      if (l.trim() === "") { i++; continue; }
      out.push(<p key={key()}><BodyInline text={l} /></p>); i++;
    }
    return <div className="md">{out}</div>;
  }

  /* ── records/memory-activity.md: the lessons each step used and saved, by name ── */
  // Each title opens that lesson in Settings → Memory; a lesson no longer saved has no title to open.
  function MemoryRecordReader({ app }) {
    const M = D().files.memory;
    const cur = app.v.stage === "shipped" ? STEPS.length : STEPS.indexOf(app.v.stage);
    const steps = M.steps.filter((x) => STEPS.indexOf(x.step) <= cur && x.used.length + x.saved.length + (x.kept || []).length > 0);
    const distinct = (key) => new Set(steps.flatMap((x) => x[key].map((l) => l.id))).size;
    const open = (id) => {
      app.set((p) => ({ config: Object.assign({}, p.config, { memoryLessonOpen: id }) }));
      app.go({ view: "settings", tab: "memory" });
    };
    // As MemoryRecord.tsx inside RecordReader.tsx: the record's own crumb (Back to the step, the file, Read only), then 680 px of lessons by name.
    const row = (kind, l) => (
      <li key={kind + l.id} className="mrec-row">
        <span className="mrec-kind">{kind}</span>
        {l.title === null ? <span className="mrec-gone">This lesson is no longer saved</span> : <button type="button" className="mrec-link" onClick={() => open(l.id)}>{l.title}</button>}
        {/* A lesson about you says so after its title; it applies in every repository. */}
        {l.about === "you" ? <span className="mrec-yours">Yours</span> : null}
      </li>
    );
    const kept = steps.flatMap((x) => x.kept || []);
    const savedIds = new Set(steps.flatMap((x) => x.saved.map((l) => l.id)).concat(kept.filter((k) => k.kind === "Saved").map((k) => k.id)));
    const n = (kind) => kept.filter((k) => k.kind === kind).length;
    const extra = [["Revised", "revised"], ["Retired", "retired"], ["Still holds", "still holds"]].filter(([kind]) => n(kind) > 0).map(([kind, words]) => " · " + n(kind) + " " + words).join("");
    const usedN = distinct("used");
    return (
      <div className="main" style={{ minHeight: 0 }}>
        <section className="ir-record-reader" aria-label="Read-only agent record" data-testid="record-reader" ref={app.readerRef}>
          <div className="rs-crumb"><button type="button" className="back" onClick={() => app.unread()}>Back to the step</button><span className="fname">memory-activity.md</span><span>Read only</span></div>
          <div className="mrec" data-testid="memory-record" id="memory-record" data-screen-label="Task memory record">
            <h2>Memory</h2>
            {steps.length === 0 ? <p className="mrec-dim">No lessons used yet.</p> : <p className="mrec-dim">{usedN + (usedN === 1 ? " lesson" : " lessons")} used · {savedIds.size} saved{extra}</p>}
            {steps.map((x) => (
              <section key={x.step} className="mrec-step">
                <h3>{STEP_LABEL[x.step]}</h3>
                <ul className="mrec-list">{x.used.map((l) => row("Used", l))}{x.kept && x.kept.length ? null : x.saved.map((l) => row("Saved", l))}</ul>
                {/* What Verify did to the project's lessons, by name: saved, revised, retired, or read again and still holding. */}
                {x.kept && x.kept.length ? (
                  <div className="mrec-kept" data-testid="kept-at-review">
                    <h4>Kept at Verify</h4>
                    <p>At Verify the agent checked this task's decisions against the lessons they touch, so the project's memory matches what was built.</p>
                    <ul>{x.kept.map((k) => (
                      <li key={k.kind + k.id}><span className="mrec-k">{k.kind}</span><span className="mrec-b"><span className="mrec-t"><button type="button" className="mrec-link" onClick={() => open(k.id)}>{k.title}</button></span>{k.kind !== "Saved" && k.why ? <span className="mrec-why">{k.why}</span> : null}</span></li>
                    ))}</ul>
                  </div>
                ) : null}
              </section>
            ))}
            <p className="mrec-note">Project lessons are historical evidence. Required instructions and the approved plan remain authoritative.</p>
          </div>
        </section>
      </div>
    );
  }

  /**
   * The whole document: every section in file order, the lead sections as the step page draws them and the
   * working sections rendered from their Markdown after them, with an outline that dims the working sections.
   * The three reviews are the only other Markdown files; they open here too.
   */
  function CurrentReaderHtml({ html, doc, theme }) {
    const host = useRef(null);
    const [error, setError] = useState(null);
    useEffect(() => {
      const nodes = Array.from(host.current?.querySelectorAll("[data-reader-diagram]") || []);
      if (!nodes.length) return;
      let live = true;
      const viewers = [];
      QL.loadReaderDiagramViewer().then((viewer) => {
        if (!live) return;
        for (const node of nodes) {
          const index = Number(node.dataset.readerDiagram);
          const source = QL.readerDiagramSources[doc.sourceSha256]?.[index];
          if (source === undefined || !doc.diagrams?.[theme]?.[index]) throw new Error("The recorded Reader diagram is unavailable");
          viewers.push(viewer.mount(node, { source, theme, drawings: Object.fromEntries(Object.entries(doc.diagrams).map(([mode, diagrams]) => [mode, diagrams[index]])) }));
        }
        setError(null);
      }).catch((cause) => { if (live) setError(String(cause)); });
      return () => { live = false; viewers.forEach((viewer) => viewer.unmount()); };
    }, [html, doc.sourceSha256, theme]);
    return <>{error ? <p role="alert">{error}</p> : null}<div className="model-reader-markdown" style={{ position: "static", inset: "auto", display: "block", padding: 0, background: "transparent", gridColumn: "auto", placeItems: "normal" }} ref={host} dangerouslySetInnerHTML={{ __html: html }} /></>;
  }

  function CurrentReaderAgents({ app, doc }) {
    const [open, setOpen] = React.useState(false);
    const jump = app.s.target === "for-agents" && app.s.readerAgentsJump?.file === doc.file ? app.s.readerAgentsJump.n : 0;
    React.useEffect(() => { if (jump > 0) setOpen(true); }, [jump]);
    return <section id="for-agents" className="model-reader-agents" tabIndex={-1} aria-label="For agents" data-testid="reader-agents">
      <div className="model-reader-agents-head"><h2><Icon name="bot" size={16} />For agents</h2><span className="model-reader-agents-chip">not approved</span><Btn sm aria-expanded={open} aria-controls="reader-agents-body" onClick={() => setOpen(!open)}><Icon name={open ? "chevron-down" : "chevron-right"} size={14} />{open ? "Hide" : "Show"}</Btn></div>
      <p className="model-reader-agents-path" title={doc.agents.file}>{doc.agents.file}</p>
      <div id="reader-agents-body" aria-live="polite">{open ? <><p className="model-reader-agents-note">Changes nothing agreed; where it differs from the step file above, the step file wins.</p><CurrentReaderHtml html={doc.agents.html} doc={doc.agents} theme={app.s.theme} /></> : null}</div>
    </section>;
  }

  function Reader({ app, page }) {
    if (!page && app.s.route.file === "records/memory-activity.md") return <MemoryRecordReader app={app} />;
    if (!page && app.s.route.file === "records/checks.md") return (
      <div className="main" style={{ minHeight: 0 }}>
        <div className="rbar"><Btn sm quiet className="back" onClick={() => app.unread()}>Back to the step</Btn><code className="rpath">records/checks.md</code><span className="dim">Read only</span></div>
        <div className="reader"><div className="rdr-wrap" ref={app.readerRef}><div className="rdr">
          <h1>Checks</h1>
          <BodyMarkdown lines={[
            "- all · working tree (base 7bd83f4) · `bun run typecheck` · reused: nothing changed since it passed at 14:06",
            "- all · isolated copy (base 7bd83f4) · `bun run lint` · exit 0 · 1.4s · on a clean copy of HEAD plus this task's own files (in the checkout: exit 1; left out 1 file that is not this task's: src/billing/preview.ts)",
            "- scans · 7bd83f4 · gitleaks 8.30.0 · secrets · 18 files · none found",
            "## Earlier checks",
            "- 92584c1 · `bun run typecheck` · exit 0 · 3.1s",
          ]} />
        </div></div></div>
      </div>
    );
    const { s } = app;
    const t = D();
    const f = t.files;
    // page: the Plan's questions or reading, which is this same Reader on the step's own file.
    const file = page ? QL.currentReaderFile?.(s.route.step, s.route.file) || f.docs[s.route.step][0] : s.route.file || "01-plan.md";
    const currentDoc = QL.currentReaderDocument?.(file, app) || null;
    const step = currentDoc ? currentDoc.step : STEPS.find((st) => f.docs[st][0] === file) || null;
    const lead = [];
    if (currentDoc) {
      lead.push(...currentDoc.sections.map((section) => [section.id, section.name]), ...(currentDoc.agents ? [["for-agents", "For agents", "not approved"]] : []));
    }
    const review = f.reviews.find((r) => r.file === file) || null;
    const reviewDoc = {
      "reviews/plan.md": ["Second opinion on the Plan · Codex, GPT-6.1 Sol", t.plan.findings.length + " changes asked. Each finding carries the planner's answer: Taken, Kept with a reason, or Ask when only you can decide. The Plan's Reviewed by line is drawn from this file.", t.plan.findings.map((x) => x.n + ". " + x.where + " · " + x.what + "  Answer: Taken · " + x.taken)],
      "reviews/verify.md": ["Second opinion on the change · Codex, GPT-6.1 Sol", "4 changes asked. Another vendor read the diff for what would break. The independent review proves Done means, so this review skipped that.", ["1. services/aggregator/src/windows.ts · a retry that arrived after its window closed was counted in the next window too  Answer: Taken · the dedupe key outlives its window by seven days", "2. services/invoicing/src/proration.ts · proration rounded half a cent down  Answer: Taken · it rounds half up, as seat invoices do", "3. tests/invoicing/tiers.test.ts · the test built its expected prices from the same pricing table as the code  Answer: Taken · the expected prices are written out by hand", "4. services/gateway/src/meter.ts · the gateway reads the plan on every request  Answer: Kept · the plan is cached for 60 s, so the read is a cache hit"]],
    }[file];
    let doc;
    if (currentDoc) doc = <article className="doc rdr model-current-reader" id={"doc-" + currentDoc.step}>
      <h1>{currentDoc.title}</h1>
      {currentDoc.sections.map((section) => {
        const html = section.html;
        return <section key={section.id} id={section.id} className="blk">
          <h2>{section.name}</h2>
          {section.name === "Summary" ? <div className="blk" id="p-summary"><CurrentReaderHtml html={html} doc={currentDoc} theme={s.theme} /></div> : <CurrentReaderHtml html={html} doc={currentDoc} theme={s.theme} />}
          {section.name === "Interface" ? t.plan.artifacts.map((artifact) => <ArtifactInCard key={artifact.id} app={app} id={artifact.id} />) : null}
        </section>;
      })}
      {currentDoc.agents ? <CurrentReaderAgents key={file + ":" + currentDoc.sourceMoment} app={app} doc={currentDoc} /> : null}
    </article>;
    else if (step) return <div className="main" style={{ minHeight: 0 }}><div className="reader noline"><div className="rdr-wrap" ref={app.readerRef}>{React.createElement(QL.StepPages[step], { app })}</div></div></div>;
    else if (reviewDoc) doc = (
      <div className="rdr">
        <h1>{reviewDoc[0]}</h1>
        <div className="meta">a review, as the reviewer wrote it · {file}</div>
        <p className="dim">{reviewDoc[1]}</p>
        <ol className="agent-lines">{reviewDoc[2].map((x, i) => <li key={i}>{x.replace(/^\d+\. /, "")}</li>)}</ol>
      </div>
    );
    else doc = (
      <div className="rdr">
        <h1>{file}</h1>
        <div className="meta">a file in the task folder</div>
        <p className="dim">The task folder holds three documents, the artifacts, the reviews and the records. Everything else is the build's own output.</p>
      </div>
    );
    const back = s.readFrom || { label: "Back to " + STEP_LABEL[s.route.step] };
    const hasOutline = lead.length > 0;
    // Sections shows or hides the outline: a column at desktop width, a menu on a phone.
    const narrow = app.width <= 640;
    const secOn = hasOutline && (s.secOpen == null ? !narrow : s.secOpen);
    const path = "docs/plans/" + t.slug + "/" + file;
    const outline = (close) => (
      <>
        <div className="otl-h">On this page</div>
        {lead.map(([id, l, n]) => <button key={id} type="button" className={s.target === id ? "on" : ""} onClick={() => { if (id === "for-agents" && currentDoc?.agents) app.set((before) => ({ readerAgentsJump: { file, n: (before.readerAgentsJump?.n || 0) + 1 } })); app.jump(id); close && close(); }}>{id === "for-agents" ? <><Icon name="bot" size={13} />{l}</> : l}{n ? <span>{n}</span> : null}</button>)}
      </>
    );
    const closePop = () => app.set({ pop: null });
    const copyItem = (l, n, fn, icon = "copy") => <button type="button" className="mi" onClick={() => { closePop(); fn(); }}><Icon name={icon} size={14} /><span>{l}</span><span className="n">{n}</span></button>;
    return (
      <div className="main" style={{ minHeight: 0 }}>
        <div className="rbar" id={window.QL_REVIEW_RETURN_PREVIEW && review ? "review-return" : undefined}>
          {page ? null : <Btn sm quiet className="back" icon="arrow-left" aria-label={back.label} onClick={() => app.unread()}><span className="bl">{back.label}</span> <kbd>Esc</kbd></Btn>}
          {window.QL_REVIEW_RETURN_PREVIEW && review ? <span className="dim">Reviewed by Codex</span> : null}
          <Icon name="file-text" size={14} />
          <code className="rpath" title={path}>{file}</code>
          {review ? <span className="dim rabout" style={{ fontSize: 12.5 }}>about <button type="button" className="lnk" onClick={() => app.openFile(f.docs[review.step][0])}>{f.docs[review.step][0]}</button></span> : null}
          <span className="sp" />
          {hasOutline ? (
            <span className="ranchor">
              <Btn sm icon="list" data-pop-anchor aria-expanded={secOn} aria-pressed={narrow ? undefined : secOn} onClick={() => app.set({ secOpen: !secOn })}>Sections</Btn>
              {narrow && secOn ? <QL.Popover open onClose={() => app.set({ secOpen: false })} style={{ width: 280, maxHeight: 420, overflow: "auto" }}><nav className="otl otl-pop" aria-label="On this page">{outline(() => app.set({ secOpen: false }))}</nav></QL.Popover> : null}
            </span>
          ) : null}
          <span className="ranchor">
            <Btn sm icon="copy" className="copy" data-pop-anchor aria-label="Copy" aria-haspopup="menu" aria-expanded={s.pop === "rcopy"} onClick={() => app.togglePop("rcopy")}><span className="bl">Copy</span><Icon name="chevron-down" size={13} /></Btn>
            <QL.Popover open={s.pop === "rcopy"} onClose={closePop} style={{ width: 260 }}>
              <div className="menu">
                {copyItem("Copy as Markdown", currentDoc?.step === "plan" && currentDoc.kind === "people" ? "Jira, GitHub, Linear · names only; plan export writes picture files" : "Jira, GitHub, Linear", () => app.toast(currentDoc ? "Prototype: Copy as Markdown. No clipboard content changed." : "Copied " + file + " as Markdown"))}
                {copyItem("Copy formatted", "Confluence, Docs, Notion, Word · pictures included", () => app.toast(currentDoc ? "Prototype: Copy formatted. No clipboard content changed." : "Copied " + file + " as rich text"))}
                {currentDoc?.agents ? copyItem("Copy for an agent", "The step file, then its agents’ file", () => app.toast("Prototype: Copy for an agent. No clipboard content changed."), "bot") : null}
                {currentDoc?.kind === "people" && currentDoc.step === "plan" && QL.currentReaderHasBuildPrompt?.(app) ? copyItem("For another agent", "A prompt that starts the build in any agent", () => app.toast("Prototype: For another agent. No clipboard content changed."), "square-terminal") : null}
                <div className="menu-sep" />
                {copyItem("Copy path", "", () => app.copy("path", path))}
              </div>
            </QL.Popover>
          </span>
        </div>
        <div className={"reader" + (secOn && !narrow ? "" : " noline")}>
          {secOn && !narrow ? <nav className="otl" aria-label="On this page">{outline()}</nav> : null}
          <div className="rdr-wrap" ref={app.readerRef}>
            {doc}
          </div>
        </div>
      </div>
    );
  }

  /* ── an artifact at full size ── */
  /* The canvas: every artifact of the task as an artboard, found by name, compared side by side. */
  function ArtifactCanvas({ app, current, theme, onFocus, onClose }) {
    const all = D().plan.artifacts;
    const [q, setQ] = useState("");
    const [compare, setCompare] = useState([]);
    const [scale, setScale] = useState(33);
    const [fitted, setFitted] = useState(true);
    const room = React.useRef(null);
    const shown = all.filter((d) => (compare.length === 0 || compare.includes(d.id)) && (d.title + " " + d.what).toLowerCase().includes(q.toLowerCase()));
    /* As the App's fit: the boards fill the room's width, two to a row, 10 % to 100 %. */
    const fit = () => {
      const w = (room.current && room.current.clientWidth) || 900;
      const columns = w < 700 ? 1 : Math.min(shown.length || 1, 2);
      const pad = w < 600 ? 32 : 64;
      setScale(Math.round(Math.max(0.1, Math.min(1, (w - pad - (columns - 1) * 32 - 2) / (1280 * columns))) * 100));
      setFitted(true);
    };
    React.useLayoutEffect(() => { if (fitted) fit(); }, [fitted, shown.length, compare.length]);
    return (
      <section className="dw" aria-label="Artifact canvas">
        <div className="dw-tools dw-bar" role="toolbar" aria-label="Canvas tools">
          <IconBtn icon="arrow-left" label="Back to artifact" side="right" onClick={onClose} />
          <b className="dw-nm">Compare</b><span className="dw-n" role="status" aria-label={shown.length + " artboards"}>{shown.length}</span>
          <span className="tb-sep" />
          <fieldset className="dw-pick" aria-label="Artboards to compare">
            {all.map((d) => { const on = compare.includes(d.id); return <button key={d.id} type="button" className="dw-chip" aria-pressed={on} title={d.title} onClick={() => setCompare((l) => on ? l.filter((x) => x !== d.id) : l.concat(d.id))}><Icon name="frame" size={14} /><span>{d.title}</span></button>; })}
          </fieldset>
          <label className="dw-find"><Icon name="search" size={14} /><input type="search" aria-label="Find artifacts" placeholder="Find" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <span className="artifact-header-zoom" role="group" aria-label="Zoom"><IconBtn icon="zoom-out" label="Zoom canvas out" onClick={() => { setFitted(false); setScale((z) => Math.max(10, z - 10)); }} /><button type="button" className="btn sm" aria-label={fitted ? "Fit canvas" : scale + " %, fit canvas"} title="Fit the width" onClick={fit}>{fitted ? "Fit" : scale + "%"}</button><IconBtn icon="zoom-in" label="Zoom canvas in" onClick={() => { setFitted(false); setScale((z) => Math.min(150, z + 10)); }} /></span>
        </div>
        <div className="dw-room" ref={room} tabIndex={0} aria-label="Artboards, scroll to pan">
          {shown.length === 0 ? <div className="nav-empty">No artifacts match your search.</div> : null}
          <div className="dw-boards">
            {shown.map((d) => (
              <section key={d.id} className="dw-board" aria-label={d.title}>
                <button type="button" className="dw-name" onClick={() => onFocus(d.id)} title={"Open " + d.title}><span>{d.title}</span></button>
                <div className="dw-frame" style={{ width: 1280 * scale / 100, height: 800 * scale / 100 }}>
                  <iframe title={d.title} srcDoc={QL.artifactDocuments[d.id]} tabIndex={-1} style={{ width: 1280, height: 800, transform: "scale(" + scale / 100 + ")" }} data-theme={theme} onLoad={(e) => { try { e.target.contentDocument.documentElement.dataset.theme = theme; } catch (err) {} }} />
                  <button type="button" className="dw-open" aria-label={"Focus " + d.title} onClick={() => onFocus(d.id)} />
                </div>
                <p className="dim">{d.what}</p>
              </section>
            ))}
          </div>
        </div>
      </section>
    );
  }

  /* Artifact details: what the artifact is for, its source and its history; duplicate, rename or delete it. */
  function ArtifactManage({ app, d, onClose, lasting = false }) {
    const [tab, setTab] = useState(app.s.dm === "history" ? "history" : "details");
    const [title, setTitle] = useState(d.title);
    const [name, setName] = useState(d.id + "-alternative");
    const [sure, setSure] = useState(false);
    const revs = [["now", "Claude Code · " + fmt.ago(Date.now() - d.at) + " ago", "the current artifact"], ["r2", "Claude Code · 3 h ago", "before your feedback on the header"], ["r1", "Claude Code · yesterday", "first draft"]];
    return (
      <aside className="dw-manage" aria-label="Artifact details">
        <div className="dw-mh"><b>Artifact details</b><IconBtn icon="x" label="Close details" onClick={onClose} /></div>
        <Seg value={tab} options={[{ value: "details", label: "Details" }, { value: "source", label: "Source" }, { value: "history", label: "History" }]} onChange={setTab} />
        {lasting && tab === "details" && <p>Rename, duplicate or delete it from the Library.</p>}
        {tab === "details" ? (
          <div className="dw-form">
            <label>Title<input readOnly={lasting} className="field" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label>Purpose<textarea readOnly={lasting} className="field" rows={3} defaultValue={d.what} /></label>
            {!lasting && <><Btn sm onClick={() => app.toast("Saved. The agent sees the new title and purpose.")}>Save details</Btn>
            <div className="menu-sep" />
            <label>New artifact name<input className="field mono" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <div className="row"><Btn sm onClick={() => app.toast("Duplicated as " + name + ". The original stays as it is.")}>Duplicate</Btn><Btn sm quiet onClick={() => app.toast("Renamed to " + name + ". Feedback and links follow it.")}>Rename</Btn></div>
            <div className="menu-sep" />
            {sure ? <div className="row"><span className="dim">Delete {d.file.split("/").at(-1)}? {Array.isArray(d.pages) ? "Only this page moves to version history." : "Restore this draft from Artifacts › Archived › Recently deleted."}</span><Btn sm danger className="delete-confirm" onClick={() => { setSure(false); app.toast("In the App this deletes the artifact. The model keeps it."); }}>Delete</Btn><Btn sm quiet onClick={() => setSure(false)}>Keep it</Btn></div> : <Btn sm quiet icon="trash-2" onClick={() => setSure(true)}>Delete…</Btn>}</>}
          </div>
        ) : tab === "source" ? (
          <div className="dw-form"><textarea className="field mono" rows={12} aria-label="HTML source" defaultValue={"<!doctype html>\n<html lang=\"en\">\n<!-- " + d.file + " -->\n…"} /><Btn sm onClick={() => app.toast("Saved. A wrong edit is one restore away in History.")}>Save source</Btn><span className="dim">Source is checked before saving. History keeps earlier versions for restoration.</span></div>
        ) : (
          <ul className="dw-hist">{revs.map(([id, who, what]) => <li key={id}><span><b>{who}</b><br /><span className="dim">{what}</span></span>{id === "now" ? <span className="dim">Current</span> : <span className="row"><Btn sm quiet onClick={() => app.toast("Opens beside the page as it is now: Before, Split, Side-by-Side or After.")}>Open and compare</Btn><Btn sm quiet onClick={() => app.toast("Restored. The current version is kept in History.")}>Restore</Btn></span>}</li>)}</ul>
        )}
      </aside>
    );
  }

  /* Share › Link (export/ShareLinkForm.tsx, ShareLinkMade.tsx) in the drawn viewers. artifact-export.html mounts the App's own card. */
  function ShareLinkModel({ pages }) {
    const [who, setWho] = useState("password"), [made, setMade] = useState(false);
    const locked = who === "password", copy = locked ? "Copy link and password" : "Copy link";
    if (made) return <>
      <div className="artifact-export-result" role="status"><Icon name="circle-check" size={16}/><span style={{ flex: 1 }}>{locked ? "Link ready, with password" : "Link ready"}</span><Btn sm quiet onClick={() => setMade(false)}><Icon name="link" size={13}/>New link</Btn></div>
      <span className="artifact-export-file"><span className="mono">quiet-harbour-1a2b3c4.shipstatic.com</span><Icon name="copy" size={14}/><Icon name="external-link" size={14}/></span>
      {locked ? <span className="artifact-export-file"><span className="mono">6HKdaq-hmvwst-ScSr54-2qktaR</span><Icon name="copy" size={14}/></span> : null}
      <Btn pri className="artifact-export-go"><Icon name="copy" size={15}/>{copy}</Btn>
      <span className="artifact-export-file"><Icon name="clock" size={14}/><span>Ends 30 December</span><Btn sm>Keep on ShipStatic<Icon name="external-link" size={13}/></Btn></span>
    </>;
    return <>
      <Seg label="Who can open it" value={who} onChange={setWho} options={[{ value: "anyone", label: "Anyone with the link", icon: "globe" }, { value: "password", label: "With password", icon: "lock" }]}/>
      {locked ? <span className="artifact-export-file"><span className="mono">6HKdaq-hmvwst-ScSr54-2qktaR</span><Icon name="refresh-cw" size={14}/></span> : null}
      <span className="artifact-export-file"><Icon name="file-text" size={14}/><span>{pages > 1 ? "All " + pages + " pages" : "The page"}</span></span>
      <span className="artifact-export-file"><Icon name="clock" size={14}/><span>Stored at ShipStatic for about 3 days</span></span>
      <Btn pri className="artifact-export-go" onClick={() => setMade(true)}><Icon name="link" size={15}/>Create link</Btn>
    </>;
  }

  function ArtifactExportModel({ app, title, pages = 1 }) {
    const root = useRef(null), trigger = useRef(null), timer = useRef(null);
    const [format, setFormat] = useState("html"), [scope, setScope] = useState("all"), [status, setStatus] = useState("");
    const [failNext, setFailNext] = useState(new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("export") === "error");
    const [way, setWay] = useState("link");
    const open = app.s.pop === "artifact-export";
    const choices = [["html", "globe", "HTML", "Opens offline"], ["pdf", "file-text", "PDF", "Document"], ["png", "image", "Images", "PNG per page"], ["markdown", "hash", "Markdown", "With pictures"]];
    const selected = choices.find(([id]) => id === format);
    const extension = format === "markdown" || (format === "png" && scope === "all" && pages > 1) ? "zip" : format;
    const filename = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "." + extension;
    const close = () => { clearTimeout(timer.current); app.set({ pop: null }); trigger.current?.focus({ preventScroll: true }); };
    useEffect(() => {
      if (!open) return;
      requestAnimationFrame(() => root.current?.querySelector('input:checked')?.focus());
      const outside = event => { if (!root.current?.contains(event.target)) close(); };
      const key = event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } };
      document.addEventListener("pointerdown", outside); document.addEventListener("keydown", key, true);
      return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", key, true); clearTimeout(timer.current); };
    }, [open]);
    return <span ref={root} className="artifact-model-export dv-menu">
      <button ref={trigger} type="button" className="btn sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => app.togglePop("artifact-export")}><Icon name="share" size={14}/>Share</button>
      {open ? <section className="pop artifact-export-card" role="dialog" aria-label="Share">
        <div className="artifact-export-head"><b>Share</b><span title={title}>{title}</span><IconBtn icon="x" label="Close share" onClick={close}/></div>
        <Seg label="Share as" value={way} onChange={setWay} options={[{ value: "link", label: "Link", icon: "link" }, { value: "file", label: "File", icon: "download" }]}/>
        {way === "link" ? <ShareLinkModel pages={pages}/> : <><fieldset className="artifact-export-formats" disabled={status === "busy"}><legend className="sr">Format</legend>{choices.map(([id, icon, label, hint]) => <label key={id} data-selected={format === id}><input type="radio" name="artifact-export-format" value={id} checked={format === id} onChange={() => { setFormat(id); setStatus(""); }}/><Icon name={icon} size={20}/><b>{label}</b><small>{hint}</small></label>)}</fieldset>
        {pages > 1 ? <fieldset className="artifact-export-scope" disabled={status === "busy"}><legend>Pages</legend>{[["current", "This page"], ["all", "All " + pages]].map(([id, label]) => <label key={id}><input type="radio" name="artifact-export-pages" checked={scope === id} onChange={() => { setScope(id); setStatus(""); }}/>{label}</label>)}</fieldset> : null}
        <div className="artifact-export-file"><Icon name={selected[1]} size={16}/><span title={filename}>{filename}</span><small>{scope === "all" ? pages : 1} {format === "png" ? "image" : "page"}{scope === "all" && pages > 1 ? "s" : ""}</small></div>
        {status === "error" ? <p role="alert" className="artifact-export-error">Could not export. Try again.</p> : null}
        {status === "done" ? <div className="artifact-export-result" role="status"><Icon name="circle-check" size={16}/><span>Download started · simulated</span><Btn sm quiet onClick={() => setStatus("")}>Export again</Btn></div> : <Btn pri className="artifact-export-go" disabled={status === "busy"} onClick={() => { setStatus("busy"); timer.current = setTimeout(() => { setStatus(failNext ? "error" : "done"); setFailNext(false); }, 350); }}><Icon name="download" size={15}/>{status === "busy" ? "Exporting…" : "Export " + (format === "png" ? "images" : selected[2])}</Btn>}</>}
      </section> : null}
    </span>;
  }

  function ArtifactWidth({ app }) {
    const { artifactDevice: width, pop } = app.s;
    const show = value => app.set({ artifactDevice: value, pop: null });
    return <span className="dv-menu">
      <IconBtn icon={width === 390 ? "smartphone" : "monitor"} label={"Preview width: " + (typeof width === "number" ? width + " px" : "Desktop")} aria-expanded={pop === "artifact-width"} onClick={() => app.togglePop("artifact-width")} />
      {pop === "artifact-width" ? <div className="pop menu">
        <QL.MenuItem icon="monitor" onClick={() => show("desk")}>Desktop</QL.MenuItem>
        <QL.MenuItem icon="tablet" onClick={() => show(768)}>Tablet · 768 px</QL.MenuItem>
        <QL.MenuItem icon="smartphone" onClick={() => show(390)}>Phone · 390 px</QL.MenuItem>
        <form onSubmit={event => { event.preventDefault(); show(Number(event.currentTarget.elements.width.value)); }}>
          <label>Custom <input name="width" type="number" min="240" max="3840" required defaultValue={typeof width === "number" ? width : 1280} /> px</label>
          <button type="submit" className="btn sm">Apply</button>
        </form>
      </div> : null}
    </span>;
  }

  function ArtifactViewer({ app }) {
    const { s } = app;
    const d = D().plan.artifacts.find((x) => x.id === s.route.artifactId) || D().plan.artifacts[0];
    const ref = useRef(null);
    const zoom = s.artifactZoom;
    const setZoom = (value) => app.set({ artifactZoom: typeof value === "function" ? value(zoom) : value });
    const theme = s.artifactTheme || s.theme;
    const setTheme = (value) => app.set({ artifactTheme: value });
    const device = s.artifactDevice;
    const [canvas, setCanvas] = useState(s.dm === "canvas");
    const [selectedWords, setSelectedWords] = useState(null), [dragMark, setDragMark] = useState(null);
    const feedbackButton = useRef(null);
    const [manage, setManage] = useState(s.dm === "details" || s.dm === "history");
    const openMark = (mark) => {
      app.set({ artifactCommenting: false, artifactSpot: null }); setSelectedWords(null); setDragMark(null);
      if (QL.askInlineOpen) QL.askInlineOpen(Object.assign({ kind: "artifact", page: d.file || d.id + ".html", place: d.title, section: "artifact", rects: [] }, mark));
      else app.askAgent({ artifact: d, page: d.file || d.id + ".html", section: mark.section || "selection", revision: "local-current", quote: mark.quote, ...(mark.region ? { region: mark.region } : {}) });
    };
    const startMark = event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      setDragMark({ x: event.clientX, y: event.clientY, toX: event.clientX, toY: event.clientY });
    };
    const finishMark = event => {
      if (!dragMark) return;
      const f = ref.current, r = f.getBoundingClientRect(), scale = r.width / f.offsetWidth;
      const x = Math.round((dragMark.x - r.left) / scale), y = Math.round((dragMark.y - r.top) / scale);
      const region = Math.abs(event.clientX - dragMark.x) + Math.abs(event.clientY - dragMark.y) > 6;
      const el = f.contentDocument?.elementFromPoint(x, y), section = el?.closest('[data-screen-label]');
      openMark({ section: section?.id || "spot-" + x + "-" + y, place: d.title + (section ? " › " + section.dataset.screenLabel : ""), quote: (el?.textContent || d.title).trim().slice(0, 300), point: { x: event.clientX, y: event.clientY + 12 }, ...(region ? { region: { x: Math.min(x, Math.round((event.clientX-r.left)/scale)), y: Math.min(y, Math.round((event.clientY-r.top)/scale)), w: Math.round(Math.abs(event.clientX-dragMark.x)/scale), h: Math.round(Math.abs(event.clientY-dragMark.y)/scale) }, box: { x: Math.min(dragMark.x,event.clientX), y: Math.min(dragMark.y,event.clientY), w: Math.abs(event.clientX-dragMark.x), h: Math.abs(event.clientY-dragMark.y) } } : { pin: { x: event.clientX, y: event.clientY } }) });
    };
    useEffect(() => {
      const f = ref.current; if (!f) return;
      let doc;
      const words = () => {
        const selection = doc?.getSelection(), quote = selection?.toString().trim();
        if (s.artifactCommenting || !quote || quote.length < 3 || !selection.rangeCount) { setSelectedWords(null); return; }
        const frame = f.getBoundingClientRect(), scale = frame.width / f.offsetWidth;
        const rects = Array.from(selection.getRangeAt(0).getClientRects()).filter(r => r.width > 0).map(r => ({ x: frame.left + r.left * scale, y: frame.top + r.top * scale, w: r.width * scale, h: r.height * scale }));
        if (rects.length) setSelectedWords({ quote: quote.slice(0, 600), rects });
      };
      const apply = () => { try { doc = f.contentDocument; doc.documentElement.dataset.theme = theme; doc.addEventListener("selectionchange", words); doc.addEventListener("scroll", () => setSelectedWords(null), { once: true }); } catch (e) {} };
      f.addEventListener("load", apply); apply();
      return () => { f.removeEventListener("load", apply); doc?.removeEventListener("selectionchange", words); };
    }, [theme, d.id, canvas, s.artifactCommenting]);
    useEffect(() => { app.set({ artifactCommenting: false, artifactSpot: null }); setSelectedWords(null); }, [d.id]);
    const back = s.readFrom || { label: "Back to " + STEP_LABEL[s.route.step || "plan"] };
    // A working draft of this task, never the Library's copy: what it drafts on links to that artifact, and Save to library is one step away.
    const base = QL.draftOf(d.id, s);
    const baseRec = base && !base.gone ? (s.lib || []).find((x) => x.id === base.id) : null;
    const saveToLibrary = () => { QL._libReturn = document.activeElement; app.set({ pop: null, dialog: "lib-save", libTarget: { draft: d.id } }); };
    const relation = (
      <span className="dv-rel">
        <span className="dv-kind" title="A working artifact of this task. It stays in this task's Files until you save it to the Library or Verify folds it in.">Draft</span>
        {baseRec ? <button type="button" className="dv-on" title={"Open " + baseRec.title + " in the Library"} onClick={() => QL.openLibrary(app, baseRec, { page: base.pages[0] || null })}><Icon name="layers" size={13} /><span className="dv-on-t">on {baseRec.title}{base.pages.length ? " › " + base.pages.join(", ") : ""}{base.archived ? " (archived)" : ""}</span></button>
          : base && base.gone ? <span className="dv-on off">its base was deleted</span>
          : <button type="button" className="dv-on" onClick={saveToLibrary}>not in the Library · Save…</button>}
      </span>
    );
    if (canvas)
      return (
        <div className="main" style={{ minHeight: 0 }}>
          <ArtifactCanvas app={app} current={d.id} theme={theme} onClose={() => setCanvas(false)} onFocus={(id) => { setCanvas(false); app.set({ route: Object.assign({}, s.route, { artifactId: id }) }); }} />
        </div>
      );
    return (
      <div className="main" style={{ minHeight: 0 }}>
        <div className="dv-bar compact-tools" id="artifact-header" data-screen-label="Task artifact · its bar and Back to the step">
          {/* Back to the step is a real button first in the bar; the title names this draft and its page once. */}
          <Btn sm icon="arrow-left" className="dv-back" onClick={() => app.unread()}>{back.label}</Btn>
          <span className="dv-title" title={d.title + (base && base.pages.length ? " · " + base.pages[0] : "")}><b>{d.title}</b></span>
          {relation}
          <span className="sp" />
          <ArtifactWidth app={app} />
          <span className="artifact-header-zoom zoom-group" role="group" aria-label="Zoom"><IconBtn icon="zoom-out" label="Zoom out · −" onClick={() => setZoom((z) => Math.max(25, z - 25))} /><button type="button" className="btn sm" aria-label={zoom === 100 ? "Fit the width" : zoom + " %, fit the width"} title="Fit the width · 0" onClick={() => setZoom(100)}>{zoom === 100 ? "Fit" : zoom + "%"}</button><IconBtn icon="zoom-in" label="Zoom in · +" onClick={() => setZoom((z) => Math.min(200, z + 25))} /></span>
          <IconBtn icon={theme === "dark" ? "sun" : "moon"} label={theme === "dark" ? "Show the page in light" : "Show the page in dark"} on={theme !== s.theme} onClick={() => setTheme(theme === "dark" ? "light" : "dark")} />
          <span className="tb-sep dv-vs" aria-hidden="true" />
          <span className="artifact-header-feedback-tools artifact-feedback-tools"><button ref={feedbackButton} type="button" className={"btn sm" + (s.artifactCommenting ? " on" : "")} aria-label="Edit" aria-pressed={s.artifactCommenting} title="Edit: rewrite it, or tell the agent what to change" onClick={() => { setSelectedWords(null); app.set({ artifactCommenting: !s.artifactCommenting }); }}><Icon name="pencil" size={14}/><span>Edit</span></button><ArtifactExportModel app={app} title={d.title} pages={Array.isArray(d.pages) ? d.pages.length : 1}/></span>
          <span className="dv-menu"><IconBtn icon="ellipsis" label="More: this artifact" aria-expanded={s.pop === "artifact-more"} onClick={() => app.togglePop("artifact-more")} />{s.pop === "artifact-more" ? <div className="pop menu" role="menu" aria-label="More: this artifact" style={{ right: 0, top: "calc(100% + 6px)" }}>
            <QL.MenuItem icon="pencil" onClick={() => app.toast("Rename the draft without changing its links")}>Rename…</QL.MenuItem>
            <QL.MenuItem icon="copy" onClick={() => app.toast("Copy the draft with every page and asset")}>Duplicate…</QL.MenuItem>
            <QL.MenuItem icon="trash-2" onClick={() => app.toast("This moves the whole folder, including every page and asset, to Recently deleted. Restore it from Artifacts › Archived.")}>Delete…</QL.MenuItem>
            <div className="menu-sep" />
            {baseRec ? <QL.MenuItem icon={QL.ICON.library} onClick={() => { app.set({ pop: null }); QL.openLibrary(app, baseRec, { page: base.pages[0] || null }); }}>Open {baseRec.title} in the Library</QL.MenuItem> : null}
            <QL.MenuItem icon={QL.ICON["library.save"]} onClick={saveToLibrary}>Save to library…</QL.MenuItem>
            <div className="menu-sep" />
            <QL.MenuItem icon={QL.ICON.history} onClick={() => { setManage(true); app.set({ pop: null }); }}>Source and history</QL.MenuItem>
            <QL.MenuItem icon={QL.ICON.compare} onClick={() => { setCanvas(true); app.set({ pop: null }); }}>Compare artboards</QL.MenuItem>
            <QL.MenuItem icon="external-link" onClick={() => { app.set({ pop: null }); app.toast("Opens " + d.title + " in your browser · simulated"); }}>Open in browser</QL.MenuItem>
            <QL.MenuItem icon={QL.ICON.fullscreen} onClick={() => app.set({ full: !s.full, artifactZoom: 100, pop: null })}>{s.full ? "Leave full screen" : "Full screen"}</QL.MenuItem>
            <div className="menu-sep" /><span className="dim" style={{ padding: 10, fontSize: 12 }}>Updated {fmt.ago(Date.now() - d.at)} ago · {d.by}</span>
          </div> : null}</span>
        </div>

        {dragMark ? <div className="artifact-feedback-area" style={{left:Math.min(dragMark.x,dragMark.toX),top:Math.min(dragMark.y,dragMark.toY),width:Math.abs(dragMark.toX-dragMark.x),height:Math.abs(dragMark.toY-dragMark.y)}}/> : null}
        {selectedWords && !s.artifactCommenting ? <button type="button" className="artifact-feedback-selection" style={{ left: Math.max(8, Math.min(selectedWords.rects.at(-1).x, app.width - 112)), top: Math.max(8, selectedWords.rects.at(-1).y - 34) }} onPointerDown={event => event.preventDefault()} onClick={() => openMark({ quote: selectedWords.quote, rects: selectedWords.rects, point: { x: selectedWords.rects[0].x, y: selectedWords.rects.at(-1).y + selectedWords.rects.at(-1).h + 8 } })}><Icon name="message-square" size={14}/>Comment</button> : null}
        <div className="dv-split">
          <div className="dv-canvas">
            {s.artifactCommenting ? <div className="artifact-feedback-hint" role="status"><Icon name="mouse-pointer-2" size={14}/><span>Click a text to rewrite it, or anything to say what should change</span><button type="button" aria-label="Cancel" onClick={() => { app.set({ artifactCommenting: false }); feedbackButton.current?.focus(); }}>Esc</button></div> : null}
            <div className={device === "desk" ? "frame desk" : "frame"} style={{ width: typeof device === "number" ? device : undefined, transform: "scale(" + zoom / 100 + ")", height: device === 390 ? 760 : "calc(100vh - 150px)", minHeight: 520 }}>
              <iframe ref={ref} title={d.title} srcDoc={QL.artifactDocuments[d.id]} />
              {s.artifactCommenting ? <button type="button" className="dv-spot-target" aria-label="Click anything to say what should change" onPointerDown={startMark} onPointerMove={event => { if (dragMark) setDragMark(Object.assign({}, dragMark, { toX: event.clientX, toY: event.clientY })); }} onPointerUp={finishMark} onPointerCancel={() => setDragMark(null)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); openMark({ quote: d.title, point: { x: r.left + 20, y: r.top + 30 }, pin: { x: r.left + 20, y: r.top + 20 } }); } }}/> : null}

            </div>
          </div>
          {manage ? <ArtifactManage key={d.id} app={app} d={d} onClose={() => setManage(false)} /> : null}
        </div>
      </div>
    );
  }

  // The interaction cards and shared pieces the page frame and the other pages draw with.
  Object.assign(QL, { ArtifactWidth, FoldedDoc, QxTop, LoadingState, LoadingRail, HomeLoading, NavLoading, Stage, Reader, ArtifactViewer, ArtifactExportModel, ArtifactManage, YourTurn, Choices, OwnWords, ImplementStart, BatchCard, ArtifactInCard, ArtifactFrame, Diagram, Blk });
})();
