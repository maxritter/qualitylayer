(function () {
  const QL = window.QL;
  const { Btn, Icon, IconBtn, Select, Switch } = QL;
  const { useEffect, useRef, useState } = React;
  const repositoryFolder = "docs/memories/";
  const sampleLessons = { platform: { export: 4, restore: 5 } };
  const lessonCount = count => count === 1 ? "1 lesson" : `${count} lessons`;

  function MemoryPortability({ app }) {
    const c = app.s.config;
    const query = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
    const firstProject = QL.data.projects[0].id;
    const [project, setProject] = useState(firstProject);
    const preview = query.get("memory");
    const [dialog, setDialog] = useState(["projects", "restore", "conflict", "move"].includes(preview) ? preview : null);
    const [choice, setChoice] = useState(null);
    const [status, setStatus] = useState(null);
    const [failed, setFailed] = useState(query.get("failure") === "1");
    const [restores, setRestores] = useState(() => preview === "conflict" ? { [firstProject]: { conflict: true } } : {});
    const [stale, setStale] = useState(query.get("stale") === "1");
    // A project whose folder is gone; ?removed=0 shows the page without one, where the section is hidden.
    const [removed, setRemoved] = useState(query.get("removed") === "0" ? [] : [{ id: "payments-legacy", name: "acme/payments-legacy", count: 4 }]);
    const [moveTo, setMoveTo] = useState(null);
    const [moved, setMoved] = useState(null);
    const dialogRef = useRef(null);
    const sectionRef = useRef(null);
    useEffect(() => {
      if (!app.s.sheet) return;
      const main = sectionRef.current?.closest(".main");
      if (!main) return;
      const wasInert = main.inert;
      main.inert = true;
      return () => { main.inert = wasInert; };
    }, [app.s.sheet]);
    useEffect(() => {
      if (!dialog) return;
      const previous = document.activeElement;
      const frame = requestAnimationFrame(() => dialogRef.current?.querySelector("button,input,select")?.focus());
      return () => { cancelAnimationFrame(frame); if (previous?.isConnected) previous.focus(); };
    }, [dialog]);
    const selected = QL.data.projects.find(item => item.id === project);
    const counts = sampleLessons[project] ?? { export: 0, restore: 0 };
    const sharing = QL.data.projects.filter(item => c["memoryShare_" + item.id]).length;
    const conflicts = Object.keys(restores).filter(id => restores[id].conflict);
    const enabled = !!c["memoryShare_" + project];
    const setExport = value => app.set({ config: { ...c, ["memoryShare_" + project]: value } });
    const close = () => setDialog(null);
    const restoreResult = restores[project];
    const act = (message, problem, onSuccess) => {
      if (failed) {
        setStatus({ message: problem, error: true });
        setFailed(false);
        return;
      }
      onSuccess?.();
      setStatus({ message });
    };
    const restore = () => {
      if (!counts.restore) return;
      const message = "Restored 3 lessons. 1 was already saved. 1 conflict needs review.";
      act(message, "Could not read the repository. Your local lessons are kept. Try again.",
        () => setRestores(before => ({ ...before, [project]: { conflict: true, message } })));
    };
    const compare = id => {
      setProject(id);
      setChoice(null);
      setStatus(null);
      setDialog("conflict");
    };
    const keys = event => {
      if (event.key === "Escape") { event.stopPropagation(); close(); }
      if (event.key !== "Tab") return;
      const controls = [...event.currentTarget.querySelectorAll("button,input,select,textarea")].filter(node => !node.disabled);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    return <>
      <section ref={sectionRef} className="st-g" id="memory-git-storage" data-screen-label="Project Git storage">
        <h2>Project Git storage<span className="st-rec">{sharing} of {QL.data.projects.length} projects enabled</span></h2>
        <div className="st-r"><div className="st-l"><b><Icon name="git-branch" size={15} className="st-ic" />Store project lessons in Git</b><span>Choose which projects can export lessons to <code>{repositoryFolder}</code> in their repositories.</span></div><Btn onClick={() => { setStatus(null); setDialog("projects"); }}>Manage projects</Btn></div>
        <p className="st-foot">Anyone with repository access can read exported project lessons. Personal lessons, private answers, native session details and Pilot imports stay on this computer.</p>
      </section>
      {removed.length ? <section className="st-g" id="memory-removed-projects" data-screen-label="Lessons from removed projects">
        <h2>Lessons from removed projects</h2>
        {removed.map(item => <div className="st-r" key={item.id}><div className="st-l"><b><Icon name="folder-x" size={15} className="st-ic" />{item.name}</b><span>{lessonCount(item.count)} · its folder is gone, so no task finds them</span></div><Btn onClick={() => { setMoveTo(null); setMoved(null); setDialog("move"); }}>Move to a project…</Btn></div>)}
      </section> : null}
      <section className="st-g" id="memory-repository-restore" data-screen-label="Restore project lessons">
        <h2>Restore project lessons</h2>
        <div className="st-r"><div className="st-l"><b><Icon name="download" size={15} className="st-ic" />From a repository</b><span>Read tracked project lessons into your local memory.</span></div><Btn onClick={() => { setStatus(null); setDialog("restore"); }}>Restore from repository</Btn></div>
        {conflicts.length ? <div className="st-r"><div className="st-l"><b>{lessonCount(conflicts.length)} {conflicts.length === 1 ? "needs" : "need"} a version choice</b><span>Both versions are available for comparison.</span></div><Btn onClick={() => compare(conflicts[0])}>Compare versions</Btn></div> : null}
        <details className="st-more"><summary><Icon name="chevron-right" size={14}/>How Git storage works</summary><p className="st-foot">Commit the exported files yourself to add them to Git history. To remove previously exported files, delete them from the repository and commit that change.</p><p className="st-foot">Restore preserves identities, origins, retirements and replacements. Missing repository files do not remove local lessons. Restoring a retired lesson to active use is a separate action in that lesson.</p></details>
      </section>
      {dialog ? <div className="scrim" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}><section ref={dialogRef} className="dialog agent-dialog ml-dialog lf-memory-dialog" role="dialog" aria-modal="true" aria-labelledby="lf-memory-title" onKeyDown={keys}>
        <header className="row"><h2 id="lf-memory-title">{dialog === "move" ? `Move lessons of ${removed[0]?.name ?? "acme/payments-legacy"}` : dialog === "projects" ? "Project Git storage" : dialog === "conflict" ? "Choose a lesson version" : "Restore from repository"}</h2><span className="sp"/><IconBtn icon="x" label="Close" onClick={close}/></header>
        {dialog === "move" ? (moved ? <>
          <p role="status" className="lf-result">{moved}</p>
          <div className="row"><span className="sp"/><Btn pri onClick={close}>Done</Btn></div>
        </> : <>
          <label className="lf-field">Move to<Select label="Project to move the lessons to" value={moveTo ?? ""} options={[{ value: "", label: "Choose a project" }, ...QL.data.projects.map(item => ({ value: item.id, label: item.label }))]} onChange={value => setMoveTo(value || null)}/></label>
          <p className="dim">{moveTo ? `${lessonCount(removed[0]?.count ?? 4)} move to ${QL.data.projects.find(item => item.id === moveTo)?.label}. ` : `${lessonCount(removed[0]?.count ?? 4)} `}{moveTo ? "They keep their history and who can see them." : "keep their history and who can see them."}</p>
          <div className="row"><Btn onClick={close}>Cancel</Btn><span className="sp"/><Btn pri disabled={!moveTo} onClick={() => { if (!moveTo) return; setMoved(`Moved ${lessonCount(removed[0]?.count ?? 4)} to ${QL.data.projects.find(item => item.id === moveTo)?.label}.`); setRemoved([]); }}>Move {lessonCount(removed[0]?.count ?? 4)}</Btn></div>
        </>) : null}
        {dialog !== "conflict" && dialog !== "move" ? <label className="lf-field">Project<Select label="Repository project" value={project} options={QL.data.projects.map(item => ({value:item.id,label:item.label}))} onChange={value => { setProject(value); setStatus(null); }}/></label> : null}
        {dialog === "move" ? null : dialog === "projects" ? <>
          <div className="st-r"><div className="st-l"><b>Store project lessons in Git</b><span>Changes save immediately.</span></div><Switch on={enabled} onChange={value => { setExport(value); setStatus(null); }} label={"Store lessons in Git for " + selected.label}/></div>
          <p>{lessonCount(counts.export)} available to export to <code>{repositoryFolder}</code> in {selected.label}.</p>
          <p className="st-foot">Anyone with repository access can read exported lessons. To remove exported files, delete them from the repository and commit that change.</p>
          <div className="row"><Btn sm disabled={!enabled || !counts.export} onClick={() => { if (enabled) act(`Exported ${lessonCount(counts.export)} to ${repositoryFolder}.`, "Could not write the project lessons. Try again."); }}>Export now</Btn><span className="sp"/><Btn pri onClick={close}>Done</Btn></div>
        </> : dialog === "conflict" ? <>
          <h3 className="lf-lesson-title">Invoice changes need an audit entry</h3><p className="dim">Changed on this computer and in the repository for {selected.label}.</p>
          {stale ? <p role="alert">This lesson changed while you were choosing. <button type="button" className="lnk" onClick={() => { setStale(false); setChoice(null); setStatus({ message: "Versions refreshed. Choose a version to keep." }); }}>Refresh versions</button></p> : status ? <p role="status">{status.message}</p> : null}
          <fieldset className="lf-versions"><legend>Version to keep using</legend><label><input type="radio" name="lesson-version" checked={choice === "local"} onChange={() => setChoice("local")}/><span><b>This computer · revision 7</b><span>Keep the invoice change and audit entry in one transaction.</span></span></label><label><input type="radio" name="lesson-version" checked={choice === "repository"} onChange={() => setChoice("repository")}/><span><b>Repository version · revision 8</b><span>Keep the invoice change, audit entry <strong>and outbox event</strong> in one transaction.</span></span></label></fieldset>
          <p>Keeping a version creates a new revision and preserves both histories.</p>
          <div className="row"><Btn onClick={() => { setDialog("restore"); setStatus(null); }}>Back</Btn><span className="sp"/><Btn pri disabled={!choice || stale} onClick={() => { if (!choice || stale) return; setRestores(before => ({ ...before, [project]: { conflict: false, message: "Version saved as revision 9. Both histories are kept." } })); setDialog("restore"); setStatus(null); }}>Keep selected version</Btn></div>
        </> : <>
          {restoreResult?.message ? <p role="status" className="lf-result">{restoreResult.message}</p> : <p>{lessonCount(counts.restore)} available to read from <code>{repositoryFolder}</code> in {selected.label}. If both versions changed, both are kept for review.</p>}
          {restoreResult?.conflict ? <div className="st-r"><div className="st-l"><b>1 lesson needs a version choice</b></div><Btn onClick={() => compare(project)}>Compare versions</Btn></div> : null}
          <div className="row">
            {restoreResult ? <><span className="sp"/><Btn pri onClick={close}>Done</Btn></> : <><Btn onClick={close}>Cancel</Btn><span className="sp"/><Btn pri disabled={!counts.restore} onClick={restore}>{status?.error ? "Try again" : "Restore lessons"}</Btn></>}
          </div>
        </>}
        {status && dialog !== "conflict" && dialog !== "move" && (dialog !== "restore" || status.error) ? <p role={status.error ? "alert" : "status"} className="lf-result">{status.message}</p> : null}
      </section></div> : null}
    </>;
  }
  QL.MemoryPortability = MemoryPortability;
})();
