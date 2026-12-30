// Draft (ask-agent-inline): select Plan text; choose explicit Feedback for an artifact spot or area, or its selected-word chip;
// click or drag code lines. A small field opens right there (it grows as you write, takes pasted images and files),
// and Send puts the remark into the task's own session: the Conversation (context chip, words, files) or, when the
// session shows as a terminal, the Terminal. A status at the spot says where it landed. No Feedback tab, no threads,
// no marks left behind. Model only: nothing is sent to a real agent.
(function () {
  const QL = window.QL;
  const { Icon, IconBtn } = QL;
  const { useEffect, useRef, useState } = React;
  const query = () => new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
  let openAsk = () => {};
  // The scenario's clock: the earlier turns are 14:21, a remark sent now reads a few minutes later.
  const at = () => "14:26";
  // The task's current session: the agent its Conversation shows (planning on Plan pages, the build session on Verify).
  const agentName = () => { const id = window.QL_CONVERSATION_PREVIEW?.agent || window.__qlApp?.s?.run?.agent; return QL.ConversationAgents?.[id]?.name || window.__qlApp?.v?.agent?.name || "Claude Code"; };
  const toTerminal = (app) => (app.s.agentView || app.s.run?.agentView) === "terminal";
  const clip = (text, n = 140) => { const t = String(text || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

  // Artifact previews stay raw and interactive. Only explicit Feedback or its selected-word chip marks them.
  QL.askProbeDoc = html => html;
  // Scripted model scenes read their target from the current frame; no gesture listener is injected.
  const probe = async (iframe, message) => {
    const source = iframe?.getAttribute("srcdoc");
    if (!source || !Object.values(QL.artifactDocuments || {}).includes(source)) return null;
    let doc; try { doc = iframe.contentDocument; } catch { return null; }
    const el = doc?.querySelector(message.sel);
    if (!el) return null;
    el.scrollIntoView({ block: "nearest", behavior: "instant" });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const range = doc.createRange(); range.selectNodeContents(el);
    const section = el.closest('[data-screen-label]'), rect = el.getBoundingClientRect(), pad = message.pad || 0;
    const box = r => ({ x: r.left, y: r.top, w: r.width, h: r.height });
    return { section: section?.dataset.screenLabel || "", sectionId: section?.id || "", own: el.textContent.trim().slice(0, 300), text: el.textContent.trim(), rect: box(rect), rects: Array.from(range.getClientRects(), box), a: { x: rect.left-pad, y: rect.top-pad }, b: { x: rect.right+pad, y: rect.bottom+pad }, words: el.textContent.trim().slice(0, 300) };
  };
  // The frame's position and zoom on screen, to turn artifact coordinates into screen ones.
  const frameOf = (iframe) => { const f = iframe.getBoundingClientRect(); return { f, scale: f.width / (iframe.offsetWidth || f.width) || 1 }; };
  const toScreen = (iframe) => { const { f, scale } = frameOf(iframe); return (r) => ({ x: f.left + r.x * scale, y: f.top + (r.y) * scale, w: (r.w || 0) * scale, h: (r.h || 0) * scale }); };
  const placeOf = (title, section) => title + (section ? " › " + section : "");
  // One mark from the artifact (a spot, a region or text) → what the field shows and sends.
  function artifactAsk(m, iframe) {
    const s = toScreen(iframe), title = iframe.title || "Artifact", page = "plan-and-limits.html";
    if (m.kind === "text") {
      const rects = m.rects.filter((r) => r.w > 1).map(s), last = rects[rects.length - 1];
      return { kind: "artifact", page, place: placeOf(title, m.section), section: m.sectionId || "text", quote: clip(m.quote, 600), point: { x: rects[0].x, y: last.y + last.h + 6 }, rects };
    }
    if (m.kind === "region") {
      const b = s({ x: m.a.x, y: m.a.y, w: m.b.x - m.a.x, h: m.b.y - m.a.y });
      return { kind: "artifact", page, place: placeOf(title, m.section) + " · region", section: m.sectionId || "region", quote: clip(m.words || m.own || title, 300), region: { x: Math.round(m.a.x), y: Math.round(m.a.y), w: Math.round(m.b.x - m.a.x), h: Math.round(m.b.y - m.a.y) }, point: { x: b.x + 12, y: b.y + b.h + 8 }, box: b, rects: [] };
    }
    const p = s({ x: m.x, y: m.y });
    return { kind: "artifact", page, place: placeOf(title, m.section), section: m.sectionId || "spot-" + Math.round(m.x) + "-" + Math.round(m.y), quote: clip(m.own || title, 300), point: { x: p.x - 20, y: p.y + 18 }, pin: { x: p.x, y: p.y }, rects: [] };
  }

  // The Plan heading a selection sits under: the nearest h2 before it in the reader.
  function planPlace(node) {
    const doc = node.closest(".rdr") || document;
    let heading = "Summary";
    for (const h of doc.querySelectorAll("h2")) {
      if (h.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING || h.contains(node)) heading = h.textContent.trim();
    }
    const blk = node.closest(".blk");
    return { place: "Plan › " + heading, section: blk ? blk.id : "plan" };
  }
  const rectsOf = (range) => [...range.getClientRects()].filter((r) => r.width > 1).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));

  // What the agent receives, as the composer sends it (App.jsx contextMessage). Files are saved to the task's
  // attachments folder and named by path, so every agent can read them.
  const attachPath = (f) => ".qualitylayer/attachments/" + f.name.toLowerCase().replace(/\s+/g, "-");
  const recorded = (ask) => [ask.text, (ask.files?.length ? "Attachments:\n" + ask.files.map((f) => "@" + attachPath(f)).join("\n") + "\n\n" : "") + "Please review this context:\nTask: \"Usage-based billing\"\nPage: " + JSON.stringify(ask.page) + "\n" + (ask.lines ? "Lines: " + ask.lines : "Section: " + JSON.stringify(ask.section)) + (ask.region ? "\nRegion: " + ask.region.x + "," + ask.region.y + " " + ask.region.w + "×" + ask.region.h : "") + "\nRevision: \"illustrative-local-7\"\nQuote: " + JSON.stringify(ask.quote)].join("\n\n");

  const ANSWERS = {
    plan: "Done. The Plan now rounds once per invoice line, after tier pricing: ‘Usage lines are priced by tier and rounded to the cent per line, never per window.’ I updated the acceptance test to compare an invoice with 3,000 windows against the per-line total.",
    artifact: "I moved the limit’s help text under the field and kept the Saved line beside the buttons. The phone layout stacks them; both themes keep AA contrast.",
    code: "Agreed: `isBillable` now skips 4xx too, so only 2xx and 3xx responses are metered. I added the test ‘a 404 is not metered’ beside the failed-request test.",
  };

  /** Delivered: the remark joins the task's own session, as a Conversation turn or as input typed into the Terminal.
      Queued: the agent is mid-step; the session takes it next (the agent's own queue), and the turn says so. */
  function send(app, ask, text, files, { queued = false, answerNow = false } = {}) {
    const entry = Object.assign({}, ask, { id: "ask-" + Date.now(), text, files, at: at(), queued, fresh: true }, answerNow && !queued ? { answer: ANSWERS[ask.kind] } : {});
    const terminal = toTerminal(app);
    const lines = recorded(entry).split("\n").length - 1;
    app.set((before) => Object.assign(
      terminal ? { agentMessages: (before.agentMessages || []).concat({ words: text, lines, files, place: ask.place, queued }, answerNow && !queued ? [{ reply: ANSWERS[ask.kind], files }] : []) } : { askSent: (before.askSent || []).concat(entry) },
      ask.kind === "code" || app.width <= 640 ? {} : { railOpen: true, railTab: "agent" },
    ));
    if (!answerNow && !queued) setTimeout(() => window.__qlApp?.set((before) => terminal
      ? { agentMessages: (before.agentMessages || []).concat({ reply: ANSWERS[ask.kind], files }) }
      : { askSent: (before.askSent || []).map((item) => item.id === entry.id ? Object.assign({}, item, { answer: ANSWERS[ask.kind] }) : item) }), 2600);
    if (!answerNow) setTimeout(() => window.__qlApp?.set((before) => ({ askSent: (before.askSent || []).map((item) => item.id === entry.id ? Object.assign({}, item, { fresh: false }) : item) })), 6000);
    const toEnd = () => document.querySelectorAll(".cv-log, .claude-example-transcript, .agent-output").forEach((log) => { log.scrollTop = log.scrollHeight; });
    requestAnimationFrame(() => requestAnimationFrame(toEnd)); setTimeout(toEnd, 300); setTimeout(toEnd, 2800);
    return terminal;
  }

  /* ── Attachments: the paperclip, a drop on the field, or a paste into the text (a pasted image arrives as a file
     with a thumbnail). Several files wrap into rows; past two rows the list scrolls. Each one has its own ✕. ── */
  const kb = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  let pastedCount = 0;
  const toAttachments = (list, pasted) => [...list].map((file) => { const image = /^image\//.test(file.type); return { name: pasted && image ? "Pasted image" + (pastedCount++ ? " " + pastedCount : "") + "." + (file.type.split("/")[1] || "png") : file.name, size: file.size, image, url: image ? URL.createObjectURL(file) : null, fresh: true }; });
  // Stand-ins for pasted screenshots in the prototype states: small drawn pictures of the limit form.
  function sampleShot(dark) {
    const c = document.createElement("canvas"); c.width = 160; c.height = 100; const g = c.getContext("2d");
    g.fillStyle = dark ? "#16181c" : "#f4f6f9"; g.fillRect(0, 0, 160, 100); g.fillStyle = dark ? "#202329" : "#fff"; g.fillRect(10, 12, 140, 76); g.strokeStyle = dark ? "#333842" : "#d9dee5"; g.strokeRect(10.5, 12.5, 139, 75);
    g.fillStyle = "#9aa4b2"; g.fillRect(20, 24, 60, 6); g.fillStyle = dark ? "#2b2f37" : "#e7ebf0"; g.fillRect(20, 38, 90, 14); g.fillStyle = dark ? "#e9eaec" : "#171717"; g.fillRect(20, 60, 34, 14); g.fillStyle = "#b45309"; g.fillRect(62, 64, 50, 6);
    return c.toDataURL("image/png");
  }
  const sampleFiles = (many) => [
    { name: "Pasted image.png", size: 48213, image: true, url: sampleShot(false) },
    { name: "limit-error.log", size: 3277, image: false, url: null },
  ].concat(many ? [
    { name: "Pasted image 2.png", size: 51876, image: true, url: sampleShot(true) },
    { name: "billing-limits-spec-final-v3.pdf", size: 1288490, image: false, url: null },
    { name: "phone-layout.png", size: 212004, image: true, url: sampleShot(false) },
    { name: "stripe-invoice-sample.json", size: 9212, image: false, url: null },
  ] : []);
  function FileChips({ files, onRemove, sent }) {
    if (!files?.length) return null;
    const images = sent ? files.filter((f) => f.image && f.url) : [], rest = sent ? files.filter((f) => !(f.image && f.url)) : files;
    return <>
      {images.length ? <ul className="ai-shots" aria-label="Attached images">{images.map((f, i) => <li key={f.name + i} title={f.name + " · " + kb(f.size)}><img src={f.url} alt={f.name} /></li>)}</ul> : null}
      {rest.length ? <ul className={"cv-files ai-files" + (sent ? "" : " edit")} aria-label="Attached files">{rest.map((f, i) => <li key={f.name + i} title={f.name + " · " + kb(f.size)} className={f.fresh ? "fresh" : undefined}>
        {f.image && f.url ? <img src={f.url} alt="" className="ai-thumb" /> : <Icon name={f.image ? "image" : "file-text"} size={13} />}
        <span>{f.name}</span>{onRemove ? <IconBtn icon="x" sm label={"Remove " + f.name} onClick={() => onRemove(files.indexOf(f))} /> : <span className="ai-size">{kb(f.size)}</span>}
      </li>)}</ul> : null}
    </>;
  }

  function AskInline({ app }) {
    const [ask, setAsk] = useState(null);
    const [text, setText] = useState("");
    const [files, setFiles] = useState([]);
    const [over, setOver] = useState(false);
    const [failed, setFailed] = useState(false);
    const [status, setStatus] = useState(null);
    const [said, setSaid] = useState("");
    const field = useRef(null), pop = useRef(null), returnTo = useRef(null), picker = useRef(null);
    openAsk = (next) => { returnTo.current = document.activeElement; setStatus(null); setFailed(!!next.failed); setAsk(next); setText(next.words || ""); setFiles(next.files || []); requestAnimationFrame(() => { grow(); field.current?.focus({ preventScroll: true }); }); };
    const close = (restore = true) => { setAsk(null); setFiles([]); setOver(false); setFailed(false); markClear(); if (restore && returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true }); };
    const addFiles = (list, pasted) => { const next = toAttachments(list, pasted); if (next.length) setFiles((before) => before.map((f) => Object.assign({}, f, { fresh: false })).concat(next)); };
    const paste = (event) => { const list = [...(event.clipboardData?.files || [])]; if (list.length) { event.preventDefault(); addFiles(list, true); } };
    // The text field grows with what is written, up to six lines; then it scrolls.
    const grow = () => { const el = field.current; if (!el) return; el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight + 2, 132) + "px"; };
    useEffect(grow, [text, ask]);

    // A legacy artifact message can complete one explicitly armed spot or area, never a normal click.
    useEffect(() => {
      const on = (e) => {
        if (e.data?.type !== "ql-ask-mark" || !window.__qlApp?.s.artifactCommenting || e.data.kind === "text") return;
        const iframe = [...document.querySelectorAll(".dv-canvas .frame iframe")].find((f) => f.contentWindow === e.source); if (!iframe) return;
        window.__qlApp.set({ artifactCommenting: false });
        openAsk(artifactAsk(e.data, iframe));
      };
      addEventListener("message", on); return () => removeEventListener("message", on);
    }, []);

    // Plan: a text selection inside the reader. (Code asks in the App itself, review-files.html.)
    useEffect(() => {
      const up = (event) => {
        if (pop.current?.contains(event.target)) return;
        const sel = window.getSelection(); const quote = sel?.toString().trim();
        if (!quote || !sel.rangeCount) return;
        const range = sel.getRangeAt(0), node = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
        if (!node?.closest(".rdr")) return;
        const rects = rectsOf(range), last = rects[rects.length - 1] || { x: 0, y: 0, h: 0 };
        openAsk(Object.assign({ kind: "plan", page: "01-plan.md", quote: clip(quote, 600), point: { x: rects[0].x, y: last.y + last.h + 6 }, rects }, planPlace(node)));
      };
      document.addEventListener("mouseup", up);
      return () => document.removeEventListener("mouseup", up);
    }, []);

    /* Prototype states. ?mark= open · sending · sent · queued · failed · terminal; &attach= 1 · many · paste
       (paste dispatches a real paste of an image into the text field). Nothing leaves the page. */
    useEffect(() => {
      const mode = query().get("mark"), kind = window.QL_ASK_PRESET?.kind, attach = query().get("attach");
      const ready = () => setTimeout(() => { document.documentElement.dataset.askReady = "1"; }, 500);
      if (!kind || !mode) return ready();
      if (kind === "artifact" && mode === "armed") { window.__qlApp?.set({ artifactCommenting: true }); return ready(); }
      let tries = 0;
      const go = () => Promise.resolve(QL.askPreset(kind)).then((preset) => {
        if (!preset) return ++tries < 40 ? setTimeout(go, 250) : ready();
        if (kind === "artifact") {
          window.__qlApp?.set({ artifactCommenting: false });
          document.documentElement.dataset.artifactFeedbackScene = mode === "selected" ? "selected-words-chip" : (query().get("area") || "region") + "-feedback-completed";
          if (mode === "selected") return ready();
        }
        const withFiles = attach === "many" ? sampleFiles(true) : attach === "1" ? sampleFiles(false) : [];
        const words = window.QL_ASK_PRESET.words || "";
        if (["sent", "queued", "terminal"].includes(mode)) {
          const terminal = send(window.__qlApp, preset, words, withFiles, { queued: mode === "queued", answerNow: true });
          setStatus({ phase: mode === "queued" ? "queued" : "delivered", terminal, point: preset.point });
          markClear(); return ready();
        }
        if (mode === "sending") { setStatus({ phase: "sending", point: preset.point }); markClear(); return ready(); }
        openAsk(Object.assign(preset, { words, files: withFiles, failed: mode === "failed" }));
        if (attach === "paste") setTimeout(async () => {
          // A real paste event with an image, into the text field, through its own handler.
          const c = document.createElement("canvas"); c.width = 160; c.height = 100; const img = new Image(); img.src = sampleShot(false);
          await new Promise((r) => { img.onload = r; }); c.getContext("2d").drawImage(img, 0, 0);
          const blob = await new Promise((r) => c.toBlob(r, "image/png"));
          const data = new DataTransfer(); data.items.add(new File([blob], "image.png", { type: "image/png" }));
          document.querySelector("#ask-inline textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
          ready();
        }, 300); else ready();
      });
      setTimeout(go, 500);
    }, []);
    const markClear = () => document.querySelectorAll(".ai-line").forEach((n) => n.classList.remove("ai-line"));

    useEffect(() => { if (!status || status.phase === "sending") return; const t = setTimeout(() => setStatus(null), query().get("mark") ? 600000 : 6000); return () => clearTimeout(t); }, [status]);
    useEffect(() => { if (!ask) return; const esc = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }; document.addEventListener("keydown", esc, true); return () => document.removeEventListener("keydown", esc, true); }, [ask]);

    const narrow = app.width <= 640, terminal = toTerminal(app), name = agentName();
    const W = 380;
    // On a phone the field sits just above the task's tab bar, like the composer would.
    const above = () => { const bar = document.querySelector(".ph-tabbar"); return bar ? innerHeight - bar.getBoundingClientRect().top + 8 : 16; };
    const place = (point, h = 200) => narrow ? { left: 8, right: 8, bottom: above() } : { left: Math.max(12, Math.min(point.x, innerWidth - W - 12)), top: Math.max(12, Math.min(point.y, innerHeight - h)) };
    /* Send: the field becomes a status at the same spot. Sending → In the conversation / Typed into the terminal,
       or Queued while the agent finishes a step. If it does not reach the session, the field comes back with the
       words and files kept and Try again. Focus returns to where the person marked; every outcome is announced. */
    const submit = (event) => {
      event?.preventDefault(); if (!text.trim()) return;
      const sent = { ask, text: text.trim(), files }, point = ask.point;
      setStatus({ phase: "sending", point }); setSaid("Sending to " + name); close(true);
      setTimeout(() => {
        if (window.__qlApp?.s.askFailNext) { window.__qlApp.set({ askFailNext: false }); setSaid(name + " did not get it. Your words and files are kept."); setStatus(null); openAsk(Object.assign({}, sent.ask, { words: sent.text, files: sent.files, failed: true })); return; }
        const queued = window.__qlApp?.s.cvState === "working";
        const term = send(app, sent.ask, sent.text, sent.files, { queued });
        setStatus({ phase: queued ? "queued" : "delivered", terminal: term, point });
        setSaid(queued ? "Queued for " + name : term ? "Typed into " + name + "’s terminal" : "In " + name + "’s conversation");
      }, 700);
    };
    const openSession = () => { setStatus(null); app.set({ workspace: null, navOpen: app.s.wsPrev?.navOpen ?? app.s.navOpen, railOpen: true, railTab: "agent", phoneTab: "agent", agentView: status?.terminal ? "terminal" : app.s.agentView, ...(app.s.workspace ? { route: { ...app.s.route, view: "task", step: "review" } } : {}) }); };
    const STATUS = {
      sending: [null, "Sending to " + name + "…"],
      delivered: ["check", status?.terminal ? "Typed into " + name + "’s terminal" : "In " + name + "’s conversation"],
      queued: ["clock", "Queued · " + name + " reads it after this step"],
    };

    return <>
      {ask?.rects?.map((r, i) => <i key={i} className="ai-hl" aria-hidden="true" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />)}
      {ask?.pin ? <i className="ai-pin" aria-hidden="true" style={{ left: ask.pin.x, top: ask.pin.y }}><Icon name="message-square" size={12} /></i> : null}
      {ask?.box ? <i className="ai-region" aria-hidden="true" style={{ left: ask.box.x, top: ask.box.y, width: ask.box.w, height: ask.box.h }} /> : null}
      {ask ? <div ref={pop} className={"ai-pop" + (narrow ? " sheet" : "") + (over ? " drop" : "") + (failed ? " failed" : "")} id="ask-inline" data-screen-label="Ask agent here" role="dialog" aria-label={"Ask " + name + " about " + ask.place} style={place(ask.point)}
        onDragOver={(e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!pop.current?.contains(e.relatedTarget)) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
        <div className="ai-pop-q"><Icon name={QL.ICON.agent || "bot"} size={14} /><b>{ask.place}</b><q className={ask.kind === "code" ? "code" : ""}>{clip(ask.quote.split("\n")[0], 90)}</q><IconBtn icon="x" sm label="Close · Esc" onClick={() => close()} /></div>
        {failed ? <p className="ai-error" role="alert"><Icon name="circle-alert" size={13} /><span>{name} did not get it. Your words and files are kept.</span></p> : null}
        <div className="ai-pop-box">
          <FileChips files={files} onRemove={(i) => setFiles((before) => before.filter((_, at) => at !== i))} />
          <textarea ref={field} className="ai-text" rows={1} value={text} onChange={(e) => setText(e.target.value)} onPaste={paste}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) submit(e); }}
            placeholder={ask.kind === "code" ? "What needs to change here?" : "What should change?"} aria-label={"Your remark for " + name + ". Enter sends, Shift+Enter starts a new line."} />
          <div className="ai-pop-tools">
            <input ref={picker} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; field.current?.focus(); }} />
            <button type="button" className="cv-attach ai-attach" aria-label="Attach files · or paste an image, or drop files here" data-tip="Attach · paste or drop" onClick={() => picker.current?.click()}><Icon name="paperclip" size={14} /></button>
            <span className="ai-dest" title={terminal ? "Goes to the terminal" : "Goes to the conversation"}><Icon name={terminal ? QL.ICON["view.terminal"] : QL.ICON["view.conversation"]} size={13} />{name}</span>
            <button type="button" onClick={submit} className="btn pri sm ai-send" disabled={!text.trim()} aria-label={(failed ? "Try again · " : "Send to ") + name} data-tip={failed ? "Try again" : "Send · Enter"}>{failed ? <><Icon name="rotate-ccw" size={13} />Try again</> : <Icon name="arrow-up" size={14} />}</button>
          </div>
        </div>
      </div> : null}
      <span className="ai-sr" role="status" aria-live="polite">{said}</span>
      {status ? <div className={"ai-status " + status.phase + (narrow ? " sheet" : "")} id="ask-inline-status" data-screen-label="Where it landed" style={place(status.point, 60)}>
        {STATUS[status.phase][0] ? <Icon name={STATUS[status.phase][0]} size={14} /> : <span className="agent-loading-mark ai-spin" aria-hidden="true" />}
        <span>{STATUS[status.phase][1]}</span>
        {status.phase !== "sending" ? <button type="button" className="lnk" onClick={openSession}>Open</button> : null}
      </div> : null}
    </>;
  }

  /** The person's message in the Conversation: the compact chip above the words, then the files. Images show as small
      pictures, other files as chips. A remark just sent carries an accent edge for a few seconds; a queued one says so. */
  function SentContext({ ask, app }) {
    const go = () => { if (ask.kind === "plan" && ask.section && app) { app.set({ reading: true, ...(app.width <= 640 ? { phoneTab: "work", railOpen: false } : {}), route: { ...app.s.route, view: "task", step: "plan", file: "01-plan.md" } }); setTimeout(() => app.jump(ask.section), 60); } };
    return <div className={"cv-you ai-you" + (ask.fresh ? " fresh" : "")}>
      <div className="ai-you-head">
        <button type="button" className="ai-chip" onClick={go} aria-label={"Go to " + ask.place}><Icon name={ask.kind === "code" ? "code-xml" : ask.kind === "artifact" ? "columns-2" : "file-text"} size={12} /><b>{ask.place}</b><q className={ask.kind === "code" ? "code" : ""}>{clip(ask.quote.split("\n")[0], 72)}</q></button>
        {ask.queued ? <span className="ai-tag"><Icon name="clock" size={11} />Queued</span> : null}
      </div>
      <div className="ai-words">{ask.text}</div>
      <FileChips files={ask.files} sent />
    </div>;
  }

  // Ready-made marks for the prototype states, built from what the page actually shows.
  QL.askPreset = (kind) => {
    if (kind === "plan") {
      const li = document.querySelector("#p-summary li, #p-summary p"); if (!li) return null;
      li.scrollIntoView({ block: "center" });
      const range = document.createRange(); const tn = li.firstChild?.nodeType === 3 ? li.firstChild : li; range.selectNodeContents(tn);
      const rects = rectsOf(range), last = rects[rects.length - 1];
      return Object.assign({ kind, page: "01-plan.md", quote: clip(li.textContent, 600), point: { x: rects[0].x, y: last.y + last.h + 6 }, rects }, planPlace(li));
    }
    if (kind === "artifact") {
      // An explicitly requested illustrative scene, after Feedback or the selected-word chip was chosen.
      const iframe = document.querySelector(".dv-canvas .frame iframe"); if (!iframe?.contentWindow) return null;
      const area = query().get("mark") === "selected" ? "text" : query().get("area") || "region";
      return probe(iframe, { sel: area === "region" ? "#save .card" : area === "text" ? "#save .form .mut" : "#lim", pad: area === "region" ? 6 : 0 }).then((got) => {
        if (!got) return null;
        if (query().get("mark") === "selected") {
          const doc = iframe.contentDocument, el = doc?.querySelector("#save .form .mut");
          if (!el) return null;
          const range = doc.createRange(); range.selectNodeContents(el);
          const selection = iframe.contentWindow.getSelection(); selection.removeAllRanges(); selection.addRange(range);
          doc.dispatchEvent(new Event("selectionchange"));
        }
        if (area === "region") return artifactAsk({ kind: "region", a: got.a, b: got.b, words: got.words, section: got.section, sectionId: got.sectionId, own: got.own }, iframe);
        if (area === "text") return artifactAsk({ kind: "text", quote: got.text, rects: got.rects, section: got.section, sectionId: got.sectionId }, iframe);
        return artifactAsk({ kind: "spot", x: got.rect.x + got.rect.w * 0.7, y: got.rect.y + got.rect.h / 2, section: got.section, sectionId: got.sectionId, own: got.own }, iframe);
      });
    }
    return null;
  };
  QL.askInlineOpen = (next) => openAsk(next);
  Object.assign(QL, { AskInline, SentContext, askRecorded: recorded, askSampleFiles: sampleFiles, askAttachPath: attachPath });
})();
