(function () {
  const QL = window.QL;
  const { useEffect, useRef, useState } = React;
  const { Icon, Mark, Btn, IconBtn, Select, Popover } = QL;
  const AGENTS = [{ value: "claude", label: "Claude Code" }, { value: "codex", label: "Codex" }, { value: "pi", label: "Pi" }, { value: "oh-my-pi", label: "Oh My Pi" }, { value: "opencode", label: "OpenCode" }, { value: "cursor", label: "Cursor" }, { value: "grok", label: "Grok" }, { value: "antigravity", label: "Antigravity" }, { value: "copilot", label: "GitHub Copilot" }, { value: "other", label: "Another agent" }];
  // Effort and role icons from the one meaning map (parts.jsx QL.ICON).
  // Claude Code also accepts Max (claude --effort max); the other agents keep their own levels.
  const EFFORT_KEY = { Low: "low", Medium: "medium", High: "high", "Extra high": "xhigh", Max: "max", "Agent’s settings": "agent" };
  const effortOptions = (agent) => (["claude", "codex", "pi", "opencode", "grok", "copilot"].includes(agent) ? ["Low"] : []).concat(["Medium", "High", "Extra high"], agent === "claude" ? ["Max"] : [], ["Agent’s settings"]).map((e) => ({ value: e, label: e, icon: QL.ICON["effort." + EFFORT_KEY[e]] }));
  const nameOf = (id) => AGENTS.find((agent) => agent.value === id)?.label || "Your agent";
  const modelOf = (id) => id === "claude" ? "Opus 5.6" : id === "codex" ? "GPT-6.2 Sol" : id === "antigravity" ? "Gemini 4 Neon (High)" : "Agent’s settings";
  // One model list per agent for every picker (marks.jsx); Claude Code and Codex lead with their best model, the others with the agent's own settings.
  const launchModelsOf = (id) => { const list = QL.AgentFacts.modelsOf(id).map((m) => m.label); return id === "claude" || id === "codex" || id === "antigravity" ? list.concat("Agent’s settings") : ["Agent’s settings"].concat(list); };
  // The launch menus' options: the same strings, the Add a model row carrying its agent so the menu can open its field.
  const launchOptionsOf = (id) => launchModelsOf(id).map((m) => m === QL.AgentFacts.ADD_MODEL ? { value: m, label: m, icon: "plus", add: QL.AgentFacts.agentKey(id) } : { value: m, label: m, icon: (QL.AgentFacts.modelsOf(id).find((x) => x.label === m) || {}).icon });
  const installedAgentsOf = (app) => AGENTS.filter((item) => item.value !== "other" && (app.s.config.installedAgents || ["claude", "codex", "pi", "opencode", "cursor", "grok", "antigravity", "copilot"]).includes(item.value));
  const preferredAgentOf = (app) => installedAgentsOf(app)[0]?.value || "other";
  /* One agent row wherever an agent starts (Max, 11 November 2026). New task (the planner and each extra planner),
     New chat, Start the build, New artifact, the Agent tab's Continue card and Iterate on this artifact all show the
     same three picks in a row: the agent with its mark, its model (grouped by family when the agent offers several)
     and its effort. Nothing waits under Options. Antigravity changes effort by selecting another native model ID. */
  const EFFORT_IN_MODEL = ["cursor", "antigravity"];
  const hasEffort = (agent) => agent !== "other" && !EFFORT_IN_MODEL.includes(agent);
  // The family a model belongs to, from its id and name; an agent's own router (Auto, Composer) is the agent's group (run/model-family.ts).
  const familyOf = (agent, m) => { const s = (m.value + " " + m.label).toLowerCase(); return /claude|opus|sonnet|haiku|fable|anthropic/.test(s) ? "Claude" : /gpt|openai/.test(s) ? "GPT" : /gemini|google/.test(s) ? "Gemini" : /grok/.test(s) ? "Grok" : /deepseek/.test(s) ? "DeepSeek" : /qwen/.test(s) ? "Qwen" : /llama/.test(s) ? "Llama" : /^auto$|composer/.test(m.label.toLowerCase()) ? nameOf(agent) : "Other"; };
  // The model menu: grouped under family headings only when the agent offers more than one family.
  function groupedOptionsOf(agent, keep = () => true) {
    const list = launchOptionsOf(agent).filter(keep);
    const own = (m) => m.add || m.value === "Agent’s settings";
    const families = [...new Set(list.filter((m) => !own(m)).map((m) => familyOf(agent, m)))];
    if (families.length < 2) return list;
    const ownFirst = list[0] && list[0].value === "Agent’s settings";
    const settings = list.filter((m) => m.value === "Agent’s settings"), adds = list.filter((m) => m.add);
    return (ownFirst ? settings : []).concat(families.flatMap((f) => list.filter((m) => !own(m) && familyOf(agent, m) === f).map((m) => ({ ...m, group: f }))), ownFirst ? [] : settings, adds);
  }
  const effortLabel = (effort) => effort ? effort[0].toUpperCase() + effort.slice(1) : "High";
  function AgentPick({ app, value, onChange, scope, role = "Model", agents, keep, rec, onRemove, removeLabel, reserve = false, onAgent }) {
    const list = agents || installedAgentsOf(app);
    const options = groupedOptionsOf(value.agent, keep);
    const first = (options.find((o) => !o.add) || {}).value;
    const model = options.some((o) => o.value === value.model) ? value.model : value.model || first;
    const variants = value.agent === "antigravity" ? QL.antigravityPicks(options, model) : null;
    const effort = variants ? variants.efforts.length > 0 : hasEffort(value.agent);
    const pickAgent = onAgent || ((agent) => onChange({ agent, model: launchModelsOf(agent)[0], effort: "High" }));
    return <div className="agent-pick" role="group" aria-label={scope} data-effort={effort ? "separate" : "in-model"} data-x={onRemove || reserve ? "true" : undefined}>
      <span className="agent-pick-agent" title="Agent"><Select marks label={scope + ": agent"} width="100%" value={value.agent} options={list} onChange={pickAgent}/></span>
      <span className="agent-pick-model" title={role + ": " + ((options.find((o) => o.value === model) || {}).label || model)}><Select label={scope + ": " + role.toLowerCase()} width="100%" value={model} rec={rec === undefined ? launchModelsOf(value.agent)[0] : rec} options={variants?.models ?? options} onChange={(next)=>onChange({model:next})}/></span>
      {effort ? <span className="agent-pick-effort" title="Effort"><Select label={scope + ": effort"} width="100%" value={variants ? model : effortLabel(value.effort)} options={variants?.efforts ?? effortOptions(value.agent)} onChange={(next)=>onChange(variants ? {model:next} : {effort:next})}/></span> : null}
      {onRemove ? <IconBtn icon="x" sm label={removeLabel} onClick={onRemove}/> : reserve ? <span className="agent-pick-x" aria-hidden="true"/> : null}
    </div>;
  }
  // A start surface's agent: a quiet heading that names the role, then the row.
  function AgentPickBlock({ heading, icon, id, children, extra }) {
    return <div className="agent-picks" id={id} data-screen-label={heading}>
      <div className="agent-picks-head"><span className="launch-k">{icon ? <Icon name={icon} size={13}/> : null}{heading}</span>{extra}</div>
      {children}
    </div>;
  }
  function launchDefaults(app, saved = {}, modelFor = modelOf) {
    const available = installedAgentsOf(app);
    const agent = saved.agent === "other" || available.some(item=>item.value === saved.agent) ? saved.agent : preferredAgentOf(app);
    const models=launchModelsOf(agent), model=models.includes(saved.model)?saved.model:modelFor(agent);
    return Object.assign({ model, effort: "High", runWhere: "app", agentView: "conversation", works: "checkout", branch: QL.data.task.branch, checkout: app.v.projects.find(item=>item.id === QL.data.task.project)?.path || "Project checkout", worktree: "", continuation: "new" }, saved, { agent, model, agentView:"conversation", runWhere: agent === "other" ? "terminal" : saved.runWhere || "app" });
  }
  // Why the build should not share this checkout, or null: another agent session works here, or other
  // work left uncommitted changes. Illustrative in the model (Prototype controls › Checkout).
  const BUSY_REASONS = { session: "Another agent session is working in this checkout.", changes: "14 files here have uncommitted changes from other work." };
  // When files this Plan changes have uncommitted edits here, a new worktree would start without them:
  // the build stays in this checkout and the line says why (illustrative count).
  const OVERLAP = { stay: "3 files this Plan changes have uncommitted edits here, so the build stays in this checkout to keep them.", leave: "A new worktree starts without the uncommitted edits to 3 files this Plan changes." };
  const checkoutBusy = (app) => app.s.checkoutBusy === "overlap" ? null : BUSY_REASONS[app.s.checkoutBusy] || null;
  function busyLine(busy, works, overlap) {
    if (overlap) return <small className="launch-why">{works === "worktree" ? OVERLAP.leave : OVERLAP.stay}</small>;
    if (!busy) return null;
    return <small className="launch-why">{works === "worktree" ? "Recommended: " + busy.charAt(0).toLowerCase() + busy.slice(1) : busy + " Commits from both may wait for each other."}</small>;
  }
  // A scrolling list that ends on a whole row: its height is cut after the last group heading or row that fits whole,
  // never in the middle of one, and never right after a heading whose rows are out of sight.
  function FitList({ label, cap, children }) {
    const ref = useRef(null);
    React.useLayoutEffect(() => {
      const list = ref.current;
      if (!list) return;
      list.style.maxHeight = "";
      if (list.scrollHeight <= cap + 1) return;
      const top = list.getBoundingClientRect().top;
      const rows = [...list.querySelectorAll('[role="option"], .launch-project-group')].map((node) => ({ head: node.matches(".launch-project-group"), end: node.getBoundingClientRect().bottom - top + list.scrollTop }));
      let fit = rows.filter((row) => row.end <= cap);
      while (fit.length && fit[fit.length - 1].head) fit = fit.slice(0, -1);
      if (fit.length) list.style.maxHeight = Math.floor(fit[fit.length - 1].end + 0.5) + "px";
    });
    return <div ref={ref} role="listbox" aria-label={label}>{children}</div>;
  }
  function LaunchProjectPicker({app,value,onChange,known=false}) {
    const [open,setOpen]=useState(new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("projects")==="open");
    const [search,setSearch]=useState("");
    const [folder,setFolder]=useState("");
    const remote=app.s.remoteFolders===true;
    const choices=app.v.projects.flatMap((project,index)=>(project.paths || [project.path || project.folder]).concat(index===0 ? [worktreeOf(project.path || project.folder,"billing")] : []).map(path=>({project,path})));
    const shown=choices.filter(item=>(app.v.projectTile(item.project.id).label+" "+item.path).toLowerCase().includes(search.toLowerCase()));
    const selected=app.v.projects.find(item=>item.id===value.project);
    return <div className={"launch-project"+(remote?" remote":"")}><div className="launch-project-row"><div className="launch-project-select"><button type="button" className="launch-project-trigger" role="combobox" aria-expanded={open} aria-label="New task: project" onClick={()=>setOpen(!open)}>{selected?<QL.Tile f={app.v.projectTile(selected.id)} xs/>:null}<span><b>{selected?app.v.projectTile(selected.id).label:known?"Any project folder":"Choose a project folder"}</b><small title={value.checkout}>{value.checkout}</small></span><Icon name="chevron-down" size={14}/></button><Popover open={open} onClose={()=>setOpen(false)} align="left" className="launch-project-menu"><input className="field" placeholder="Search projects or folders…" aria-label="Search projects or folders" value={search} onChange={event=>setSearch(event.target.value)} autoFocus/><FitList label="Project folders" cap={260}>{app.v.projects.map(project=>{const rows=shown.filter(item=>item.project.id===project.id);return rows.length?<div key={project.id} role="group" aria-label={app.v.projectTile(project.id).label}><b className="launch-project-group" title={app.v.projectTile(project.id).label}>{app.v.projectTile(project.id).label}</b>{rows.map(item=><button type="button" key={item.path} role="option" aria-selected={item.path===value.checkout} title={item.path} onClick={()=>{onChange({project:project.id,checkout:item.path});setOpen(false);}}><span>{item.path.split("/").filter(Boolean).at(-1)}</span><small>{item.path}</small></button>)}</div>:null;})}{!shown.length?<p>No matching project folders.</p>:null}</FitList></Popover></div>{remote||known?null:<button type="button" className="btn launch-folder-btn" title="Pick any folder on this computer" onClick={()=>app.toast("Native folder picker opens · illustrative")}><Icon name="folder-open" size={15}/>Choose folder…</button>}</div>{remote&&!known?<div className="launch-remote-folder"><label htmlFor="remote-task-folder">Folder path</label><input id="remote-task-folder" className="field" placeholder="Absolute folder path" value={folder} onChange={event=>setFolder(event.target.value)}/><Btn disabled={!folder.trim()} onClick={()=>{const path=folder.trim();const known=app.v.projects.find(project=>(project.paths||[project.path]).includes(path));const id=known?.id||"remote-folder";if(!known)app.set({added:[...(app.s.added||[]).filter(project=>project.id!==id),{id,folder:path.split(/[\\/]/).filter(Boolean).at(-1)||"project",path,tasks:0}]});onChange({project:id,checkout:path});setFolder("");}}>Use folder</Btn></div>:null}</div>;
  }
  function LaunchFields({ app, value, onChange, scope, workspace = true, sameSession = false, runtimeSupport = null, busy = null, overlap = false, location = true, folded = false }) {
    const available = installedAgentsOf(app);
    const models = launchModelsOf(value.agent);
    const changeAgent = (agent) => onChange({ agent, model: launchModelsOf(agent)[0], effort: "High", runWhere: agent === "other" ? "terminal" : value.runWhere });
    // The shared agent row (agent · model · effort, all in view); Options is gone, `folded` is kept as a no-op.
    void folded; void models;
    const retained = sameSession && value.runWhere === "terminal" && value.continuation === "same";
    const agentChoices = location ? available.concat([{value:"other",label:"Another agent"}]) : available.length ? available : [{value:"other",label:"No installed agents",disabled:true}];
    return <div className="launch-fields">
      {value.agent !== "other" && !retained ? <AgentPick app={app} value={value} onChange={onChange} scope={scope} agents={agentChoices} onAgent={changeAgent}/> : <div className="agent-pick" role="group" aria-label={scope}><span className="agent-pick-agent" title="Agent"><Select marks label={scope + ": agent"} width="100%" value={value.agent} options={agentChoices} off={!location && !available.length} onChange={changeAgent}/></span><p className="dim launch-retained">{retained ? "Keeps the current session’s model and effort." : "Your agent controls its model and effort."}</p></div>}
      {!location || runtimeSupport?.supported === false ? null : <div className="launch-location"><span>Where agents run</span><QL.Seg label={scope + ": where agents run"} value={value.agent === "other" ? "terminal" : value.runWhere} options={[{value:"app",label:"In the App",icon:QL.ICON["run.app"],disabled:value.agent === "other"},{value:"terminal",label:"In my own agent",icon:QL.ICON["run.terminal"]}]} onChange={(runWhere)=>onChange({runWhere})}/></div>}
      {!available.length ? <p className="dim" role="status">No supported agent is installed. Connect another coding agent, or install Claude Code, Codex, Pi, Oh My Pi, OpenCode, Cursor, Grok, Antigravity or GitHub Copilot.</p> : <p className="launch-detection">Available agents are detected on this computer.</p>}
      {workspace ? <section className="launch-workspace"><div className="launch-workspace-row"><label>Workspace<Select label={scope + ": workspace"} width="100%" value={value.works} options={[{value:"checkout",label:"Project checkout"},{value:"branch",label:"New branch"},{value:"worktree",label:"New worktree"}]} onChange={(works)=>onChange({works,continuation:works === "checkout" ? value.continuation : "new",branch:works !== "checkout" && value.branch === QL.data.task.branch ? "task/" + QL.data.task.slug.replace(/^\d{4}-\d{2}-\d{2}-/, "") : value.branch,worktree:value.worktree || value.checkout + "-worktrees/" + QL.data.task.slug.replace(/^\d{4}-\d{2}-\d{2}-/, "")})}/></label>{value.works === "checkout" ? <span className="launch-branch" title={value.checkout}><Icon name="git-branch" size={13}/>{value.branch || "Current branch"}</span> : null}</div>{busyLine(busy,value.works,overlap)}{value.works !== "checkout" ? <label>New branch<input className="field" value={value.branch || ""} onChange={(event)=>onChange({branch:event.target.value})}/></label> : null}{value.works === "worktree" ? <label>Worktree folder<input className="field" value={value.worktree || ""} onChange={(event)=>onChange({worktree:event.target.value})}/></label> : null}</section> : null}
      {sameSession && value.runWhere === "terminal" ? <label className="launch-external">Continue<Select label={scope + ": continuation"} width="100%" value={value.continuation} options={[{value:"same",label:"In this external session",disabled:value.works !== "checkout"},{value:"new",label:"In a fresh session"}]} onChange={(continuation)=>onChange({continuation})}/></label> : null}
    </div>;
  }
  function LaunchFiles({value,onChange,lead=null}) {
    const sizeOf=(file)=>file.size < 1024*1024 ? Math.max(1,Math.round(file.size/1024))+" KB" : (file.size/1024/1024).toFixed(1)+" MB";
    const files=value.files || [];
    const [problem,setProblem]=useState(""), [preview,setPreview]=useState(null), [words,setWords]=useState("");
    const opener=useRef(null), dialog=useRef(null);
    const pictures=React.useMemo(()=>files.map(file=>URL.createObjectURL(file)),[files]);
    useEffect(()=>()=>pictures.forEach(url=>URL.revokeObjectURL(url)),[pictures]);
    useEffect(()=>{
      if(!preview)return;
      let active=true;const file=preview.file;setWords("");
      if(!file.type?.startsWith("image/")&&!/\.pdf$/i.test(file.name))file.slice(0,131072).text().then(text=>{if(active)setWords(text);},()=>{if(active)setWords("Could not read this file.");});
      const before=opener.current;dialog.current?.focus();
      const escape=event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();setPreview(null);}};
      window.addEventListener("keydown",escape,true);
      return()=>{active=false;window.removeEventListener("keydown",escape,true);if(before?.isConnected)before.focus();};
    },[preview]);
    const show=(event,file,index)=>{opener.current=event.currentTarget;setPreview({file,url:pictures[index],theme:document.querySelector(".ql")?.dataset.theme});};
    const add=(picked)=>{const next=files.concat(Array.from(picked || []));const bad=next.length > 6 ? "Attach at most six files." : next.some(file=>file.size > 10*1024*1024) ? "Each file must be 10 MB or smaller." : "";setProblem(bad);if(!bad)onChange({files:next});};
    return <div className="launch-files" onDragOver={event=>{if(event.dataTransfer.types.includes("Files"))event.preventDefault();}} onDrop={event=>{event.preventDefault();add(event.dataTransfer.files);}}>
      <div className="row launch-files-row" style={{flexWrap:"wrap",gap:8}}>{lead}<label className="btn sm cm-attach" title="Images, PDFs or text · up to 6 files, 10 MB each" style={{display:"inline-flex",flexDirection:"row",alignItems:"center",gap:6,width:"auto"}}><Icon name="paperclip" size={14}/>Attach files<input type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.log,.json,.md,.csv,.yaml,.yml" aria-label="Attach files to this launch" onChange={event=>{add(event.target.files);event.target.value="";}}/></label></div>
      {files.length ? <ul className="cm-files" aria-label="Attached files" style={{padding:0,listStyle:"none"}}>{files.map((file,index)=>file.type?.startsWith("image/")?<li className="cm-img" key={index}><button type="button" className="attachment-thumb" aria-label={"Preview "+file.name} onClick={event=>show(event,file,index)}><img src={pictures[index]} alt={file.name}/></button><span className="cm-img-cap">{file.name}</span><button type="button" className="cm-x" aria-label={"Remove "+file.name} onClick={()=>onChange({files:files.filter((_,i)=>i!==index)})}><Icon name="x" size={12}/></button></li>:<li className="cm-file" key={index}><Icon name="file-text" size={13}/><button type="button" className="attachment-name" title={file.name+" · "+sizeOf(file)} onClick={event=>show(event,file,index)}>{file.name}</button><span className="k">{file.type === "application/pdf" ? "PDF" : sizeOf(file)}</span><button type="button" className="cm-x in" aria-label={"Remove "+file.name} onClick={()=>onChange({files:files.filter((_,i)=>i!==index)})}><Icon name="x" size={12}/></button></li>)}</ul>:null}
      {preview ? ReactDOM.createPortal(<div className="ql attachment-scrim" data-theme={preview.theme} onMouseDown={event=>{if(event.target===event.currentTarget)setPreview(null);}}><section className="attachment-preview" role="dialog" aria-modal="true" aria-label={"Preview: "+preview.file.name} tabIndex={-1} ref={dialog}><header><b>{preview.file.name}</b><a className="btn sm" href={preview.url} download={preview.file.name}>Download file</a><button type="button" className="btn sm" aria-label="Close preview" onClick={()=>setPreview(null)}>Close</button></header><div className="attachment-preview-body">{preview.file.type?.startsWith("image/")?<img src={preview.url} alt={preview.file.name}/>: /\.pdf$/i.test(preview.file.name)?<p>PDF preview is unavailable in this view. Download the file to inspect it.</p>:<><pre>{words || "Reading file…"}</pre>{preview.file.size>131072?<p>Showing the first 128 KB. Download the file to read all of it.</p>:null}</>}</div></section></div>,document.body):null}
      {problem?<p role="alert" className="agent-validation">{problem}</p>:null}
    </div>;
  }
  const NT_MARK = { "New task": "list-checks", "New chat": "message-square", "New review": "scan-eye" };
  function LaunchCard({ app, title, children, actions, onClose }) {
    const ref = useRef(null);
    useEffect(()=>{const before=document.activeElement;(ref.current?.querySelector("[data-autofocus]") || ref.current?.querySelector("textarea") || ref.current?.querySelector(".launch-card-body [role=radio][aria-checked=true]") || ref.current?.querySelector(".launch-card-body button") || ref.current?.querySelector("button"))?.focus();return()=>{if(before?.isConnected)before.focus();};},[]);
    return <div className="scrim agent-scrim" onMouseDown={(event)=>{if(event.target === event.currentTarget)onClose();}}><section id={title === "New task" ? "new-task-dialog" : title === "New chat" ? "new-chat-dialog" : title === "New review" ? "new-review-dialog" : title === "Start the workflow" || title === "Convert to task" ? "start-workflow-dialog" : title === "Start the build" ? "build-card" : undefined} data-screen-label={title} className={"dialog agent-dialog launch-card"+(title === "Start the build" ? " launch-build-card" : NT_MARK[title] ? " nt" : "")} ref={ref} role="dialog" aria-modal="true" aria-label={title} onKeyDown={(event)=>{if(event.key === "Escape"){event.stopPropagation();onClose();}if(event.key === "Tab"){const items=[...ref.current.querySelectorAll("button,input,textarea,select")].filter(el=>!el.disabled&&el.getClientRects().length);const first=items[0],last=items.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}><header className="row"><h2>{NT_MARK[title] ? <Icon name={NT_MARK[title]} size={16}/> : null}{title}</h2><span className="sp"/><IconBtn icon="x" label="Close" onClick={onClose}/></header><div className="launch-card-body">{children}</div><footer className="launch-actions">{actions}</footer></section></div>;
  }
  function launchValid(value) {
    const branch=String(value.branch || "").trim();
    return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) && !/(\.\.|\/\/|(^|\/)\.|\.lock$|[/.]$)/.test(branch) && branch !== "HEAD" && (value.works !== "worktree" || (branch !== QL.data.task.branch && /^(\/|[A-Za-z]:[\\/])/.test(value.worktree || "")));
  }
  // The kind decides the lane the workflow takes; the request, its files and where the agent runs follow.
  const KINDS = [
    { value: "feature", label: "Feature", ask: "What do you want to build?", placeholder: "For example: add rate limits to the public API\nor paste a GitHub, GitLab, Jira, Confluence or shared link", hint: "The agent agrees with you what done means, then plans the change.", prompt: "start feature", empty: "[describe the feature]", prefix: "feat/" },
    { value: "bugfix", label: "Bugfix", ask: "What is broken?", placeholder: "For example: invoices show last month’s usage after a plan change\nor paste a GitHub, GitLab, Jira, Confluence or shared link", hint: "The agent confirms what goes wrong and what should happen, then plans the fix.", prompt: "start bug", empty: "[describe the bug]", prefix: "fix/" },
    { value: "chat", label: "Chat", ask: "What do you want to work on?", placeholder: "For example: why does the usage export skip archived accounts?", hint: "A conversation with the agent, with no steps or approvals. Ask it to save a plan, build in slices or convert it to a task whenever you want.", prompt: "start chat", empty: "[describe what you want to work on]", prefix: "chat/" },
    // New review (src/ui/new-task-copy.tsx REVIEW): one field, a pull request link or nothing for the current branch.
    { value: "review", label: "Review", ask: "What should it review?", placeholder: "Paste a pull request link, or leave this empty to review the current branch", hint: "Runs your project's checks and an independent review on a change that already exists. It reports what it finds; nothing is changed or posted unless you say so.", prompt: "start review", empty: "the current branch", prefix: "review/" },
  ];
  const kindOf = (value) => KINDS.find((kind) => kind.value === value) || KINDS[0];
  // How a Feature or Bugfix starts: planned here (the Plan), or from a plan the person already has. The plan is
  // kept word for word; the agent writes a short Plan that maps it onto what QualityLayer checks, and the person approves both.
  const STARTS = [
    { value: "plan", label: "Plan with QualityLayer", icon: QL.ICON["step.plan"] },
    { value: "existing", label: "Existing plan", icon: "file-text", ask: "Paste the plan", placeholder: "Paste here, or attach a .md or .txt file", line: "Starts from your plan. You still approve the Plan before any code.", hint: "Implement a plan you already have. It is kept exactly as given; other attachments are context. The agent maps it onto what QualityLayer checks and asks only what it leaves open; you approve that Plan before any code.", prompt: "implement this existing plan", empty: "[attach or paste the plan]" },
  ];
  const startOf = (kind, value) => kind.value === "chat" ? STARTS[0] : STARTS.find((start) => start.value === value) || STARTS[0];
  const linesOf = (text) => text ? text.split("\n").length : 0;
  const STOP_WORDS = ["the", "a", "an", "to", "of", "for", "and", "in", "on", "with", "after", "when", "from", "by", "is", "are"];
  const slugOf = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((word) => word && !STOP_WORDS.includes(word)).slice(0, 4).join("-");
  // Files attached for an agent outside the App are saved on this computer when the prompt is copied; the prompt names each path.
  const ATTACH_FOLDER = "~/.qualitylayer/attachments/2026-10-20-1904/";
  const filesLines = (files) => files?.length ? "\n\nAttached files:\n" + files.map((file) => "- " + ATTACH_FOLDER + file.name).join("\n") : "";
  // In the App, a native agent runs beside the task and every question and comment happens in the App.
  // Outside, any coding agent gets one prompt and asks its questions where it runs.
  function WhereChoice({ value, onChange, scope, appOff, quiet = false }) {
    const refs = useRef([]);
    const options = [
      { value: "app", title: "In the App", tag: "Default", line: "The agent runs beside your task. Questions and feedback happen here." },
      { value: "terminal", title: "In my own agent", line: "Your terminal, IDE or agent app: Claude Code, Codex, T3 Code, Orca… Questions and feedback happen there." },
    ];
    const move = (event, at) => {
      if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) return;
      const next = options[(at + 1) % options.length];
      event.preventDefault();
      if (next.value === "app" && appOff) return;
      onChange(next.value);
      refs.current[(at + 1) % options.length]?.focus();
    };
    return <div className="launch-where" role="radiogroup" aria-label={scope + ": where the agent runs"}>{options.map((option, at) => {
      const off = option.value === "app" && !!appOff, on = value === option.value;
      return <button key={option.value} ref={(node) => { refs.current[at] = node; }} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} disabled={off} className={"launch-where-option" + (on ? " on" : "")} data-quiet={quiet && !off ? "true" : undefined} title={quiet && !off ? option.line : undefined} aria-describedby={quiet && !off ? "where-" + scope + "-" + option.value : undefined} onClick={() => onChange(option.value)} onKeyDown={(event) => move(event, at)}><span className="launch-where-dot" aria-hidden="true"/><span className="launch-where-text"><b><Icon name={QL.ICON["run." + option.value]} size={14} className="launch-where-ic" />{option.title}{option.tag && !off ? <span className="launch-recommended">{option.tag}</span> : null}</b><small id={"where-" + scope + "-" + option.value} className={quiet && !off ? "sr-only" : undefined}>{off ? appOff : option.line}</small></span></button>;
    })}</div>;
  }
  // Only the agents the App can run itself; any other coding agent is the outside path.
  function AgentRow({ app, value, onChange, scope, roleLabel, expanded = false, inline = false, heading, reserve = false, children }) {
    // Every caller gets the one shared row, agent · model · effort, all in view (Max, 11 November 2026). The Agent
    // tab's cards (inline) show it bare under their own title; a start card gives it a heading that names the role.
    void expanded;
    const role=roleLabel || (scope === "Build" ? "Lead" : "Planner");
    const choosePlanner=scope === "New task" && role === "Planner" ? agent=>onChange({agent,model:planningValueOf(app,agent),effort:"High"}) : undefined;
    const row=<AgentPick app={app} value={value} onChange={onChange} scope={scope} role={role} reserve={reserve} onAgent={choosePlanner}/>;
    const off=scope === "Continue task" ? null : <PermissionsOff app={app} agent={value.agent} approvals={scope === "New task" || scope === "Build"}/>;
    return inline ? <>{row}{off}</> : <AgentPickBlock heading={heading || (role === "Planner" ? "Planner" : "Agent")} icon={role === "Planner" ? QL.ICON["step.plan"] : QL.ICON.agent} id={role === "Planner" ? "planner" : "agent"}>{row}{children}{off}</AgentPickBlock>;
  }
  // The App's PermissionsOff.tsx: wherever an agent starts without its own permission prompts, one line says so.
  function PermissionsOff({ app, agent, approvals }) {
    if (!agent || agent === "other" || !buildPermissionLabel(app.s.config, agent).match(/bypass|full access|everything/i)) return null;
    return <div className="launch-perm-off" role="status"><Icon name={QL.ICON["perm.bypass"]} size={14}/><span>{NO_PROMPTS}</span>{approvals ? <QL.InfoHint text="The agent runs commands and edits files without asking. The task still stops for your approvals."/> : null}<ChangePermissions app={app}/></div>;
  }
  const NO_PROMPTS = "Runs without permission prompts";
  function ChangePermissions({ app }) {
    return <button type="button" className="lnk" aria-label="Change agent permissions" onClick={()=>{app.set({agentDialog:null,pop:null});app.go({view:"settings",tab:"agents"});}}>Change</button>;
  }
  // The start cards' one rule for labels (NewTaskParts.tsx LaunchRow): a mark and a name in the shared column, then the control.
  const LaunchRow = ({ icon, label, children }) => <div className="nt-row"><span className="nt-k"><Icon name={icon} size={14}/>{label}</span><div className="nt-v">{children}</div></div>;
  function PermissionRow({ app, agent }) {
    const label = buildPermissionLabel(app.s.config, agent), off = /bypass|full access|everything/i.test(label);
    return <LaunchRow icon={QL.ICON[off ? "perm.bypass" : "perm.ask"]} label="Permissions"><p className="nt-value">{off ? NO_PROMPTS : label === "Agent settings" ? `Keeps ${QL.AgentFacts.agentName(agent)}’s own prompts` : label}<ChangePermissions app={app}/></p></LaunchRow>;
  }
  /* Where the agent runs, the factory, the agent and the branch: the rows under the request, in the order a person decides
     them (NewTaskLaunch.tsx). What few people change shows its value and opens on demand. */
  function WhereRow({ value, onChange, scope, appOff, hints = {} }) {
    return <LaunchRow icon={QL.ICON["run.app"]} label="Runs"><QL.Seg label={scope + ": where the agent runs"} value={value.runWhere} options={[{value:"app",label:"In the App",icon:QL.ICON["run.app"],hint:hints.app || "The agent runs beside your task. Questions and feedback happen here.",disabled:!!appOff},{value:"terminal",label:"In my own agent",icon:QL.ICON["run.terminal"],hint:hints.terminal || "Your terminal, IDE or agent app: Claude Code, Codex, T3 Code, Orca… Questions and feedback happen there."}]} onChange={(runWhere)=>onChange({runWhere})}/>{appOff ? <p className="launch-kind-line" role="status">{appOff}</p> : null}</LaunchRow>;
  }
  // The built-in task factories that New task offers, some of them left out here. `path` is FactoryPath.tsx: each stage by its icon and name, and whether it stops for the person.
  const STANDARD_PATH = [["Plan","list-checks",1],["Implement","hammer"],["Verify","clipboard-check",1]];
  const FACTORY_PATHS = {
    bugfix: [["Reproduce","bug-play",1],["Root cause","list-checks",1],["Fix","hammer"],["Verify & PR","clipboard-check",1]],
    "ci-flake-healer": [["Collect Logs & Reproduce","list-checks",1],["Root-Cause Fix","hammer"],["Soak Proof (5 runs)","shield-check"],["Verify & Draft Fix PR","clipboard-check",1]],
    "data-logic-change": [["Agree on the Numbers","list-checks",1],["Build","hammer"],["Old Against New","shield-check"],["Verify & PR","clipboard-check",1]],
    "version-upgrade": [["Try the New Version","list-checks",1],["Upgrade","hammer"],["Old Against New","shield-check"],["Verify & PR","clipboard-check",1]],
    "performance-fix": [["Measure & Try","list-checks",1],["Build","hammer"],["Compare","shield-check"],["Verify & PR","clipboard-check",1]],
    delivery: [["Plan","list-checks",1],["Implement","hammer"],["Simplify","sparkles"],["Pre-PR Checks","shield-check"],["Parallel Reviews","scan-eye"],["Verify & PR","clipboard-check",1]],
    "docs-and-release": [["Diff & Surface Audit","list-checks",1],["Update Docs & Changelog","hammer"],["Deslop & Link/Build Checks","scan-eye"],["Visual Media Check","shield-check"],["Human Release Sign-Off","clipboard-check",1]],
    hotfix: [["Triage & Plan","list-checks",1],["Implement","hammer"],["Pre-PR Checks","shield-check"],["Verify & PR","clipboard-check",1]],
  };
  function FactoryPath({ path }) {
    const times = path.filter(([, , stops]) => stops).length;
    return <div className="fpath"><ol aria-label="Stages">{path.map(([name, icon, stops], at) => <li key={name} data-stops={stops ? true : undefined}><Icon name={icon} size={13}/><span>{name}</span>{stops ? <Mark state="you" sm/> : null}{at < path.length - 1 ? <Icon name="chevron-right" size={12} className="next"/> : null}</li>)}</ol><p><Mark state="you" sm/>Stops for you {times} times</p></div>;
  }
  const TASK_FACTORIES = [
    { value: "standard", label: "Standard", note: "Project default", path: STANDARD_PATH },
    ...[["bugfix","Bugfix"],["ci-flake-healer","Flaky test fix"],["data-logic-change","Data logic change"],["version-upgrade","Version upgrade"],["performance-fix","Performance fix"],["delivery","Feature delivery"],["docs-and-release","Docs and release"],["hotfix","Hotfix"]].map(([value,label])=>({value,label,path:FACTORY_PATHS[value]})),
  ];
  function FactoryRow({ app, value, onChange }) {
    const picked = TASK_FACTORIES.find((f) => f.value === value.factory) || TASK_FACTORIES[0];
    const chosen = !!value.checkout;
    return <LaunchRow icon="factory" label="Factory"><div className="nt-pair"><Select label="Choose factory" width="100%" value={picked.value} off={!chosen} options={chosen ? TASK_FACTORIES.map((f)=>({value:f.value,label:f.label,icon:"factory",hint:f.note})) : [{value:"standard",label:"Project default",icon:"factory"}]} onChange={(factory)=>onChange(factory === "hotfix" ? {factory,kind:"bugfix"} : {factory})}/><Btn onClick={()=>{app.set({pop:null});app.go({view:"factories"});}}>Browse factories</Btn></div>{chosen ? <div className="nt-line"><FactoryPath path={picked.path}/><button type="button" className="nt-fold" onClick={()=>app.toast("Opens what this factory lets you set for one task · illustrative")}>Task overrides<b>None</b><Icon name="chevron-right" size={13}/></button></div> : null}</LaunchRow>;
  }
  function AgentChoiceRow({ app, value, onChange, scope, role, label, icon }) {
    const onAgent = role === "Planner" ? (agent) => onChange({agent,model:planningValueOf(app,agent),effort:"High"}) : undefined;
    return <LaunchRow icon={icon} label={label}><div className="nt-pair"><AgentPick app={app} value={value} onChange={onChange} scope={scope} role={role} onAgent={onAgent}/><IconBtn icon="settings" label="Model settings" onClick={()=>{app.set({pop:null});app.go({view:"settings",tab:"models",modelAgent:value.agent});}}/></div></LaunchRow>;
  }
  function BranchRow({ value, onChange, current }) {
    const worktree = value.works === "worktree", here = value.checkout ? "Current branch · " + current : "Current branch";
    return <LaunchRow icon={QL.ICON["branch.current"]} label="Branch"><div className="nt-pair nt-branch"><Select label="New task: branch" width="100%" value={value.works} options={[{value:"checkout",label:here,icon:QL.ICON["branch.current"]},{value:"branch",label:"New branch",icon:QL.ICON["branch.new"]},{value:"worktree",label:"New worktree",icon:QL.ICON["branch.worktree"]}]} onChange={(works)=>onChange({works})}/>{value.works === "checkout" ? null : <input className="field" aria-label={worktree ? "New task: worktree name" : "New task: branch name"} value={(worktree ? value.worktreeName : value.branch) || ""} onChange={(event)=>onChange(worktree ? {worktreeName:event.target.value,nameEdited:true} : {branch:event.target.value,branchEdited:true})}/>}</div>{worktree && value.worktree ? <div className="launch-worktree-at"><span>Folder</span><code title={value.worktree}>{value.worktree}</code><span>Branch</span><code title={value.branch}>{value.branch}</code></div> : null}</LaunchRow>;
  }
  // The new branch follows the request until the person edits it. A worktree's folder is never asked for: like the
  // run's own worktree rule, it is <project's parent>/.qualitylayer-worktrees/<project>-<name>, next to the project.
  const worktreeOf = (checkout, slug) => { const parts = checkout.split("/"); const base = parts.pop(); return parts.join("/") + "/.qualitylayer-worktrees/" + base + "-" + slug.split("/").pop(); };
  // A new worktree is named once: the name gives its folder and its branch (the kind's prefix plus the name).
  const branchShown = (value, current, slug) => {
    const cut = slug.lastIndexOf("/") + 1, prefix = slug.slice(0, cut), name = value.nameEdited ? value.worktreeName || "" : slug.slice(cut);
    const branch = value.works === "checkout" ? current : value.works === "worktree" ? prefix + name : value.branchEdited ? value.branch : slug;
    return { ...value, worktreeName: name, branch, worktree: value.checkout && name ? worktreeOf(value.checkout, name) : "" };
  };
  function BranchChoice({ value, onChange, scope, current, busy = null, overlap = false, heading = "Branch", showPath = true }) {
    return <div className="launch-branch-choice" data-screen-label="Workspace">
      {/* At phone width the three segments stay one row with short labels (icon first). */}
      <div className="launch-branch-head"><span>{heading}</span><QL.Seg label={scope + ": branch"} value={value.works} options={(window.innerWidth <= 560 ? [["checkout","Current"],["branch","Branch"],["worktree","Worktree"]] : [["checkout","Current branch"],["branch","New branch"],["worktree","New worktree"]]).map(([v,l])=>({value:v,label:l,icon:QL.ICON[v === "checkout" ? "branch.current" : v === "branch" ? "branch.new" : "branch.worktree"]}))} onChange={(works)=>onChange({works})}/></div>
      {value.works === "checkout" ? <p className="launch-branch-line"><Icon name={QL.ICON["branch.current"]} size={13}/>{value.checkout ? <><b>{current}</b>{showPath ? <span title={value.checkout}>in {value.checkout}</span> : null}</> : <span>Choose a project to see its current branch.</span>}</p> : <div className="launch-branch-fields">{value.works === "worktree" ? <label>Worktree name<input className="field" value={value.worktreeName || ""} onChange={(event)=>onChange({worktreeName:event.target.value,nameEdited:true})}/></label> : <label>Branch name<input className="field" value={value.branch || ""} onChange={(event)=>onChange({branch:event.target.value,branchEdited:true})}/></label>}</div>}
      {value.works === "worktree" && value.worktree ? <div className="launch-worktree-at"><span>Folder</span><code title={value.worktree}>{value.worktree}</code><span>Branch</span><code title={value.branch}>{value.branch}</code></div> : null}
      {overlap ? busyLine(null, value.works, overlap) : null}
    </div>;
  }
  // In my own agent (4 November 2026, Max: "way too much text"): one prompt box with its Copy button, the
  // repository as a folder chip (full path on hover) and one muted line. Nothing else.
  // Every In my own agent reads the same (Max, 4 November 2026): New task, Start the build (also from the Plan's
  // approval, where the one button reads Approve and copy), New artifact and Run it in my own agent.
  // The folder chip copies its full path; after Copy the line says so.
  function TerminalPrompt({ folder, prompt, files, empty, action, onCopy, line, region }) {
    const [copied,setCopied]=useState(false);
    const [pathCopied,setPathCopied]=useState(false);
    const [copyFailed,setCopyFailed]=useState(false);
    const name=(folder || "").split("/").filter(Boolean).pop();
    const n=files?.length || 0;
    const saved=n ? " " + (n === 1 ? "1 file is" : n + " files are") + " saved here when you copy." : "";
    const copy=async()=>{try{if(onCopy)await onCopy();await navigator.clipboard.writeText(prompt);setCopied(true);setCopyFailed(false);}catch{setCopied(false);setCopyFailed(true);}};
    return <div className="outside-continue">
      <div className="outside-continue-prompt">
        <pre tabIndex={0} aria-label={region || "Prompt for your agent"} className={empty ? "empty" : undefined}><code>{prompt}</code></pre>
        <Btn pri icon={copied ? "check" : "copy"} disabled={empty} onClick={copy}>{copied ? "Copied" : action || "Copy"}</Btn>
      </div>
      {copyFailed && <p className="kd-bad" role="alert">The prompt was not copied. Select it above and copy it.</p>}
      <p className="outside-continue-meta">{name ? <button type="button" className="outside-continue-folder" title={folder} aria-label="Copy the folder path" onClick={async()=>{try{await navigator.clipboard.writeText(folder);setPathCopied(true);}catch{setPathCopied(false);}}}><Icon name={pathCopied ? "check" : "folder"} size={13}/><span>{name}</span></button> : null}{copied ? <span role="status">Copied. Paste the request into your agent.</span> : <span>{line || "Paste into any agent, or ask in your own words."}{saved}</span>}</p>
    </div>;
  }
  // What the card says differs for the chosen build agent, from the agent table (agents.json): Claude Code has none;
  // Codex and Claude Code expose the subagent model; Cursor folds effort into the model id and has no question picker. Other
  // agents are not drawn here (gap: their lines come from the same table at build time).
  // rec: the agent's recommended build model (agents.json build.orchestrator) and the few words that say why.
  const BUILD_FACTS = {
    claude: { diff: [], rec: "Opus 5.6", why: "Recommended · Opus 5.6 leads the build" },
    codex: { diff: [], rec: "GPT-6.3 Astra", why: "Recommended · GPT-6.3 Astra leads the build" },
    cursor: { effortInModel: true, diff: ["Effort is part of the model", "Questions as numbered choices", "No subagent model to pick here"], rec: "Opus 5.5 (High)", why: "Recommended · Opus 5.5 (High) leads the build" },
  };
  const buildFactsOf = (agent) => BUILD_FACTS[agent] || { diff: [] };
  const buildWorkersDefault = { claude: "claude-sonnet-5-6", codex: "gpt-6.2-sol" };
  const hasBuildWorkers = (agent) => Object.hasOwn(buildWorkersDefault, agent);
  const smallBuildPreview = () =>
    new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("size") === "small";
  const buildModelLabel = (agent, model) => model === "" ? "Agent’s settings" :
    (QL.AgentFacts.modelsOf(agent).find((choice) => choice.value === model) || {}).label || model;
  const buildModelOf = (config, agent, small) => {
    const saved = config.modelRoles?.[agent]?.[small ? "small" : "full"];
    const recommended = buildFactsOf(agent).rec;
    if (saved !== undefined) return buildModelLabel(agent, saved);
    if (!small || !hasBuildWorkers(agent)) return recommended || modelOf(agent);
    return agent === "codex" ? "GPT-6.2 Sol" : "Sonnet 5.6";
  };

  const buildPermissionLabel = (config, agent) => {
    const modes = (QL.AgentPerms || {})[agent] || [];
    const saved = config.agents?.[QL.AgentFacts.agentKey(agent)]?.permMode;
    const aliases = {"full-access":"bypass","run-everything":"bypass","auto-review":"auto","accept-edits":"edits"};
    const selected = saved ? aliases[saved] || saved : config.perm || "bypass";
    return (modes.find(mode=>mode[0] === selected) || [selected, selected === "bypass" ? "Bypass" : "Agent settings"])[1];
  };
  // Planning (New task) and Build (Start the build) each remember the agent their last start used, apart from
  // each other. Only the agent is kept, never its model or effort. An agent that is no longer installed is
  // skipped: New task then opens on the Planning default agent, Start the build on the agent that planned the task.
  const installedAgentId = (app, id) => installedAgentsOf(app).some((item) => item.value === id) ? id : undefined;
  const planAgentOf = (app) => installedAgentId(app, app.s.config.lastPlanAgent) || installedAgentId(app, app.s.config.planAgent);
  const rememberAgent = (app, step, agent) => { if (agent && agent !== "other") app.set((p) => ({ config: { ...p.config, [step === "build" ? "lastBuildAgent" : "lastPlanAgent"]: agent } })); };
  // The terminal handoff matches ImplementStart: one prompt, its folder and one copy action.
  function OutsideWays({ prompt, files, folder, action, onCopy }) {
    return <div className="outside-ways-wrap" data-screen-label="In my own agent">
      <TerminalPrompt folder={folder} prompt={prompt} files={files} action={action} onCopy={onCopy}/>
    </div>;
  }
  // The App runs only agents it found; a stale or outside agent falls back to the first one installed.
  const nativeChoice = (app, value) => { const agents = installedAgentsOf(app); return agents.some((item) => item.value === value.agent) || !agents.length ? value : { ...value, agent: agents[0].value, model: launchModelsOf(agents[0].value)[0] }; };
  // A ticket link in the request (section 13 C, approved): a GitHub or GitLab link is read with the person's own gh
  // or glab and its card shows before Start; the ticket's title and quoted text become the request and the task
  // keeps the link. QualityLayer keeps no logins (Max, 11 Nov): a Jira or Confluence link shows as the link and its
  // site, and the agent reads it with its own tools. Without a link, one quiet line says links work.
  const TICKET_LINK = /https:\/\/(github\.com\/[^\s/]+\/[^\s/]+\/(issues|pull)\/\d+|[^\s/]+\/[^\s]+\/-\/(issues|merge_requests)\/\d+|[^\s/]+\/browse\/[A-Z][A-Z0-9_]*-\d+|[^\s/]+\/wiki\/spaces\/[^\s]+\/pages\/\d+[^\s]*)/;
  const TICKETS = {
    "github.com/acme/api/issues/241": { icon: "circle-dot", ref: "#241", title: "Windows quality setup fails after the 13.0 update", labels: ["bug"], comments: 3, via: "GitHub issue · read with gh" },
  };
  function TicketCard({ text }) {
    const link = (String(text || "").match(TICKET_LINK) || [])[0];
    if (!link) return null;
    const key = Object.keys(TICKETS).find((k) => link.includes(k));
    const ticket = key ? TICKETS[key] : null;
    // Jira or Confluence: the link and its site; the agent reads it with its own tools (MCP servers, plugins).
    const host = link.replace(/^https:\/\//, "").split("/")[0];
    const ref = (link.match(/\/browse\/([A-Z][A-Z0-9_]*-\d+)/) || [])[1] || "page " + ((link.match(/\/pages\/(\d+)/) || [])[1] || "");
    if (!ticket && !/github\.com|\/-\//.test(link)) return <div className="launch-ticket" id="ticket-card" data-screen-label="Jira or Confluence link"><p className="launch-ticket-head"><Icon name="ticket" size={14}/><b>{ref}</b><span className="launch-ticket-title">{host}</span></p><p className="launch-ticket-meta">{/\/browse\//.test(link) ? "Jira issue" : "Confluence page"} · your agent reads it with its own tools</p></div>;
    // A GitHub or GitLab link gh or glab cannot read: the person's own words beside it still start the task.
    if (!ticket) return <div className="launch-ticket off" id="ticket-card" role="status" data-screen-label="Link not read"><p className="launch-ticket-head"><Icon name="link" size={14}/><span className="launch-ticket-title">gh could not read {link.replace(/^https:\/\//, "")}</span></p><p className="launch-ticket-meta">Describe the work beside the link to start anyway; the task keeps the link</p></div>;
    return <div className="launch-ticket" id="ticket-card" data-screen-label="Ticket preview"><p className="launch-ticket-head"><Icon name={ticket.icon} size={14}/><b>{ticket.ref}</b><span className="launch-ticket-title">{ticket.title}</span></p><p className="launch-ticket-meta">{ticket.labels.map((label)=><span key={label} className="launch-ticket-label">{label}</span>)}<span><Icon name="message-square" size={12}/>{ticket.comments}</span><span>{ticket.via}</span></p></div>;
  }
  /* A feature planned with QualityLayer may add up to two extra planners (Max, 11 November 2026; production
     run/ExtraPlanners.tsx). Each is another agent here with its model and effort, the same row as the planner's. Each
     reads the Plan on its own model and challenges it; together they take the place of the Plan's second opinion
     (review/cross.ts). They cost money and nobody needs them by default: a closed row in the card's normal colours
     ("Extra planners · None"); opened, a muted line says each is another paid planning run. The App has token prices
     but no measured size of a planning run, so the cost names the paid runs, not a dollar figure. Not offered for a bug
     fix, an existing plan or a Chat. ?planners=1|2 seeds them, ?extra=open opens the empty section. */
  const PLAN_REC = { claude: "Opus 5.6", codex: "GPT-6.3 Astra", pi: "GPT-6.3 Astra", opencode: "GPT-6.3 Astra" };
  const plannerModelOf = (agent) => PLAN_REC[agent] || (QL.AgentFacts.modelsOf(agent)[0] || {}).label;
  const planningValueOf = (app, agent) => {
    const saved = app.s.config.modelRoles?.[agent]?.planning;
    return saved === undefined ? (agent === "opencode" ? modelOf(agent) : PLAN_REC[agent] || modelOf(agent)) : buildModelLabel(agent, saved);
  };
  const nextPlanner = (app, main, taken) => { const RS = QL.ReviewSetup, here = installedAgentsOf(app).map((a) => a.value).filter((a) => a !== main && !taken.includes(a)); const order = RS.PICK_ORDER.filter((a) => here.includes(a)); const seen = [main].concat(taken).map((a) => RS.FAMILY[a]); return order.find((a) => !seen.includes(RS.FAMILY[a])) || order[0]; };
  function ExtraPlanners({ app, value, onChange }) {
    // An extra planner on the agent now chosen as the main planner drops out.
    const list = (value.planners || []).filter((p) => p.agent !== value.agent);
    const others = installedAgentsOf(app).filter((a) => a.value !== value.agent);
    const add = () => { const agent = nextPlanner(app, value.agent, list.map((p) => p.agent)); if (agent) onChange({ planners: list.concat([{ agent, model: plannerModelOf(agent), effort: "High" }]) }); };
    const put = (at, patch) => onChange({ planners: list.map((p, i) => (i === at ? { ...p, ...patch } : p)) });
    const n = list.length;
    const q = new URLSearchParams(window.QL_PREVIEW_QUERY || location.search);
    const [open, setOpen] = useState(q.get("extra") === "open" || n > 0);
    const runs = n === 1 ? "+1 paid planning run" : "+" + n + " paid planning runs";
    const canAdd = n < 2 && others.length > n;
    return <div className={"launch-planners" + (open ? " open" : "")} id="extra-planners" data-screen-label="Extra planners">
      <button type="button" className="launch-planners-toggle" aria-expanded={open} aria-controls="extra-planners-body" onClick={() => setOpen(!open)}><Icon name="chevron-right" size={13} className="launch-planners-chev"/><Icon name="users" size={13}/><span>Extra planners</span><span className="launch-planners-state">{n ? list.map((p) => nameOf(p.agent)).join(", ") + " · " + runs : "None"}</span></button>
      {open ? <div className="launch-planners-body" id="extra-planners-body">
      <p className="launch-cost"><Icon name="wallet" size={12}/>Costs extra: each planner is another paid planning run on its model.</p>
      <p className="launch-planners-line">Each reads the Plan on its own model and challenges it. They take the place of the Plan’s second opinion.</p>
      {list.map((p, at) => <AgentPick key={at} app={app} scope={"Extra planner " + (at + 1)} value={p} agents={others.filter((a) => a.value === p.agent || !list.some((q) => q.agent === a.value))} keep={(m) => !m.add && m.value !== "Agent’s settings"} rec={plannerModelOf(p.agent)} onAgent={(agent) => put(at, { agent, model: plannerModelOf(agent), effort: "High" })} onChange={(patch) => put(at, patch)} onRemove={() => onChange({ planners: list.filter((_, i) => i !== at) })} removeLabel={"Remove extra planner " + (at + 1)}/>)}
      {canAdd ? <button type="button" className="lnk launch-planners-add" onClick={add}><Icon name="plus" size={13}/>{n ? "Add a third planner" : "Add a planner"}</button> : null}
      </div> : null}
    </div>;
  }
  function TaskLaunchCard({app, chat=false, review=false}) {
    if (review) return <ReviewLaunchCard app={app}/>;
    const [startProblem,setStartProblem]=useState(new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("state") === "branch-conflict" ? "Another managed session holds this checkout; its branch cannot change." : null);
    // New chat is this same card with Chat fixed; it keeps its words after Esc and Change, apart from a task's draft.
    // A global new task requires a deliberate project choice; a remembered explicit target stays selected.
    const [draft,setValue]=useState(()=>launchDefaults(app,Object.assign({kind:chat?"chat":"feature",works:app.s.config.planWorks || "checkout",agent:planAgentOf(app)},chat ? {text:app.s.newChatText || "",project:app.s.newChatProject || "",checkout:app.v.projects.find(item=>item.id===app.s.newChatProject)?.path || ""} : (app.s.newTaskDraft?.text?.trim() || app.s.newTaskDraft?.files?.length || app.s.newTaskDraft?.agent ? app.s.newTaskDraft : null) || {text:"",project:"",checkout:""},chat ? {kind:"chat"} : null), chat ? modelOf : agent=>planningValueOf(app,agent)));
    const runtime=window.QL_RUNTIME_EXAMPLE ? app.s.runtimeExample || {supported:true} : {supported:true};
    const reason=typeof runtime.reason === "string" && runtime.reason.trim() ? runtime.reason.trim() : "App agent sessions are unavailable on this computer.";
    const appOff=runtime.supported === false ? reason : !installedAgentsOf(app).length ? "No Claude Code, Codex, Pi, Oh My Pi, OpenCode, Cursor, Grok, Antigravity or GitHub Copilot found on this computer." : null;
    const current="main";
    const value=React.useMemo(()=>{const next=nativeChoice(app,appOff ? {...draft,runWhere:"terminal"} : draft);return branchShown(next,current,kindOf(next.kind).prefix + (slugOf(next.text) || "new-task"));},[draft,appOff]);
    const [previewTarget,setPreviewTarget]=useState(null);
    useEffect(()=>{if(window.QL_RUNTIME_EXAMPLE)setPreviewTarget(document.querySelector(".pstrip-bar"));},[]);
    // Previews: ?planners=1|2 seeds extra planners (none by default); ?mix=1 shows long model names, family groups and an agent without effort.
    useEffect(()=>{if(chat)return;const q=new URLSearchParams(window.QL_PREVIEW_QUERY || location.search);const patch={};const n=Math.min(2,Number(q.get("planners") ?? 0));if(n){const seeded=[];for(let i=0;i<n;i++){const agent=nextPlanner(app,draft.agent || "claude",seeded.map(p=>p.agent));if(agent)seeded.push({agent,model:plannerModelOf(agent),effort:"High"});}patch.planners=seeded;}if(q.get("mix")==="1")Object.assign(patch,{agent:"opencode",model:"alibaba-token-plan/deepseek-v4.1-flash-1017",effort:"Extra high",planners:[{agent:"copilot",model:"Claude Sonnet 5.5",effort:"High"},{agent:"antigravity",model:"Gemini 3.8 Flash (High)"}]});if(Object.keys(patch).length)setValue(current=>({...current,...patch}));},[]);
    const update=(patch)=>{if(patch.works !== undefined || patch.branch !== undefined || patch.worktreeName !== undefined)setStartProblem(null);setValue(current=>({...current,...patch}));};
    useEffect(()=>{app.set(chat ? {newChatText:draft.text} : {newTaskDraft:draft});},[draft]);
    const close=()=>app.set({pop:null});
    // A link to Settings closes the card first; the request and picks stay as the unfinished draft.
    const leave=(route)=>{close();app.go(route);};
    const project=app.v.projects.find(item=>item.id===value.project);
    const kind=kindOf(value.kind), start=startOf(kind,value.start), existing=start.value === "existing", text=(value.text || "").trim(), inApp=value.runWhere === "app";
    const planFile=existing && !text ? (value.files || []).find(file=>/\.(md|markdown|txt)$/i.test(file.name)) : null;
    // An existing plan pasted for an outside agent is saved beside the attachments, word for word, so the prompt can name one file.
    const planPath=text ? ATTACH_FOLDER + "pasted-plan.md" : planFile ? ATTACH_FOLDER + planFile.name : null;
    // Extra planners only for a feature planned here; the prompt for your own agent names them for `task start --planners`.
    const planners=!chat && kind.value === "feature" && !existing;
    const plannerList=planners ? (value.planners || []).filter(p=>p.agent!==(inApp ? value.agent : "")) : [];
    const plannersLine=plannerList.length ? "\nStart this task with --planners " + plannerList.map(p=>(p.agent === "claude" ? "claude-code" : p.agent) + ":" + ((QL.AgentFacts.modelsOf(p.agent).find(m=>m.label===p.model) || {}).value || p.model) + (hasEffort(p.agent) ? ":" + String(p.effort || "High").toLowerCase().replace("extra high","xhigh") : "")).join(",") + "." : "";
    const prompt=existing ? "Using QualityLayer, " + (planPath ? "implement my existing plan in \"" + planPath + "\". Start the task with: qualitylayer next --from-plan '" + planPath + "'" + (kind.value === "bugfix" ? " --type bugfix" : "") : kind.prompt + ": [add a plan]") + filesLines((value.files || []).filter(file=>file !== planFile)) : "Using QualityLayer, " + kind.prompt + ": " + (text || kind.empty) + filesLines(value.files) + plannersLine;
    // The hint names everything still missing, in the order of the card.
    const needs=[existing ? (!text && !planFile ? "add a plan" : null) : !text ? (kind.value === "bugfix" ? "describe the bug" : kind.value === "chat" ? "say what you want to work on" : "describe the feature") : null, inApp && (!project || !value.checkout) ? "choose a project" : null].filter(Boolean);
    const missing=needs.length ? needs.join(" and ").replace(/^./, (c) => c.toUpperCase()) + " to start." : inApp && value.works !== "checkout" && !launchValid(value) ? (value.works === "worktree" ? "Use letters, digits and dashes for the worktree name." : "Use a valid branch name.") : null;
    // A draft belongs to the task it starts: once started or copied for an outside agent, the next fresh New task opens
    // at Feature, Plan with QualityLayer and In the App again. Choices made inside an unfinished draft stay with it.
    const begin=()=>{if(inApp)rememberAgent(app,"plan",value.agent);if(chat)app.set({newChatText:""});if(chat&&inApp&&QL.sesOpenChat){QL.sesOpenChat(app,value);return;}if(!chat)app.set({newTaskDraft:null});if(inApp&&existing){close();app.toast("Simulated · the task would keep this plan word for word as original-plan.md and open at the Plan.");}else if(inApp)app.startRun({agent:value.agent,model:value.model,effort:value.effort,phase:kind.value === "chat" ? "chat" : "planning",title:"New task",kind:kind.value,works:value.works,request:value.text,agentView:value.agentView});else app.copy("new",prompt);};
    return <>{previewTarget ? ReactDOM.createPortal(<label className="pstrip-k">Illustrative runtime <select aria-label="Illustrative runtime" value={runtime.supported ? "available" : runtime.reason ? "reason" : "generic"} onChange={event=>app.set({runtimeExample:event.target.value === "available" ? {supported:true,reason:runtime.reason} : event.target.value === "reason" ? {supported:false,reason:"Native terminal capability check failed."} : {supported:false}})}><option value="available">Available</option><option value="reason">Unavailable · server reason</option><option value="generic">Unavailable · no reason supplied</option></select></label>,previewTarget) : null}<LaunchCard app={app} title={chat?"New chat":"New task"} onClose={close} actions={<>{missing ? <span className="launch-note" role="status">{missing}</span> : null}{QL.AgentFacts.creditsLine(QL.AgentFacts.agentKey(value.agent), app.s.limitsState) ? <span className="launch-note launch-credit" role="status"><Icon name="wallet" size={12}/>{QL.AgentFacts.creditsLine(QL.AgentFacts.agentKey(value.agent), app.s.limitsState)}</span> : null}{inApp ? <Btn pri disabled={!!missing} onClick={begin}>{kind.value === "chat" ? "Start chat" : existing ? "Start from this plan" : "Start planning"}</Btn> : null}</>}>
      <div className="nt-ask"><label className={"launch-request" + (existing ? " launch-plan-source" : "")}>{existing ? start.ask : kind.ask}<textarea className="field" rows={existing ? 10 : 3} placeholder={existing ? start.placeholder : kind.placeholder} value={value.text || ""} onChange={(event)=>update({text:event.target.value})}/></label>
        <LaunchFiles value={value} onChange={update} lead={chat ? null : <><QL.Seg label="New task: kind" value={kind.value} options={KINDS.filter((item)=>item.value==="feature" || item.value==="bugfix").map((item)=>({value:item.value,label:item.label,icon:QL.ICON["kind." + item.value],disabled:value.factory === "hotfix" && item.value === "feature"}))} onChange={(next)=>update({kind:next})}/><QL.Seg label="New task: how it starts" value={start.value} options={STARTS.map((item)=>({value:item.value,label:item.label,icon:item.icon}))} onChange={(next)=>update({start:next})}/></>}/></div>
      {existing ? <p className="launch-kind-line">{start.line}<QL.InfoHint text={start.hint}/></p> : chat ? null : <TicketCard text={value.text}/>}
      {/* DESIGN: what, in which project, then how. In my own agent keeps the project (it names the folder to copy) and leaves the
          factory, agent and branch to that session (as the App). */}
      <div className="nt-rows">
        <LaunchRow icon="folder" label="Project"><LaunchProjectPicker app={app} value={value} onChange={update} known={!inApp}/></LaunchRow>
        <WhereRow value={value} onChange={update} scope="New task" appOff={appOff}/>
        {inApp ? <>{chat ? null : <FactoryRow app={app} value={value} onChange={update}/>}<AgentChoiceRow app={app} value={value} onChange={update} scope="New task" role={chat ? "Model" : "Planner"} label={chat ? "Agent" : "Planner"} icon={chat ? QL.ICON.agent : QL.ICON["step.plan"]}/><BranchRow value={value} onChange={update} current={current}/></> : null}
        {planners ? <ExtraPlanners app={app} value={inApp ? value : {...value,agent:""}} onChange={update}/> : null}
        {inApp ? <PermissionRow app={app} agent={value.agent}/> : null}
      </div>
      {inApp ? null : <TerminalPrompt prompt={prompt} files={value.files} empty={!text} folder={value.checkout || project?.path}/>}
      {chat && inApp && QL.SesResumeList ? <QL.SesResumeList app={app} project={project} /> : null}
      {startProblem ? <p className="agent-validation" role="alert">{startProblem}</p> : null}
    </LaunchCard></>;
  }

  // New review: the New task card under its own words (new-review.html). One field; no kind, start or branch row;
  // a pull request is checked out in a worktree of its own, an empty field reviews the current branch.
  function ReviewLaunchCard({app}) {
    const [draft,setValue]=useState(()=>launchDefaults(app,{kind:"review",works:"checkout",agent:planAgentOf(app),text:"",project:"",checkout:""},modelOf));
    const value=nativeChoice(app,draft);
    const update=(patch)=>setValue(current=>({...current,...patch}));
    const close=()=>app.set({pop:null});
    const leave=(route)=>{close();app.go(route);};
    const kind=kindOf("review"), text=(value.text || "").trim(), inApp=value.runWhere === "app";
    const project=app.v.projects.find(item=>item.id===value.project);
    const pr=/\/pull\/\d+|^#?\d+$/.test(text);
    const line=!text ? (inApp && !project ? "Choose a project to review its current branch." : "Reviews main against its base") : "Paste a pull request link or number, or leave this empty for the current branch.";
    const missing=text && !pr ? "Paste a pull request link to start." : inApp && (!project || !value.checkout) ? "Choose a project to start." : null;
    const prompt="Using QualityLayer, start review: " + (text || kind.empty);
    const begin=()=>{if(!inApp){app.copy("new",prompt);return;}rememberAgent(app,"plan",value.agent);close();app.toast("Simulated · the review starts beside its page, which shows its stages until it is saved.");};
    return <LaunchCard app={app} title="New review" onClose={close} actions={<>{missing ? <span className="launch-note" role="status">{missing}</span> : null}{inApp ? <Btn pri disabled={!!missing} onClick={begin}>Start review</Btn> : null}</>}>
      <div className="nt-ask"><label className="launch-request">{kind.ask}<textarea className="field" rows={3} placeholder={kind.placeholder} value={value.text || ""} onChange={(event)=>update({text:event.target.value})}/></label><LaunchFiles value={value} onChange={update}/></div>
      {pr ? null : <p className="launch-branch-line"><Icon name={QL.ICON["branch.current"]} size={13}/><span>{line}</span></p>}
      <div className="nt-rows">
        <LaunchRow icon="folder" label="Project"><LaunchProjectPicker app={app} value={value} onChange={update} known={!inApp}/></LaunchRow>
        <WhereRow value={value} onChange={update} scope="New review" hints={{app:"The reviewer runs beside the review's page.",terminal:"Your terminal, IDE or agent app runs the review."}}/>
        {inApp ? <><AgentChoiceRow app={app} value={value} onChange={update} scope="New review" role="Reviewer" label="Reviewer" icon="scan-eye"/>{pr ? <LaunchRow icon={QL.ICON["branch.worktree"]} label="Worktree"><p className="nt-value">Checked out on its own. Your checkout stays as it is.</p></LaunchRow> : null}<PermissionRow app={app} agent={value.agent}/></> : null}
      </div>
      {inApp ? null : <TerminalPrompt prompt={prompt} empty={false} folder={value.checkout || project?.path}/>}
    </LaunchCard>;
  }
  // Start the build: the same choice as New task. In the App the build's questions come to the
  // App; outside, one prompt continues the task in any agent and everything is asked there.
  // A fresh build opens with its task-size default and any draft choices.
  function BuildLaunchCard({app,embedded=false}) {
    const small = smallBuildPreview();
    const [draft,setValue]=useState(()=>{
      const initial = buildChoiceOf(app);
      return launchDefaults(app,{...initial,model:initial.model ?? buildModelOf(app.s.config,initial.agent,small)});
    });
    useEffect(()=>{app.set({buildChoice:draft});},[draft]);
    const appOff=!installedAgentsOf(app).length ? "No supported agent found on this computer." : null;
    const task=QL.data.task;
    const value=React.useMemo(()=>branchShown(nativeChoice(app,appOff ? {...draft,runWhere:"terminal"} : draft),task.branch,draft.works === "worktree" && draft.branch !== task.branch ? draft.branch : "task/" + task.slug.replace(/^\d{4}-\d{2}-\d{2}-/, "")),[draft,appOff]);
    const update=patch=>setValue(current=>({...current,...patch}));
    const close=()=>app.set({agentDialog:null});
    const inApp=value.runWhere === "app", native=hasBuildWorkers(value.agent);
    const prompt="Using QualityLayer, implement the approved task " + task.slug + "." + filesLines(value.files);
    const missing=inApp && value.works !== "checkout" && !launchValid(value) ? "Use a valid branch name and a separate branch for a new worktree." : null;
    const start=()=>{if(inApp)rememberAgent(app,"build",value.agent);if(embedded){if(inApp)app.startRun({agent:value.agent,model:value.model,effort:value.effort,phase:"building",title:task.title});else app.copy("build",prompt);}else app.approvePlan({...value,continuation:"new"});close();};
    const facts=buildFactsOf(value.agent);
    const recommended=small && native ? buildModelOf({},value.agent,true) : facts.rec;
    const recommendation=small && native ? "Recommended · " + recommended + " for a small change" : facts.why;
    const subagentOptions=QL.AgentFacts.modelsOf(value.agent).filter(m=>!m.add).concat([{value:"",label:"Agent’s settings"}]);
    const subagentValue=value.subagents ?? app.s.config.modelRoles?.[value.agent]?.subagents ?? buildWorkersDefault[value.agent] ?? "";
    const subagentName=(subagentOptions.find(m=>m.value===subagentValue)||{}).label || "Agent’s settings";
    const fields=<div className="launch-build-fields">
      <div className="launch-section"><span className="launch-k">Where the agent runs</span><WhereChoice scope="Build" value={value.runWhere} appOff={appOff} quiet onChange={runWhere=>update({runWhere})}/></div>
      {inApp ? <>
        {/* The shared agent row, as in New task (Max, 11 November 2026); its heading names the role. */}
        <AgentPickBlock heading="Builder" icon={QL.ICON["step.implement"]} id="builder"><AgentPick app={app} scope="Build" role="Build model" value={value} rec={recommended} onAgent={agent=>update({agent,model:buildModelOf(app.s.config,agent,small),effort:"High",subagents:undefined})} onChange={update}/></AgentPickBlock>
        <div className="launch-build-explain">
          {recommended ? <p className="launch-build-rec"><Icon name="sparkles" size={13}/><span>{recommendation}</span></p> : null}
          <p className="launch-build-who"><Icon name={QL.ICON["role.subagents"]} size={13}/><span>{native ? (small ? "Usually writes the change itself. Any subagents use " : "Independent slices may go to subagents on ") + subagentName + "." : "Writes the code itself; " + nameOf(value.agent) + " decides whether to start helpers."}</span></p>
          {facts.diff.length ? <div className="launch-build-diff"><Icon name="info" size={13}/><b>What’s different</b><ul>{facts.diff.map((d)=><li key={d}>{d}</li>)}</ul></div> : null}
        </div>
        <div className="launch-build-role-line">
          {native ? <details className="launch-build-subagents" open={window.QL_BUILD_FOLD === "open" || undefined}><summary><Icon name="chevron-right" size={13}/><span>Subagent model</span><small>{subagentName}</small></summary><label className="launch-build-subagent-pick"><span className="sr-only">Subagent model</span><Select width="100%" label="Build subagent model" value={subagentValue} options={subagentOptions} onChange={subagents=>update({subagents})}/></label></details> : null}
          <button type="button" className="lnk" aria-label="Open model defaults in Settings" onClick={()=>{app.set({buildChoice:value,agentDialog:null});app.go({view:"settings",tab:"models",modelAgent:value.agent});}}><Icon name="settings" size={12}/>Model defaults</button>
        </div>
        <p className="launch-build-permissions">Permissions · {buildPermissionLabel(app.s.config,value.agent)} · <button type="button" className="lnk" onClick={()=>{app.set({buildChoice:value,agentDialog:null});app.go({view:"settings",tab:"agents"});}}>Change</button></p>
      </> : <OutsideWays prompt={prompt} files={value.files} folder={value.checkout} action={embedded ? undefined : "Approve and copy"} onCopy={embedded ? undefined : ()=>{app.approvePlan({...value,continuation:"new"});}}/>}
      <section className="launch-build-files"><BuildArtifactFiles task={task}/><LaunchFiles value={value} onChange={update}/></section>
      {inApp ? <BranchChoice heading="Workspace" scope="Build" value={value} onChange={update} current={task.branch} overlap={app.s.checkoutBusy === "overlap"}/> : null}
    </div>;
    const actions=<>{embedded ? null : <Btn quiet onClick={close}>Cancel</Btn>}{missing ? <span className="launch-note" role="status">{missing}</span> : null}{QL.AgentFacts.creditsLine(QL.AgentFacts.agentKey(value.agent), app.s.limitsState) ? <span className="launch-note launch-credit" role="status"><Icon name="wallet" size={12}/>{QL.AgentFacts.creditsLine(QL.AgentFacts.agentKey(value.agent), app.s.limitsState)}</span> : null}{inApp ? <Btn pri disabled={!!missing} onClick={start}>{embedded ? "Start the build" : "Approve & start"}</Btn> : null}</>;
    // 12.9 (production StartBuild): ?build-here=waiting while the planner finishes its turn after Approve and build
    // here; ?build-here=offer when the planning session can still take the build (also after a reload).
    const hereState=new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("build-here");
    const hereLine=hereState==="waiting" ? <p className="ol-start-here" role="status">Approved · Claude Code builds here when its turn ends. Or choose another way below.</p> : hereState==="offer" ? <div className="ol-start-here"><Btn pri onClick={()=>app.toast("Prototype: the planning session continues as the build · simulated")}>Build in the planning session</Btn><span>Claude Code · Opus 5.6 keeps its history and settings. Or choose another way below.</span></div> : null;
    return embedded ? <section className="launch-card launch-build-inline" data-screen-label="Start the build"><div className="launch-build-turn"><QL.Mark state="you"/><b>Your turn</b><span>· the Plan is approved</span></div><h2>Start the build</h2>{hereLine}<div className="launch-card-body">{fields}</div><footer className="launch-actions">{actions}</footer></section> : <LaunchCard app={app} title="Start the build" onClose={close} actions={actions}>{fields}</LaunchCard>;
  }
  function BuildArtifactFiles({task}) {
    const [expanded,setExpanded]=useState(false);
    const [anchor,setAnchor]=useState(null);
    const trigger=useRef(null);
    const many=new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("context") === "many";
    const files=many ? Array.from({length:24},(_,index)=>["artifacts/checkout-and-subscription-experience/"+(index+1)+"-"+(index%3===0?"enterprise-annual-plan-with-declined-payment-and-team-seat-selector":"checkout-screen")+".html",["Enterprise subscription and payment recovery","Team seat selector","Account billing mode"][index%3]+" "+(index+1)]) : task.files?.artifacts || [];
    // A task started from an existing plan: the build reads the Plan and the original it maps.
    // A two-file Plan's build context is read with the Plan (12.9); an older Plan, or a context not written yet, lists none.
    const context=task.files?.support?.context === "written" ? [["agents/01-plan.md","Plan context"]] : [];
    const documents=task.adopted ? [["01-plan.md","Plan"],...context,[task.adopted.file,"Original plan"]] : [["01-plan.md","Plan"],...context];
    const close=()=>{setExpanded(false);trigger.current?.focus();};
    const toggle=(event)=>{const rect=event.currentTarget.getBoundingClientRect();setAnchor({top:Math.max(16,Math.min(rect.bottom+8,window.innerHeight-360)),left:Math.max(16,Math.min(rect.right-440,window.innerWidth-456))});setExpanded(!expanded);};
    return <section className="launch-build-artifacts launch-build-context" aria-label="Files for implementation"><div className="launch-build-artifacts-head"><b>Files for implementation</b><span>{files.length+documents.length} files</span><button ref={trigger} type="button" className="lnk" data-pop-anchor aria-expanded={expanded} onClick={toggle}>View files</button></div><div className="launch-context-summary" aria-label="Included files">{documents.map(([file,title])=><span key={file} title={file}><Icon name="file-text" size={13}/>{title}</span>)}{files.length ? <span><Icon name="file-code" size={13}/>{files.length} artifacts</span> : null}</div><Popover open={expanded} onClose={close} label="Files for implementation" className="launch-files-popover" style={{position:"fixed",...anchor,right:"auto",width:"min(440px, calc(100vw - 32px))",zIndex:200}}><header className="row"><b>Files for implementation</b><span className="sp"/><IconBtn icon="x" label="Close file list" onClick={close}/></header><ul aria-label="Implementation files" tabIndex={0}>{documents.concat(files).map(([file,title],index)=><li key={file}><Icon name={index<documents.length ? "file-text" : "file-code"} size={14}/><span><b title={title}>{title}</b><small title={file}>{file.split("/").at(-1)}</small></span></li>)}</ul></Popover></section>;
  }
  function buildChoiceOf(app) {
    const { s } = app;
    const lead = s.run?.agent || s.externalAgent || s.config.planAgent;
    // buildAgentOf: the build opens on the agent that planned the task, else Build defaults' agent, else the last build's (first one installed).
    const opens = installedAgentId(app, lead) || installedAgentId(app, s.config.buildAgent) || installedAgentId(app, s.config.lastBuildAgent) || lead;
    const task = QL.data.task, project = app.v.projects.find((item) => item.id === task.project);
    const checkout = s.taskWorkspace?.path || project?.path || "Project checkout";
    const proposed = worktreeOf(project?.path || checkout, task.slug.replace(/^\d{4}-\d{2}-\d{2}-/, ""));
    const choice = Object.assign({ agent: opens, runWhere: "app", works: "checkout", continuation: s.config.externalContinue || "same", branch: s.taskWorkspace?.branch || task.branch, base: task.base, checkout, worktree: proposed }, s.buildChoice || {});
    // A worktree needs its own branch; a busy checkout's recommended worktree proposes the task's one.
    if (choice.works === "worktree" && choice.branch === task.branch) choice.branch = "task/" + task.slug.replace(/^\d{4}-\d{2}-\d{2}-/, "");
    choice.path = choice.works === "worktree" ? choice.worktree : choice.checkout;
    if (choice.agent === "other") choice.runWhere = "terminal";
    const same = !s.run && s.agentMode === "external" && choice.agent === lead && choice.works === "checkout";
    if (!same) choice.continuation = "new";
    return choice;
  }

  // The Agent tab shows the built-in agent: its launch card or its live session. A plain terminal and running outside
  // QualityLayer are secondary actions (the card's links and the session menu), never peers of the agent.
  const taskFolderOf = (app) => app.s.taskWorkspace?.path || app.v.projects.find(p=>p.id===QL.data.task.project)?.path || "Project checkout";
  // Opening keeps a live shell: returning to it is the same action. A shell that ended opens anew.
  const openTaskShell = (app) => app.set({ workspaceMode: "shell", taskShell: "running", pop: null });
  const openOutside = (app, artifact = null) => app.set({ agentDialog: "outside", outsideFor: artifact, pop: null });
  function AgentTabLinks({ shellLive, onShell, onOutside }) {
    return <div className="agent-tab-links" role="group" aria-label="Other ways to work">
      {onShell ? <button type="button" className="agent-tab-link" onClick={onShell}><Icon name={QL.ICON["run.terminal"]} size={14}/><span>{shellLive ? "Return to the plain terminal" : "Open a plain terminal"}</span></button> : null}
      <button type="button" className="agent-tab-link" onClick={onOutside}><Icon name={QL.ICON["run.outside"]} size={14}/><span>Run it in my own agent</span></button>
    </div>;
  }
  // One slim bar names the plain terminal and its folder and leads back to the agent; the shell keeps running behind it.
  function PlainTerminal({ folder, state, lines, blink, onBack, onState }) {
    return <div className="agent-tab plain-terminal" role="tabpanel" aria-label="Plain terminal">
      <div className="shell-bar"><Icon name={QL.ICON["run.terminal"]} size={14}/><b>Plain terminal</b><code title={folder}><span>{folder}</span></code><Btn sm quiet className="shell-back" icon={QL.ICON["agent.back"]} onClick={onBack}>Back to the agent</Btn></div>
      <ShellPreview blink={blink} initial={lines} ended={state === "ended"} onExit={()=>onState("ended")} onReopen={()=>onState("running")}/>
    </div>;
  }
  function AgentPanel({app}) {
    if ((app.s.workspaceMode || "agent") === "shell") return <PlainTerminal folder={taskFolderOf(app)} state={app.s.taskShell || "running"} lines={app.s.taskShellLines} blink={app.s.cursorBlink !== false} onBack={()=>app.set({workspaceMode:"agent"})} onState={taskShell=>app.set({taskShell})}/>;
    if ((app.s.planningView || (app.s.buildOutside?.history && !app.s.run)) && QL.PlanningHistory) return <QL.PlanningHistory app={app}/>;
    return <AgentPanelBody app={app}/>;
  }
  // Running outside QualityLayer: the request and its folder to copy into any coding agent. Opened from the
  // launch card's link or the session menu; the artifact's request text is the same draft as on its card.
  function OutsideDialog({ app }) {
    const artifact = app.s.outsideFor || null;
    const state = artifact ? artifactAgentOf(app, artifact) : null;
    const building = QL.STEPS.indexOf(app.v.stage) >= QL.STEPS.indexOf("outline");
    const request = artifact ? artifactRequest(artifact) + (state.request ? "\n\nRequested change: " + state.request : "") : "Using QualityLayer, " + (building ? "implement the approved task " : "continue planning task ") + QL.data.task.slug + ".";
    const folder = artifact ? artifact.folder || artifact.file || "Artifact source folder" : taskFolderOf(app);
    const id = artifact ? "outside-artifact" : "outside-task";
    const close = () => app.set({ agentDialog: null, outsideFor: null });
    // The App's one terminal hand-off: the request in its box with Copy, the folder chip, one line; Close only below.
    return <LaunchCard app={app} title="Run it in my own agent" onClose={close} actions={<Btn onClick={close}>Close</Btn>}>
      {artifact ? <label className="launch-request">What would you like to change?<textarea className="field" rows={3} value={state.request || ""} onChange={(event)=>setArtifactAgent(app,artifact,{request:event.target.value})}/></label> : null}
      <TerminalPrompt key={id} prompt={request} folder={folder} region="Request for your agent"/>
    </LaunchCard>;
  }
  // Planned in the App, built outside it. The build session the person started in their own terminal, app or IDE took
  // the approved Plan: the Agent tab follows that build (where it runs, its live status, the latest build events) and offers
  // three ways on: Continue it here, a plain terminal, and the finished planning conversation as read-only history.
  // The App's planner was told the build is owned elsewhere, wrote one closing line and closed; no composer waits on it.
  const OUTSIDE_EVENTS = {
    discuss: [[1, "Question 2 of 4 asked", "in your own agent"], [6, "Plan started", "01-plan.md"], [7, "Task started", "qualitylayer task start"]],
    plan: [[2, "Plan ready for approval", "01-plan.md"], [9, "Plan drafted", "01-plan.md"], [24, "Helpers' reports in", "research/r1.md"]],
    outline: [[0, "Writing the task cards", "agents/02-implement.md"], [1, "Picked up the build", "qualitylayer build start"]],
    implement: [[4, "Slice 6 started", "the Plan and limits page"], [12, "Slice 5 committed", "seat accounts"], [38, "Implement started", "11 slices"], [41, "Task cards written", "agents/02-implement.md"], [44, "Picked up the build", "qualitylayer build start"]],
  };
  const outsideStatus = (o, stage, name) => ({
    working: { mark: "work", word: "Working", line: stage === "outline" ? "Writing 04-outline.md · 12 s ago" : stage === "implement" ? "Running bun test · 20 s ago" : "Reading services/ledger/write-once.ts · 8 s ago" },
    waiting: { mark: "you", word: name + " asks: " + (o.asks || "Run the migration now?"), line: "Waiting for you outside the App since " + QL.fmt.at(2) + ". Answer it there, or continue it here." },
    quiet: { mark: "quiet", word: "Quiet for 7 min", line: "Last: running the full test suite" },
    stopped: { mark: "stop", word: "Stopped at " + QL.fmt.at(2), line: "Slices 1 to 5 are committed. The work so far is kept." },
  })[o.state] || { mark: "work", word: "Working", line: "" };
  // Where a step ran, in one pattern everywhere (step pages, the Agent tab, its menu): "Planned in Claude Code · App",
  // "Built in Codex · terminal". s.where holds the task's two places; absent, both ran in the App.
  const PLANNING_STEPS = ["discuss", "research", "plan"];
  const whereOf = (app, step) => {
    const w = Object.assign({ plan: "app", build: "app", planAgent: "claude", buildAgent: "codex" }, app.s.where || {});
    const planning = PLANNING_STEPS.includes(step);
    const place = planning ? w.plan : w.build, agent = planning ? w.planAgent : w.buildAgent;
    return { verb: planning ? "Planned" : "Built", agent, place, label: (planning ? "Planned in " : "Built in ") + nameOf(agent) + " · " + (place === "app" ? "App" : "terminal"), icon: place === "app" ? QL.ICON["run.app"] : QL.ICON["run.terminal"] };
  };
  const outsideOf = (app) => Object.assign({ agent: "codex", state: "working", planner: "finished", where: "Your own agent" }, app.s.buildOutside || {});
  const openPlanningHistory = (app) => app.set({ buildOutside: Object.assign({}, outsideOf(app), { history: true }), pop: null });
  function BuildOutsidePanel({ app }) {
    const { s, v } = app;
    const o = outsideOf(app), name = nameOf(o.agent), stopped = o.state === "stopped";
    const building = o.phase !== "planning";
    const reviewing = window.QL_REVIEW_FILES_PROPOSAL && v.stage === "review";
    // A terminal planner and the Plan's approval (s.outsidePlanner): waiting on it, or no longer there.
    const planWait = s.taskWhere === "terminal" && v.stage === "plan" ? s.outsidePlanner || null : null;
    const readyPlan = (window.QL_EXISTING_PLAN === "outside-ready" || planWait === "waiting") && v.stage === "plan";
    // After the Plan's approval in the App, a terminal planner shows which way to build was chosen (o.approved):
    // "here" when the person picked Build in <agent> · terminal, "choice" after a plain approval.
    // The ways to build keep one order: the clean start first (compact, then "build here"), keeping this conversation second.
    const approvedWay = o.approved === "compact" ? { mark: "you", word: "Approved · build here, from the Plan", line: "Run your compact command in " + name + ", then say “build here”." } : o.approved === "here" ? { mark: "work", word: "Approved · keeping this conversation", line: "The same conversation builds it next." } : o.approved === "choice" ? { mark: "you", word: "Approved · " + name + " shows the ways to build, outside the App", line: "Build here, from the Plan · Keep this conversation · Another session or agent" } : null;
    const status = approvedWay ? approvedWay : planWait === "gone" ? { mark: "stop", word: "Stopped at " + QL.fmt.at(2), line: "The Plan is saved. Build in another session or agent from the approve button." } : readyPlan ? { mark: "you", word: "Ready for your Plan", line: "Approve or give feedback here or in your own agent. The agent stays outside the App." } : reviewing ?{ mark: "you", word: "Ready for your review", line: "The build and its checks are finished. Approve or give feedback in Verify; the agent stays outside the App." } : outsideStatus(o, v.stage, name);
    const events = approvedWay ? [[0, "Plan approved", o.approved === "compact" ? "build here, from the Plan" : o.approved === "here" ? "keeping this conversation" : "approved in the App"], [2, "Plan ready for approval", "01-plan.md"], [9, "Plan drafted", "01-plan.md"]] : reviewing ?[[1, "Ready for your review", "03-verify.md"], [3, "Artifact updates prepared", "App Model and Workflow Model"], [5, "Verification finished", "3 items remain unverified"]] : ((QL.data.task.adopted && v.stage === "plan" ? [] : OUTSIDE_EVENTS[v.stage]) ||(building ? OUTSIDE_EVENTS.implement : OUTSIDE_EVENTS.discuss)).concat([]);
    if (stopped) events.unshift([2, "Session ended", "its process exited"]);
    if (o.state === "waiting" && !o.asks && !reviewing) events.unshift([2, "Asked you in your own agent", "Run the migration now?"]);
    const planned = whereOf(app, "plan"), planner = nameOf(planned.agent);
    // A saved question belongs to the step page, where its choices are directly available.
    const pageAsks = o.state === "waiting" && s.taskWhere === "terminal";
    const go = () => { app.startRun({ agent: o.agent, model: modelOf(o.agent), effort: "High", phase: building ? "building" : "planning", title: QL.data.task.title }); app.set({ buildOutside: null, buildBack: { agent: o.agent, from: "your own agent" }, where: Object.assign({}, s.where, building ? { build: "app" } : { plan: "app" }) }); };
    return <div className="agent-tab"><div className="agent-empty agent-outside" role="tabpanel" aria-label="Agent" data-screen-label={(building ? "Building" : "Planning") + " outside the App"}>
      <header className="agent-outside-head"><QL.AgentMark agent={o.agent} size={18}/><h2>{reviewing || readyPlan || approvedWay ? name + " outside the App" : stopped ? name + " stopped outside the App" : (building ? "Building" : "Planning") + " in " + name + " outside the App"}</h2></header>
      <p>{approvedWay ? (o.approved === "compact" ? "The Plan is approved. Compact " + name + ", then say “build here”: it builds from the Plan’s files." : o.approved === "here" ? "The Plan is approved. " + name + " builds it in the same conversation." : "The Plan is approved. " + name + " asks you where to build, outside the App.") : planWait === "gone" ? "The Plan is ready for your decision. This session has ended in your own agent." : readyPlan ? "The Plan is ready for your decision. This session stays outside the App." : reviewing ? "The change is ready for your decision in Review. This session stays outside the App." : stopped ? "Continue the build here, or start " + name + " again in your own agent." : name + " asks and waits outside the App. Its progress shows here."}</p>
      {QL.data.task.adopted ? <section className="agent-existing-plan" aria-label="Existing plan context"><p><b>Original plan</b> <code>{QL.data.task.adopted.file}</code></p><p>Kept word for word.</p></section> : null}
      {o.planner === "finishing" ? <p className="agent-outside-note" role="status"><Mark state="work" sm/><span>{planner} is writing its closing line, then planning closes.</span></p> : null}
      <section className={"agent-outside-card " + o.state} aria-label="Build status">
        <div className="agent-outside-now"><Mark state={status.mark}/><span><b>{status.word}</b><small>{pageAsks ? status.line.replace("or continue it here", "or on the page") : status.line}</small></span></div>
        <dl className="agent-outside-facts"><dt>Step</dt><dd>{QL.STEP_LABEL[v.stage] || "Implement"}{v.stage === "implement" ? " · slice 6 of 11" : ""}</dd><dt>Runs in</dt><dd>{o.where} · {name}</dd>{building ? <><dt>Planned</dt><dd>{planned.label.replace(/^Planned in /, "In ")}</dd></> : null}<dt>Folder</dt><dd><code title={taskFolderOf(app)}>{taskFolderOf(app)}</code></dd></dl>
        {events.length ? <ol className="agent-outside-events" aria-label="Latest build events">{events.slice(0, 4).map(([ago, what, detail]) => <li key={what}><time>{QL.fmt.at(ago)}</time><span><b>{what}</b>{detail ? <small>{detail}</small> : null}</span></li>)}</ol> : null}
      </section>
      {/* One row: Continue it here as a button, its icon left of the label; Open a plain terminal as a quiet link beside it.
          The finished planner's conversation stays one quiet line below. */}
      {o.continuing && !stopped && !(reviewing || readyPlan || planWait || pageAsks) ? <div className="agent-outside-wait" role="status"><Mark state="work" sm/><span>Waiting for {name} to stop. Stop it where it runs (Ctrl+C in a terminal); then it continues here in the same conversation.</span><button type="button" className="lnk" onClick={() => app.set({ buildOutside: Object.assign({}, o, { continuing: false }) })}>Cancel</button></div> : null}
      <div className="agent-outside-actions" role="group" aria-label="Ways to work">
        {reviewing || readyPlan || planWait || pageAsks || (o.continuing && !stopped) ? null : <Btn pri={stopped} icon={QL.ICON["run.app"]} className="agent-outside-continue" onClick={() => stopped ? go() : app.set({ buildOutside: Object.assign({}, o, { continuing: true }), pop: null })}>{o.state === "waiting" ? "Answer here instead" : "Continue it here"}</Btn>}
        <button type="button" className="agent-tab-link agent-outside-shell" onClick={() => openTaskShell(app)}><Icon name={QL.ICON["run.terminal"]} size={14}/><span>{s.taskShell === "running" ? "Return to the plain terminal" : "Open a plain terminal"}</span></button>
      </div>
      {building ? <div className="agent-tab-links" role="group" aria-label="Planning history">
        <button type="button" className="agent-tab-link" onClick={() => openPlanningHistory(app)}><Icon name={QL.ICON.history} size={14}/><span>Planning conversation</span><small>{planner} · {planned.place === "app" ? "App" : "your own agent"} · {o.planner === "finishing" ? "closing" : "finished"}</small></button>
      </div> : null}
    </div></div>;
  }
  function LaunchDisclosure({ app, value, onChange, scope }) {
    return <details className="workspace-settings"><summary><span>{nameOf(value.agent)} · {value.model || launchModelsOf(value.agent)[0]} · {value.effort || "High"}</span><Icon name="chevron-down" size={14}/></summary><LaunchFields app={app} value={value} onChange={onChange} scope={scope} workspace={false} location={false}/></details>;
  }
  // A Chat's terminal: the same session as its conversation, with QualityLayer's line saying Chat and no step.
  function ChatTerminalExample() {
    if (QL.SessionTerminal) return <QL.SessionTerminal />;
    return <div className="claude-example" aria-label="Illustrative Claude Code session">
      <div className="claude-example-transcript">
        <header><pre>{"▐▛███▜▌\n▝▜█████▛▘\n  ▘▘ ▝▝"}</pre><div><b>Claude Code <span>v2.1.354</span></b><br/><span>Opus 5.6 · 1M context</span><br/><span>~/code/platform</span></div></header>
        <p className="cc-prompt">❯ Why does the usage export skip archived accounts?</p>
        <p><b>● Read</b> services/reports/usage-export.ts<br/><span className="cc-muted">  ⎿ Read 118 lines</span></p>
        <p><b>●</b> The export selects accounts with archived_at IS NULL. An account archived on the 20th<br/>  still used the product for 19 days, so the CSV undercounts the month.</p>
        <p className="cc-prompt">❯ Fix it, and keep a plan of what you change.</p>
        <p><b>● Bash</b>(qualitylayer chat plan save)<br/><span className="cc-muted">  ⎿ Saved chat-plan.md</span></p>
        <p><b>● Update Todos</b><br/>  <span className="cc-green">☒</span> Read the export query and its tests<br/>  <span className="cc-green">☒</span> Write a failing test for archived accounts<br/>  ☐ Include accounts archived during the period<br/>  ☐ Add the Archived on column<br/>  ☐ Run the report tests</p>
        <p><b>● Update</b>(services/reports/usage-export.ts)<br/><span className="cc-muted">  ⎿ Writing…</span></p>
      </div>
      <div className="cc-ql"><b>QL ○ Chat</b><span>No steps · ask for a plan, slices or checks</span><small>d: Details</small></div>
      <div className="cc-input">❯ <span>Message Claude Code</span></div>
      <div className="cc-status"><span className="cc-cyan">platform</span> · <span className="cc-yellow">Opus 5.6 ⚡high</span><br/><span className="cc-blue">◔ 18% · 180K ctx</span> · <span className="cc-green">$0.84</span> · <span className="cc-purple">main</span></div>
      <div className="cc-help">? for shortcuts</div>
    </div>;
  }
  function ClaudeCodeExample({ app }) {
    if (QL.CHAT_TASK) return <ChatTerminalExample />;
    const plan = app.v.stage === "plan";
    const reviewing = plan && ["plan-findings", "plan-review"].includes(app.s.moment);
    return <div className="claude-example" aria-label="Illustrative Claude Code session">
      <div className="claude-example-transcript">
        <header><pre>{"▐▛███▜▌\n▝▜█████▛▘\n  ▘▘ ▝▝"}</pre><div><b>Claude Code <span>v2.1.354</span></b><br/><span>Opus 5.6 · 1M context</span><br/><span>~/acme/billing</span></div></header>
        <p className="cc-prompt">❯ Explain how retries and replay stay safe.</p>
        <p><b>● Read</b>(services/metering/emitter.ts)<br/><span className="cc-muted">  ⎿ Read 126 lines</span></p>
        <p><b>● Read</b>(services/ledger/write-once.ts)<br/><span className="cc-muted">  ⎿ Read 84 lines</span></p>
        <p><b>● Read</b>(reviews/plan-second-opinion.md)<br/><span className="cc-muted">  ⎿ Late events and replay were reviewed</span></p>
        <p><b>●</b> The diagram now follows one request through retries, an outage and a replay.</p>
        <p>  <span className="cc-green">✓</span> Request IDs survive retries.<br/>  <span className="cc-green">✓</span> The gateway never waits for Kafka.<br/>  <span className="cc-green">✓</span> Live and replay use one ledger key.</p>
        <p><b>● Update</b>(01-plan.md)<br/><span className="cc-muted">  ⎿ Added the outage and recovery paths.<br/>    Late events after the two-hour grace<br/>    are counted in the next cycle.</span></p>
        <p><b>● Bash</b>(qualitylayer plan draft)<br/><span className="cc-muted">  ⎿ Plan validates</span></p>
        <p><b>●</b> {reviewing ? "The Plan review is in progress. Its findings are being addressed." : <>Both findings are in the Plan.<br/>  It is ready for your approval.</>}</p>
        <p>{reviewing ? "No action needed while the agent finishes the Plan." : <>Review the architecture on the left.<br/>Approve the Plan when you are happy<br/>with the failure and recovery paths.</>}</p>
        {/* Draft ask-agent-inline: the remark is typed into the session as the person's own prompt. The context block and
            the attachment paths go in one bracketed paste, which Claude Code folds into [Pasted text]; then the agent
            reads the attached files and answers, as in any turn. */}
        {(app.s.agentMessages || []).filter((m) => typeof m === "object").map((m, i) => m.reply
          ? <React.Fragment key={i}>
              {(m.files || []).map((f) => <p key={f.name}><b>● Read</b>({QL.askAttachPath(f)})<br/><span className="cc-muted">  ⎿ {f.image ? "Read image (" + Math.round(f.size / 1024) + " KB)" : /\.pdf$/i.test(f.name) ? "Read PDF (" + (f.size / 1048576).toFixed(1) + " MB)" : "Read " + Math.max(8, Math.round(f.size / 80)) + " lines"}</span></p>)}
              <p><b>●</b> {m.reply}</p>
            </React.Fragment>
          : <p key={i} className="cc-prompt ai-term-prompt">❯ {m.words} <span className="cc-muted">[Pasted text #1 +{m.lines} lines]</span>{m.queued ? <><br/><span className="cc-muted">  queued · sends after the current step</span></> : null}</p>)}
      </div>
      {/* App chrome above the agent's own screen: the last remark sent from a mark, where it came from and what it carried. */}
      {(() => { const last = [...(app.s.agentMessages || [])].reverse().find((m) => typeof m === "object" && m.words); if (!last) return null; const imgs = (last.files || []).filter((f) => f.image).length, other = (last.files || []).length - imgs;
        return <div className="ai-term-strip" role="status"><Icon name={last.queued ? "clock" : "check"} size={13} /><span>{last.queued ? "Queued" : "Typed in"}</span><b>{last.place}</b>{imgs ? <span className="ai-term-n"><Icon name="image" size={12} />{imgs}</span> : null}{other ? <span className="ai-term-n"><Icon name="paperclip" size={12} />{other}</span> : null}</div>; })()}
      <div className="cc-ql" data-working={reviewing || undefined}><b>QL ○ {"Plan"}</b><span>{plan ? reviewing ? app.s.moment === "plan-findings" ? "Updating Plan" : "Reviewing Plan" : "Waits for your approval" : "4 items need you"}</span><small>d: Details</small></div>
      <div className="cc-ql" style={{ background: "none" }}><b>! 2 other tasks need you</b><span>Refund webhooks · Plan waits for your approval +1</span><small>◐ 3 running · ⑂ 2 PRs</small></div>
      <div className="cc-input">❯ <span>Ask a question or give feedback</span></div>
      <div className="cc-status"><span className="cc-cyan">billing</span> · <span className="cc-yellow">Opus 5.6 ⚡high</span><br/><span className="cc-blue">◔ 18% · 180K ctx</span> · <span className="cc-green">$0.84</span> · <span className="cc-purple">feat/usage-billing</span></div>
      <div className="cc-help">? for shortcuts</div>
    </div>;
  }

  function ContinuationFolderContext({ app }) {
    const fullPath = taskFolderOf(app);
    if (!app.s.taskWorkspace?.path && !app.v.projects.find(project => project.id === QL.data.task.project)?.path) return null;
    const separator = String.fromCharCode(92);
    const windows = fullPath.includes(separator);
    const parts = fullPath.split(separator).join("/").replace(/\/+$/, "").split("/").filter(Boolean);
    const name = parts.at(-1) || fullPath;
    let shown = fullPath;
    if (shown.length > 46 && parts.length > 3) {
      if (windows) {
        const prefix = fullPath.startsWith(separator + separator) ? separator + separator + parts[0] : parts[0];
        shown = prefix + separator + "…" + separator + parts.slice(-2).join(separator);
      } else shown = (fullPath.startsWith("/") ? "/" + parts.slice(0, 2).join("/") : parts[0]) + "/…/" + parts.slice(-2).join("/");
    }
    return <div className="continuation-folder" role="group" aria-label={"Project folder: " + fullPath}>
      <span className="continuation-folder-name" aria-hidden="true"><Icon name="folder" size={14}/><b title={fullPath}>{name}</b></span>
      <code title={fullPath} aria-hidden="true">{shown}</code>
    </div>;
  }

  function AgentPanelBody({ app }) {
    // Native ANSI accents stay colored; the server's CLI color policy does not apply to this PTY.
    const { s, v } = app;
    const run = s.run;
    const [launch,setLaunch]=useState(()=>launchDefaults(app,{agent:run?.agent || (s.externalAgent !== "other" ? s.externalAgent : null) || preferredAgentOf(app)}));
    const agent = run?.agent || s.externalAgent || s.config.planAgent;
    const text = s.agentDraft || "";
    const building = run?.phase ? run.phase !== "planning" : QL.STEPS.indexOf(v.stage) >= QL.STEPS.indexOf("outline");
    const taskCommand = "Using QualityLayer, " + (building ? "implement the approved task " : "continue planning task ") + QL.data.task.slug + ".";
    const updateRun = (patch) => {
      if (run?.pendingTask && patch.state === "running") app.setMoment("discuss-q", false);
      app.set({ run: Object.assign({}, run, patch, patch.state === "running" ? { pendingTask: false } : {}) });
    };
    if (window.QL_TERMINAL_LOADING) return <div className="agent-loading" role="status"><span className="agent-loading-mark" aria-hidden="true"/><div><b>Connecting to {nameOf(agent)}</b><p>Restoring this session’s output…</p></div></div>;
    if (s.buildOutside && !run) return <BuildOutsidePanel app={app}/>;
    if (run && v.stage === "review" && s.moment === "review" && !s.approved) return <div className="agent-empty" role="tabpanel" aria-label="Agent"><Mark state="you"/><h2>Ready for your review</h2><p>The build and its checks are finished. The agent is waiting for your decision on the change.</p><Btn onClick={()=>app.go({view:"task",step:"review"})}>Open Verify</Btn><button className="lnk" onClick={()=>app.set({agentDialog:"history"})}>Read the planning history</button></div>;
    if (!run && s.agentMode !== "external" && (v.stage === "outline" || QL.baseMoment(s.moment) === "impl-start") && !s.buildWaiting) return <div className="agent-empty agent-build-ready" role="tabpanel" aria-label="Agent" data-screen-label="Ready to build"><section className="agent-ready-card" aria-label="Ready to build"><div className="agent-ready-head"><Mark state="you"/><b>Ready to build</b></div><p className="agent-ready-size"><Icon name="hammer" size={13}/>{(() => { const sl = QL.data.task.slices || []; const tk = sl.reduce((n, x) => n + (x.tasks || []).length, 0); const pl = (n, w) => n + " " + w + (n === 1 ? "" : "s"); return sl.length ? "Plan approved · " + pl(sl.length, "slice") + (tk ? " · " + pl(tk, "task") : "") : "Plan approved"; })()}</p><div className="agent-ready-actions"><Btn pri icon="play" onClick={()=>app.go({view:"task",step:"outline"})}>Start the build</Btn><Btn icon="copy" onClick={()=>{try{navigator.clipboard.writeText("Using QualityLayer, implement the approved task " + (QL.data.task.slug || "") + ".");}catch{} app.toast("Copied the build prompt");}}>Copy prompt</Btn></div></section></div>;
    // The launch card: one title, the compact agent settings, the folder and Start here; the plain terminal and
    // running outside QualityLayer follow as quiet links. An agent that is on the task outside the App is named
    // first (`attached`), and starting another one is folded while it works.
    if (!run && s.agentMode !== "external") {
      const attached = s.attached || null;
      const elsewhere = attached && !attached.stopped;
      const start = <>
        <AgentRow app={app} value={launch} inline onChange={(patch)=>setLaunch(current=>({...current,...patch}))} scope="Task agent" roleLabel={building ? "Lead" : "Planner"}/>
        <ContinuationFolderContext app={app}/>
        {/* The header owns the one filled button while it carries Approve Plan: Start here, a fresh session, is then the neutral secondary. */}
        <Btn pri={v.gateStep !== "approve" && !elsewhere} disabled={launch.agent === "other"} onClick={() => app.startRun({ agent:launch.agent, model:launch.model, effort:launch.effort, phase: building ? "building" : "planning", title: QL.data.task.title, agentView:launch.agentView })}>{attached?.stopped && attached.agent === launch.agent ? "Continue here" : "Start here"}</Btn>
      </>;
      return <div className="agent-tab"><div className="agent-empty agent-launch" role="tabpanel" aria-label="Agent">
        <h2>{attached ? attached.title : building ? "Continue this task" : "Continue planning"}</h2>
        {attached ? <p role="status">{attached.line}</p> : null}
        {s.recoveryError && !window.QL_RECOVERY_PREVIEW ? <p role="alert">{s.recoveryError}</p> : null}
        {elsewhere ? <details className="agent-start-fold"><summary><Icon name="chevron-right" size={13}/><span>Start another agent here</span></summary>{start}</details> : start}
        <AgentTabLinks shellLive={s.taskShell === "running"} onShell={()=>openTaskShell(app)} onOutside={()=>openOutside(app)}/>
      </div></div>;
    }
    if (!run || s.agentMode === "external") return <div className="agent-empty" role="tabpanel" aria-label="Agent">
      <h2>{agent === "other" ? "Connect your coding agent" : "Working in your own agent"}</h2>
      <p>{s.externalTransfer ? "Resume this task’s existing " + (building ? "build" : "planning") + " conversation in your own agent. The documents and current step are kept; this does not start planning again." : s.externalBuild ? s.externalContinue === "same" ? "The Plan is approved. Your planning session continues with the build. Continue using the recorded task and approved Plan." : "The Plan is approved. Paste this request into your agent in the selected workspace." : "Ask your agent to use QualityLayer. Use Claude Code, Codex, Pi, OpenCode or any coding agent that can run shell commands."}</p>
      {s.recoveryError ? <p role="alert">{s.recoveryError}</p> : null}
      <p className="dim">{s.externalTransfer ? "The App supplies the exact native resume command after the current lead stops safely." : s.externalContinue === "same" && s.externalBuild ? "Continuation was selected before approval. External presence is shown only when the agent reports." : "Open your agent in this project and connect it to this task:"}</p>{s.externalTransfer ? <div className="agent-transfer"><b>Resume the existing conversation</b><p>{s.externalResumeLine || "This model has no native session. In the App, its exact resume command and Copy action appear here."}</p></div> : !(s.externalBuild && s.externalContinue === "same") ? <QL.Cmd text={taskCommand} onCopy={() => app.copy("agent-setup", taskCommand)} /> : null}{s.agentMode === "external" ? <><Btn onClick={() => app.set({ agentDialog: "takeover" })}>Continue in QualityLayer…</Btn><p className="dim">The existing session must be stopped or safely transferred first.</p></> : null}
    </div>;
    const stopped = run.state === "stopped", failed = run.state === "failed", planning = !building;
    if (window.QL_CAPTURE_PREVIEW && agent === "claude" && planning && run.state === "running") return <ClaudeCodeExample app={app}/>;
    if (failed) return <div className="agent-empty" role="tabpanel" aria-label="Agent"><Mark state="stop" /><h2>Couldn’t start {nameOf(agent)}</h2><p>The approved documents, workspace and branch are kept. Check the agent’s setup, then retry.</p><Btn pri onClick={() => updateRun({ state: "starting" })}>Try again</Btn><AgentTabLinks shellLive={s.taskShell === "running"} onShell={() => openTaskShell(app)} onOutside={() => openOutside(app)}/></div>;
    return <div className="agent-session" role="tabpanel" aria-label="Agent" style={{ fontSize: (s.terminalFont || 13) + "px", lineHeight: s.agentSpacing === "comfortable" ? 1.55 : 1.3 }}>
      <div className="agent-output">
        {run.recovering && run.state === "starting" ? <p className="agent-accent" role="status">Restoring the saved conversation… The current step and your approvals are kept.</p> : null}
        <p className="agent-muted">{nameOf(agent)} · {planning ? "Planning" : QL.STEP_LABEL[v.stage] || "Building"}</p>
        <p className="agent-prompt">› {run.request || (planning ? "Plan " : "Implement ") + QL.data.task.title + "."}</p>
        {window.QL_CAPTURE_PREVIEW ? <><p>● Read the gateway, ledger and invoice flow</p><p>● Map the choices before the Plan</p><p className="agent-muted">The request ID must survive each retry. I’m asking about rollout and ownership before changing the billing path.</p><p className="agent-accent">Waiting for your answer in Discuss.</p></> : null}
        {QL.data.task.adopted ? <>
          <p>{planning ? "I read your plan (" + QL.data.task.adopted.lines + " lines) and the gateway code it names. It stays word for word in " + QL.data.task.adopted.file + "; the Plan maps it onto what QualityLayer checks." : "I’m working from the approved Plan and " + QL.data.task.adopted.file + " in the selected checkout. The build and its checks continue until the change is ready for your review."}</p>
          <p className="agent-accent">{planning ? app.v.gateStep === "decisions" ? "One call is left in the Plan: the limit for keys without a tier." : "The Plan is ready for your approval." : "Writing the task cards from the approved Plan…"}</p>
          <p>{planning ? "Commands in your plan are kept as written and not run now. Its tests are used test first in Implement and run again in Verify; its rollout stays yours." : "Your plan’s four phases become four slices, in its order."}</p>
        </> : <>
        <p>{planning ? "I’m reading the project and recording the choices with you. You approve the Plan before code changes." : "I’m working from the approved Plan in the selected checkout. The build and its checks continue until the change is ready for your review."}</p>
        <p className="agent-accent">{planning ? v.stage === "plan" ? "The Plan is ready for your approval." : "Reading the billing paths and the existing tests…" : v.stage === "outline" ? "Writing the task cards from the approved Plan…" : "Slice 6 of 11 · the Plan and limits page"}</p>
        <p>{planning ? v.stage === "plan" ? "The late-event and refund decisions are recorded. Implement starts after you approve the Plan and start the build." : "The request and research stay in the task. Questions that need you appear in the shared header." : "The gateway and ledger checks pass. I’m checking the pricing preview and the existing seat-account path before continuing."}</p>
        </>}
        {run.state === "waiting" ? <p className="agent-muted">Waiting for the independent check. No decision is needed from you.</p> : null}
        {run.state === "starting" && !run.recovering && QL.StartupPromptCard ? <div className="agent-native-choice"><QL.StartupPromptCard app={app} agent={nameOf(agent)} kind={run.startup || "trust"} here={s.agentView === "terminal"} onOpen={() => app.set({ agentView: "terminal" })} /><Btn sm quiet onClick={() => updateRun({ state: "running", startup: undefined })}>Answered in the terminal · simulated</Btn></div> : null}
        {/* Draft ask-agent-inline: a remark from the Plan, an artifact spot or code lines is typed into the session with its context. */}
        {(s.agentMessages || []).map((message, index) => typeof message === "string" ? <p className="agent-prompt" key={index}>› {message}</p>
          : message.reply ? <p key={index}>● {message.reply}</p>
          : <p className="agent-prompt ai-term-prompt" key={index}>› {message.words} <span className="agent-muted">[Pasted text #1 +{message.lines} lines]</span></p>)}
        {stopped ? <p className="agent-muted">Paused by you. The conversation and current work are kept.</p> : null}
      </div>
      <div className="agent-native-status">QL · {planning ? "Plan" : run.state === "waiting" ? "Waiting on 1 helper" : QL.STEP_LABEL[v.stage]} · {run.model || modelOf(agent)} · {run.effort || "High"}</div>
      {stopped ? <div className="agent-resume"><Btn sm onClick={() => updateRun({ state: "running" })}>Continue previous session</Btn></div> : <form className="agent-input" onSubmit={(event) => { event.preventDefault(); if (text.trim()) app.set({ agentMessages: (s.agentMessages || []).concat(text.trim()), agentDraft: "" }); }}><span>›</span><input aria-label="Message the agent" value={text} placeholder="Message the agent…" onChange={(event) => app.set({ agentDraft: event.target.value })} /></form>}
    </div>;
  }

  // The session summary names the permission mode as the footer chip does (the agent's own mode, Auto review, Bypass…).
  const permLabelOf = (run, s) => {
    const modes = (QL.AgentPerms || {})[run.agent] || [];
    const level = run.perm || s.config.perm;
    const pick = level === "bypass" ? modes.find(([id]) => id === "bypass") : level === "fewer" ? modes.find(([id]) => id === "auto" || id === "edits") : modes[0];
    return pick ? pick[1] : "Agent settings";
  };

  function AgentMenu({ app }) {
    const { s } = app;
    const run = s.run;
    const workspace = s.taskWorkspace || QL.data.task;
    const item = (icon, label, action, hint) => <button type="button" role="menuitem" onClick={action}><Icon name={icon} size={14} /><span>{label}</span>{hint ? <small>{hint}</small> : null}</button>;
    const live = run && !["stopped", "failed"].includes(run.state);
    if ((s.workspaceMode || "agent") === "shell") return <ShellMenu app={app} id="agent-controls" folder={taskFolderOf(app)} state={s.taskShell || "running"} onBack={() => app.set({ workspaceMode: "agent", pop: null })} onClose={() => app.set({ workspaceMode: "agent", taskShell: null, pop: null })}/>;
    // A build outside the App: the menu names that session and offers the tab's three ways on. It cannot interrupt or
    // stop a session the App does not run. On the planning history it leads back to the build.
    if (s.buildOutside && !run) {
      const o = outsideOf(app), planner = nameOf(s.config.planAgent || "claude");
      const facts = o.history ? <div className="agent-menu-facts"><b>{planner} · Planning finished</b><span>Read-only history</span></div> : <div className="agent-menu-facts"><b>{nameOf(o.agent)} · {o.state === "stopped" ? "Stopped outside the App" : ((window.QL_REVIEW_FILES_PROPOSAL && app.v.stage === "review") || (window.QL_EXISTING_PLAN === "outside-ready" && app.v.stage === "plan") ? "Ready for your decision" : o.phase === "planning" ? "Planning" : "Building") + " outside the App"}</b><span title={taskFolderOf(app)}>{o.where} · {taskFolderOf(app)}</span></div>;
      return <span className="agent-menu-anchor"><IconBtn icon="ellipsis" label="Agent controls" sm on={s.pop === "agent-controls"} onClick={() => app.togglePop("agent-controls")} /><Popover open={s.pop === "agent-controls"} onClose={() => app.set({ pop: null })} className="agent-menu" align="right">{facts}<hr />{o.history ? item(QL.ICON["agent.back"], "Back to the build", () => app.set({ buildOutside: Object.assign({}, o, { history: false }), pop: null })) : <>{(window.QL_REVIEW_FILES_PROPOSAL && app.v.stage === "review") || (window.QL_EXISTING_PLAN === "outside-ready" && app.v.stage === "plan") ? null : item(QL.ICON["run.app"], "Continue it here", () => app.set({ buildOutside: Object.assign({}, o, { continuing: true }), pop: null }))}{item(QL.ICON["run.terminal"], s.taskShell === "running" ? "Return to the plain terminal" : "Open a plain terminal", () => openTaskShell(app), s.taskShell === "running" ? "Running" : null)}{o.phase === "planning" ? null : item(QL.ICON.history, "Planning conversation", () => openPlanningHistory(app))}</>}<hr />{item(QL.ICON.appearance, "Appearance…", () => app.set({ agentDialog: "appearance", pop: null }))}</Popover></span>;
    }
    // The plain terminal and running outside QualityLayer are the menu's other ways to work; outside only while no App session is live.
    const elsewhere = s.agentMode === "external" ? null : <><hr />{item(QL.ICON["run.terminal"], s.taskShell === "running" ? "Return to the plain terminal" : "Open a plain terminal", () => openTaskShell(app), s.taskShell === "running" ? "Running" : null)}{live ? null : item(QL.ICON["run.outside"], "Run it in my own agent…", () => openOutside(app))}</>;
    return <span className="agent-menu-anchor"><IconBtn icon="ellipsis" label="Agent controls" sm on={s.pop === "agent-controls"} onClick={() => app.togglePop("agent-controls")} /><Popover open={s.pop === "agent-controls"} onClose={() => app.set({ pop: null })} className="agent-menu" align="right">{QL.CHAT_TASK ? null : <div className="agent-menu-facts"><b>{nameOf(run?.agent || s.externalAgent || s.config.planAgent)}{run ? " · " + ({running:"Running",starting:"Starting",waiting:"Waiting",stopped:"Stopped",failed:"Couldn’t start"}[run.state] || run.state) : ""}</b><span>{run ? "Last launch · " + (run.model || modelOf(run.agent)) + " · " + (run.effort || "High") + " effort" : "No App session connected"}</span>{run ? <span>{permLabelOf(run, s)}</span> : null}</div>}{run ? item("pause", run.state === "stopped" ? "Continue previous session" : "Interrupt", () => app.set({ run: Object.assign({}, run, { state: run.state === "stopped" ? "running" : "stopped" }), pop: null })) : null}{live ? item("square", "Stop session", () => app.set({ run: Object.assign({}, run, { state: "stopped" }), pop: null })) : null}{run && run.agent !== "other" ? item("sliders-horizontal", "Model & effort…", () => app.set({ agentDialog: "session", pop: null })) : null}{run ? item("arrow-up-right", "Move to my own agent…", () => app.set({ agentDialog: "transfer", pop: null })) : null}{run ? item("copy", "Copy resume command", () => app.set({ agentDialog: "resume", pop: null })) : null}{elsewhere}<hr />{["implement", "verify", "review", "shipped"].includes(app.v.stage) ? item("history", "Planning conversation · " + nameOf(s.config.planAgent || "claude"), () => app.set({ agentDialog: "history", pop: null })) : null}{item(QL.ICON.appearance, "Appearance…", () => app.set({ agentDialog: "appearance", pop: null }))}{item("info", "Session information", () => app.set({ agentDialog: "info", pop: null }))}</Popover></span>;
  }

  // A plain terminal's menu: back to the agent, closing the shell, and its appearance. The agent's own session keeps its menu.
  function ShellMenu({ app, id, folder, state, onBack, onClose }) {
    const item = (icon, label, action) => <button type="button" role="menuitem" onClick={action}><Icon name={icon} size={14} /><span>{label}</span></button>;
    return <span className="agent-menu-anchor"><IconBtn icon="ellipsis" label="Agent controls" sm on={app.s.pop === id} onClick={() => app.togglePop(id)} /><Popover open={app.s.pop === id} onClose={() => app.set({ pop: null })} className="agent-menu" align="right"><div className="agent-menu-facts"><b>Plain terminal · {state === "ended" ? "Ended" : "Running"}</b><span title={folder}>{folder}</span></div><hr />{item(QL.ICON["agent.back"], "Back to the agent", onBack)}{state === "ended" ? null : item(QL.ICON["terminal.close"], "Close terminal", onClose)}<hr />{item(QL.ICON.appearance, "Appearance…", () => app.set({ agentDialog: "appearance", pop: null }))}</Popover></span>;
  }

  function BuildHandover({ app }) {
    const { s, v } = app;
    if (s.route.step !== "plan" || v.gateStep !== "approve") return null;
    const choice = buildChoiceOf(app);
    return <div className="agent-handover"><span>After approval: <b>{choice.runWhere === "app" ? "a fresh build session in QualityLayer" : "a prompt for your own agent"}</b>{choice.runWhere === "app" ? " · " + nameOf(choice.agent) : ""} · {choice.branch} → {choice.base}<small>{choice.works === "worktree" ? "Planned worktree: " : "Checkout: "}{choice.path}{checkoutBusy(app) && choice.works === "worktree" && !s.buildChoice ? " · recommended: " + checkoutBusy(app).charAt(0).toLowerCase() + checkoutBusy(app).slice(1, -1) : ""}</small></span><button className="lnk" type="button" onClick={() => app.set({ agentDialog: "build" })}>Change</button></div>;
  }

  function AgentDialog({ app }) {
    const kind=app.s.agentDialog, run=app.s.run;
    const [choice,setChoice]=useState({});
    useEffect(()=>{if(kind)setChoice(launchDefaults(app,{agent:run?.agent || app.s.externalAgent || preferredAgentOf(app),model:run?.model || modelOf(run?.agent || app.s.externalAgent),effort:run?.effort || "High"}));},[kind]);
    if(!kind)return null;
    if(kind === "build")return <BuildLaunchCard app={app}/>;
    if(kind === "outside")return <OutsideDialog app={app}/>;
    const close=()=>app.set({agentDialog:null});
    const update=(patch)=>setChoice(current=>({...current,...patch}));
    const title={appearance:"Agent appearance",session:"This agent session",history:"Planning conversation",transfer:"Continue in your own agent",resume:"Resume command",info:"Session information",takeover:"Continue in QualityLayer"}[kind];
    const changing=["session","transfer","takeover"].includes(kind);
    const confirm=()=>{
      if(kind === "session")app.set({run:{...run,pendingSettings:{model:choice.model,effort:choice.effort}}});
      if(kind === "transfer")app.set({run:null,agentMode:"external",externalAgent:run.agent,externalTransfer:true,externalBuild:QL.STEPS.indexOf(app.v.stage)>=3,externalResumeLine:run.resumeLine || null});
      if(kind === "takeover")app.startRun({agent:choice.agent,model:choice.model,effort:choice.effort,phase:QL.STEPS.indexOf(app.v.stage)>=3?"building":"planning"});
      close();
    };
    return <LaunchCard app={app} title={title} onClose={close} actions={kind === "session" ? <Btn pri onClick={confirm}>Apply changes</Btn> : <><Btn onClick={close}>{changing?"Cancel":"Done"}</Btn>{changing?<Btn pri onClick={confirm}>{{transfer:"Move to my own agent",takeover:"Check & continue here"}[kind]}</Btn>:null}</>}>
      {kind === "appearance"?<><h4 className="q-set-group">Conversation</h4><div className="st-r"><label>Messages while working</label><Select label="Messages while working" value={app.s.messageDelivery || "steer"} options={[{value:"steer",label:"Steer at next step"},{value:"queue",label:"Queue until the turn ends"}]} onChange={value=>app.set({messageDelivery:value})}/><p className="dim">Uses native steering where supported; other agents wait until their turn ends. Never interrupts.</p></div><div className="st-r"><label>Font size</label><Select label="Agent font size" value={String(app.s.terminalFont || 13)} options={[12,13,14,15,16].map(value=>({value:String(value),label:value+" px"}))} onChange={value=>app.set({terminalFont:Number(value)})}/></div><div className="st-r"><label>Line spacing</label><Select label="Agent line spacing" value={app.s.agentSpacing || "compact"} options={[{value:"compact",label:"Compact"},{value:"comfortable",label:"Comfortable"}]} onChange={value=>app.set({agentSpacing:value})}/></div><p className="dim">Changes the App’s session view.</p></>:null}
      {kind === "appearance" ? <label className="st-r"><span>Blinking cursor</span><input type="checkbox" checked={app.s.cursorBlink !== false} onChange={e=>app.set({cursorBlink:e.target.checked})}/></label> : null}
      {kind === "session"?<><p>Apply saves one change for after this turn. The native conversation and current work are kept.</p><div className="launch-agent-row"><label>Model<Select label="Session model" width="100%" value={choice.model} options={launchOptionsOf(run?.agent)} onChange={model=>update({model})}/></label><label>Effort<Select label="Session effort" width="100%" value={choice.effort} options={["Medium","High","Extra high","Agent’s settings"].map(value=>({value,label:value}))} onChange={effort=>update({effort})}/></label></div></>:null}
      {kind === "takeover"?<><p>The external lead must stop safely before a new App session starts.</p><LaunchFields app={app} value={choice} onChange={update} scope="Continue in App" workspace={false}/><p className="dim">This model simulates the ownership check; it changes no real process.</p></>:null}
      {kind === "transfer"?<><p>Stop the current App lead safely, then resume its native conversation in your own agent.</p><p className="dim">This model simulates the ownership check; it changes no real process.</p></>:null}
      {kind === "resume"?<p>This model has no native conversation. The App copies the exact current session’s resume command here.</p>:null}
      {kind === "history"?<><p><b>Read-only planning history</b></p><p>Reading this conversation starts no other agent.</p>{(app.s.planningHistory?.messages || []).map((message,index)=><p key={index}>{message}</p>)}{app.s.planningHistory?.draft?<p><b>Unsent planning note:</b> {app.s.planningHistory.draft}</p>:null}</>:null}
      {kind === "info"?<><p>{nameOf(run?.agent || app.s.externalAgent)} · {run?.state || "External / not connected"}</p><dl className="agent-session-facts"><dt>Last launch model & effort</dt><dd>{run ? (run.model || modelOf(run.agent)) + " · " + (run.effort || "High") : "Not connected"}</dd><dt>Workspace</dt><dd>{app.s.taskWorkspace?.path || app.v.projectTile(QL.data.task.project).folder}</dd><dt>Branch</dt><dd>{app.s.taskWorkspace?.branch || QL.data.task.branch}</dd><dt>Native session</dt><dd>{run?.nativeSession || "Not connected in this prototype"}</dd></dl><p className="dim">Helpers belong to this agent’s conversation.</p></>:null}
    </LaunchCard>;
  }
  function artifactAgentOf(app, artifact) {
    return Object.assign(launchDefaults(app), { where:"app", status: "idle", draft: "", request:"", messages: [], settings: false }, app.s.artifactAgents?.[artifact.id] || {});
  }

  function setArtifactAgent(app, artifact, patch) {
    app.set((s) => ({ artifactAgents: Object.assign({}, s.artifactAgents, { [artifact.id]: Object.assign({}, artifactAgentOf({ ...app, s }, artifact), patch) }) }));
  }

  function artifactRequest(artifact) {
    return "Using QualityLayer, update the “" + artifact.title + "” artifact. Read its source and the request, make the requested changes, and show the artifact here.";
  }

  function ArtifactAgentMenu({ app, artifact }) {
    const state = artifactAgentOf(app, artifact), menu = "artifact-agent:" + artifact.id;
    const update = (patch) => { setArtifactAgent(app, artifact, patch); app.set({ pop: null }); };
    const item = (icon, text, action, hint) => <button type="button" role="menuitem" onClick={action}><Icon name={icon} size={14}/><span>{text}</span>{hint ? <small>{hint}</small> : null}</button>;
    const folder = artifact.folder || "Artifact source folder", shellLive = state.shell === "running";
    if (state.workspaceMode === "shell") return <ShellMenu app={app} id={menu} folder={folder} state={state.shell || "running"} onBack={() => update({ workspaceMode: "agent" })} onClose={() => update({ workspaceMode: "agent", shell: null })}/>;
    const live = ["running","paused","starting","waiting"].includes(state.status);
    return <span className="agent-menu-anchor"><IconBtn icon="ellipsis" label="Agent controls" sm on={app.s.pop === menu} onClick={() => app.togglePop(menu)}/><Popover open={app.s.pop === menu} onClose={() => app.set({pop:null})} align="right" className="agent-menu"><div className="agent-menu-facts"><b>{artifact.title}</b><span>{state.status === "idle" ? "No artifact agent connected" : nameOf(state.agent) + " · " + (state.where === "app" ? "In the App" : "My own agent")}</span></div>{state.status === "running" || state.status === "paused" ? item("pause",state.status === "paused" ? "Continue previous session" : "Interrupt",()=>update({status:state.status === "paused" ? "running" : "paused"})) : null}{state.status !== "idle" && state.where === "app" ? item("arrow-up-right","Move to my own agent…",()=>update({where:"terminal",status:"external"})) : null}{item("sliders-horizontal","Model & effort…",()=>update({settings:true}))}<hr/>{item(QL.ICON["run.terminal"], shellLive ? "Return to the plain terminal" : "Open a plain terminal", () => update({ workspaceMode: "shell", shell: "running" }), shellLive ? "Running" : null)}{live ? null : item(QL.ICON["run.outside"], "Run it in my own agent…", () => openOutside(app, artifact))}<hr/>{item(QL.ICON.appearance,"Appearance…",()=>{app.set({pop:null,agentDialog:"appearance"});})}{item("info","Artifact context",()=>update({context:!state.context}))}</Popover></span>;
  }

  function ArtifactAgentPanel({app,artifact}) {
    const state=artifactAgentOf(app,artifact);
    if (state.workspaceMode === "shell") return <PlainTerminal folder={artifact.folder || "Artifact source folder"} state={state.shell || "running"} lines={state.shellLines} blink={app.s.cursorBlink !== false} onBack={()=>setArtifactAgent(app,artifact,{workspaceMode:"agent"})} onState={shell=>setArtifactAgent(app,artifact,{shell})}/>;
    return <ArtifactAgentPanelBody app={app} artifact={artifact}/>;
  }
  function ArtifactAgentPanelBody({ app, artifact }) {
    const state = artifactAgentOf(app, artifact);
    const contextDraft = app.s.contextualDraft?.artifactId === artifact.id ? app.s.contextualDraft : null;
    const terminalOnly = state.agent === "other";
    const editor=useRef(null);
    useEffect(()=>{if(contextDraft)requestAnimationFrame(()=>editor.current?.focus());},[contextDraft?.id]);
    const update = (patch) => setArtifactAgent(app, artifact, patch);
    const fields = <LaunchDisclosure app={app} value={{...state,agent:state.agent === "other" ? "claude" : state.agent,runWhere:"app"}} onChange={update} scope="Artifact agent"/>;
    if (state.settings) return <div className="agent-empty" role="tabpanel" aria-label="Agent"><h2>This artifact agent</h2><p>Choose the model and effort for this session. A running session applies changes at a safe restart.</p>{fields}<Btn onClick={()=>update({settings:false})}>Done</Btn></div>;
    const kept = (app.s.contextKeptDrafts || []).filter(draft => draft.artifactId === artifact.id);
    const editRequest = text => {
      update({request:text});
      if (contextDraft) app.set({contextualDraft:{...contextDraft,text}});
    };
    const start = () => {
      if (state.failNextStart) { update({failNextStart:false,launchError:"The agent could not start. Your request and files are kept. Try again."}); return; }
      app.set({lastExplicitContextPayload:QL.contextMessage({text:state.request,context:state.requestContext,files:state.requestFiles || []})});
      update({status:"running",where:"app",launchError:null,requestContext:null});
      if (contextDraft) app.set({contextualDraft:null});
    };
    if (["idle", "external", "failed"].includes(state.status)) return <div className="agent-tab"><div className="agent-empty agent-launch" role="tabpanel" aria-label="Agent"><section className="agent-ready-card" id={contextDraft ? "artifact-context-request" : undefined} data-screen-label={contextDraft ? "Artifact contextual request" : undefined} aria-label={contextDraft ? "Ask agent about this artifact" : "Iterate on this artifact"}>
      <div className="agent-ready-head"><Icon name="square-pen" size={14}/><b>{contextDraft ? "Message " + nameOf(state.agent) : "Iterate on this artifact"}</b></div>
      <QL.ContextAttachment request={state.requestContext} onRemove={()=>{update({requestContext:null});if(contextDraft)app.set({contextualDraft:{...contextDraft,context:null}});requestAnimationFrame(()=>editor.current?.focus());}}/>
      <label className="launch-request"><textarea ref={editor} className="field" rows={3} aria-label={contextDraft ? "Your message" : "What would you like to change?"} placeholder={contextDraft ? "Message " + nameOf(state.agent) : "Describe the change"} value={state.request || ""} onChange={event=>editRequest(event.target.value)}/></label>
      {state.requestFiles?.length ? <ul className="cv-files" aria-label="Attached local files">{state.requestFiles.map(file=><li key={file.name}><Icon name="file" size={13}/><span>{file.name}</span><IconBtn icon="x" sm label={"Remove " + file.name} onClick={()=>{const files=state.requestFiles.filter(item=>item!==file);update({requestFiles:files});if(contextDraft)app.set({contextualDraft:{...contextDraft,files}});}}/></li>)}</ul> : null}
      {kept.length ? <details className="cv-note"><summary>{kept.length} previous request kept</summary>{kept.map(draft=><p key={draft.id}><button type="button" className="lnk" onClick={()=>{const current={...(contextDraft || {}),id:"artifact-kept-"+Date.now(),artifactId:artifact.id,text:state.request,files:state.requestFiles || [],context:state.requestContext};app.set({contextualDraft:{...draft},contextKeptDrafts:app.s.contextKeptDrafts.map(item=>item.id===draft.id?current:item)});update({request:draft.text,requestFiles:draft.files || [],requestContext:draft.context || null});}}>Switch requests</button></p>)}</details> : null}
      {state.launchError ? <p role="alert" className="cv-problem">{state.launchError}</p> : null}
      {terminalOnly ? <p className="ds-quiet">Copy the request and continue in your agent’s terminal.</p> : <AgentRow app={app} value={{...state,runWhere:"app"}} inline onChange={patch=>update({...patch,...(patch.effort ? {effort:patch.effort[0].toUpperCase()+patch.effort.slice(1)} : {})})} scope="Artifact agent"/>}
      <div className="agent-ready-actions">{contextDraft ? <Btn sm icon="copy" disabled={!state.request?.trim() && !state.requestContext && !state.requestFiles?.length} onClick={()=>app.copy("artifact-context",QL.contextMessage({text:state.request,context:state.requestContext,files:state.requestFiles || []}))}>Copy request</Btn> : null}{terminalOnly ? null : <Btn pri icon="play" disabled={!(state.request || "").trim() && !state.requestContext} onClick={start}>{state.launchError ? "Try again" : contextDraft ? "Start and send request" : "Start here"}</Btn>}</div>
    </section><AgentTabLinks shellLive={state.shell === "running"} onShell={()=>update({workspaceMode:"shell",shell:"running"})} onOutside={()=>openOutside(app, artifact)}/></div></div>;
    const context = null;
    return <div className="agent-session" role="tabpanel" aria-label="Agent" style={{fontSize:(app.s.terminalFont || 13)+"px",lineHeight:app.s.agentSpacing === "comfortable" ? 1.55 : 1.3}}>
      <div className="agent-output"><p className="agent-muted">{nameOf(state.agent)} · {artifact.title}</p><p className="agent-prompt">› {state.request || "Iterate with me on this artifact."}</p><p>I’m working in this artifact’s source and keeping its existing visual system. The request and files stay on this computer.</p><p className="agent-accent">{state.status === "paused" ? "Paused by you. The artifact and conversation are kept." : "Ready for your next artifact change."}</p>{state.context ? <div>{context}<p>Source: {artifact.source || artifact.folder || artifact.file}</p></div> : null}{state.messages.map((message,index)=><p className="agent-prompt" key={index}>› {message}</p>)}</div>
      <div className="agent-native-status">{nameOf(state.agent)} · {state.model || launchModelsOf(state.agent)[0]} · {state.effort || "High"}</div>
      {state.status === "paused" ? <div className="agent-resume"><Btn sm onClick={()=>update({status:"running"})}>Continue previous session</Btn></div> : <form className="agent-input" onSubmit={(event)=>{event.preventDefault();if(state.draft.trim())update({messages:state.messages.concat(state.draft.trim()),draft:""});}}><span>›</span><input aria-label="Message the artifact agent" value={state.draft} placeholder="Message the agent…" onChange={(event)=>update({draft:event.target.value})}/></form>}
    </div>;
  }

  // The plain shell: whatever you type runs in the folder; QualityLayer adds no request. Lines starting "$ " are
  // commands, the rest their output (illustrative).
  function ShellPreview({blink=true,initial,ended,onExit,onReopen}) {
    const [line,setLine]=useState(""), [lines,setLines]=useState(()=>initial || []);
    return <div className="agent-session"><div className="agent-output">{lines.map((text,i)=><p key={i} className={text.startsWith("$ ") ? undefined : "agent-muted"}>{text}</p>)}{ended ? <><p>Session ended. The work in your checkout is kept.</p><Btn onClick={()=>{setLine("");setLines([]);onReopen();}}>Open a new shell</Btn></> : <form onSubmit={e=>{e.preventDefault();setLines(lines.concat("$ "+line));if(line.trim() === "exit")onExit();setLine("");}}><label>$ {!line ? <span className="shell-cursor" aria-hidden="true" style={blink ? undefined : {animation:"none"}}/> : null}<input aria-label="Shell input" value={line} onChange={e=>setLine(e.target.value)}/></label></form>}</div></div>;
  }
  // The build's native subagent default as Settings name it (config.workers); unresolved or "this
  // session" reads as the agent's own settings: the model never guesses a helper model.
  const WORKER_IDS = { sonnet: "claude-sonnet-5-6", haiku: "claude-haiku-5-5", opus: "claude-opus-5-6" };
  function workersOf(config) { return WORKER_IDS[config?.workers] || ""; }
  const workerLabel = (config) => QL.AgentFacts.modelsOf("claude").find((m) => m.value === workersOf(config))?.label || null;
  // Approve Plan as a split button (ApproveCardMenus.tsx): it always reads Approve Plan. It approves and continues
  // this task's App planning session (running, or stopped while it can resume): its history, model,
  // effort, permissions and checkout. The arrow's Choose where to build opens Start the build, whose
  // button approves. Where the planning session cannot build, Approve Plan opens Start the build too.
  function PlanApproveSplit({ app, ready }) {
    const { s } = app;
    // Review states (?planner=idle|working|stopped|ended): the same rules as TaskView buildHereReason.
    const view = new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("planner") || "idle";
    const run = s.run && s.run.phase === "planning" ? s.run : null;
    const stopped = view === "stopped" || view === "ended" || run?.state === "stopped";
    const resumable = view !== "ended" && run?.canResume !== false;
    const why = s.taskWhere === "terminal" || view === "terminal" ? "Planned in your own agent" : !run ? "No planning session of this task in the App" : stopped && !resumable ? "The planning session cannot be resumed here" : null;
    const live = why === null;
    // ?menu=open opens the arrow's menu for review captures.
    const [menu, setMenu] = useState(() => !!s.approveMenu || new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("menu") === "open");
    const wrap = useRef(null);
    useEffect(() => {
      if (!menu) return;
      requestAnimationFrame(() => wrap.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus());
      const close = (e) => { if (e.key === "Tab") setMenu(false); if (e.key === "Escape" || (e.type === "mousedown" && !wrap.current?.contains(e.target))) { setMenu(false); if (e.key === "Escape") wrap.current?.querySelector('[aria-label="Other ways to build"]')?.focus(); } };
      document.addEventListener("keydown", close); document.addEventListener("mousedown", close);
      return () => { document.removeEventListener("keydown", close); document.removeEventListener("mousedown", close); };
    }, [menu]);
    const lead = run ? nameOf(run.agent) + " · " + (run.model || "Agent’s settings") : "";
    const helper = run && run.agent === "claude" ? workerLabel(s.config) : null;
    const choose = () => { setMenu(false); app.set({ agentDialog: "build" }); };
    // Approve and build here promotes the live planning run in-place (15.0.1); a planner still in its turn
    // records durable server-side pendingHandover and continues automatically when the turn ends (?waiting=1 shows it).
    const freshDefault = s.config?.planHandover === "fresh";
    const freshBuild = () => {
      const agent = s.config.roleAgents?.["ql/builder"] || s.config.buildAgent;
      const model = buildModelOf(s.config, agent, smallBuildPreview());
      const effort = s.config.roleEffort?.[agent + "ql/builder"] ?? s.config.buildEffort;
      app.approvePlan({ ...buildChoiceOf(app), agent, model, effort, runWhere: "app", continuation: "fresh" });
    };
    const [waiting, setWaiting] = useState(() => view === "working" && new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("waiting") === "1");
    const buildHere = () => {
      if (view === "working") { setWaiting(true); return; }
      if (freshDefault) { freshBuild(); return; }
      app.approvePlan({ ...buildChoiceOf(app), agent: run.agent, runWhere: "app", continuation: "same", model: run.model, effort: run.effort });
    };
    // A planner in the person's terminal (s.outsidePlanner): while it waits on this approval, Build in <agent> · terminal
    // approves and records the route; that waiting session reads it and builds in the same conversation.
    // Once it stopped or is gone, both terminal items are disabled with the reason and Another session or agent leads.
    // The three choices are the same on every surface (01-plan: Three choices, the same on every surface).
    if (s.taskWhere === "terminal" && s.outsidePlanner) {
      const agent = s.externalAgent || "claude", name = nameOf(agent), term = "Build in " + name + " · your agent";
      const free = s.outsidePlanner === "waiting";
      const gone = name + " is no longer waiting";
      const buildTerminal = (compact) => {
        setMenu(false);
        app.approvePlan({ ...buildChoiceOf(app), agent, runWhere: "terminal", continuation: "same" });
        app.set({ buildOutside: { agent, phase: "planning", state: "working", where: "Your own agent", approved: compact ? "compact" : "here" } });
        app.toast(compact ? "Plan approved · compact in your own agent, then say “build here”" : "Plan approved · " + name + " keeps this conversation and builds next");
      };
      const another = "Another session or agent…";
      // data-ql-focus: the part an embedded preview shows when the whole section would scale below 0.6
      // (the split button and, while open, its menu: the focus rect is their union).
      return <span className="plan-approve-split" ref={wrap} data-ql-focus="ways-to-build">
        <span className="split">
          <Btn pri icon={!ready ? "lock" : free ? "square-terminal" : "square-plus"} disabled={!ready} onClick={free ? () => buildTerminal(true) : choose}>{free ? term : another}</Btn>
          <Btn pri disabled={!ready} aria-label="Ways to build" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="chevron-down" size={14} /></Btn>
        </span>
        {menu ? <div className="pop menu plan-approve-menu plan-approve-three" role="menu" aria-label="Ways to build">
          <button type="button" className="mi" role="menuitem" disabled={!free} onClick={() => buildTerminal(true)}><Icon name="fold-vertical" size={14} /><span>Build here, from the Plan<span className="plan-approve-hint">{free ? "/compact, then “build here”; the Plan’s files carry everything" : gone}</span></span><span /></button>
          <button type="button" className="mi" role="menuitem" disabled={!free} onClick={() => buildTerminal(false)}><Icon name="square-terminal" size={14} /><span>Keep this conversation<span className="plan-approve-hint">{free ? "Every build call reads the planning talk again" : gone}</span></span><span /></button>
          <button type="button" className="mi" role="menuitem" onClick={choose}><Icon name="square-plus" size={14} /><span>{another}<span className="plan-approve-hint">Any agent or model · prompt to paste</span></span><span /></button>
        </div> : null}
      </span>;
    }
    return <span className="plan-approve-split" ref={wrap}>
      {waiting ?<span className="dim plan-approve-waiting" role="status">Approved · {nameOf(run.agent)} builds here when its turn ends</span> : null}
      <span className="split">
        <Btn pri icon={waiting ? "hourglass" : ready ? "check" : "lock"} disabled={!ready || waiting} onClick={live ? buildHere : choose}>{waiting ? "Waiting for turn" : "Approve Plan"}</Btn>
        <Btn pri disabled={!ready} aria-label="Other ways to build" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="chevron-down" size={14} /></Btn>
      </span>
      {menu ? <div className="pop menu plan-approve-menu" role="menu" aria-label="Other ways to build">
        <button type="button" className="mi" role="menuitem" onClick={() => { setMenu(false); freshBuild(); }}><Icon name="sparkles" size={14} /><span>Start a fresh build session<span className="plan-approve-hint">Wait for this turn to end, then launch a clean session with Build defaults.</span></span><span /></button>
        <button type="button" className="mi" role="menuitem" onClick={choose}><Icon name="git-branch" size={14} /><span>Choose where to build<span className="plan-approve-hint">Opens Start the build: another agent or model, a fresh session or your own agent. You approve there.</span></span><span /></button>
        <button type="button" className="mi" role="menuitem" onClick={choose}><Icon name="clock" size={14} /><span>Schedule build…<span className="plan-approve-hint">Approve now, start at a chosen time or next quota reset.</span></span><span /></button>
        {live ? <p className="plan-approve-note" role="note">Build here {stopped ? "resumes" : "continues"} {lead} with its history and settings{helper ? "; its subagents use " + helper + ", as Settings name them" : ""}.</p> : null}
      </div> : null}
    </span>;
  }

  // Someone else approves on GitHub (Max, 11 Nov 2026). On Verify, before the approval, the header offers Request review
  // on GitHub… (RequestReview.tsx): a small dialog names the branch, the commits it sends and where they go; its button
  // pushes exactly those and opens GitHub's compare page, prefilled. If a commit came in or the place changed since,
  // nothing is pushed and the dialog names them again; the person creates the pull request there. The App finds the request by its branch and the button
  // names it: #318 · open, or #318 · update once the code moved; its menu opens it. A review sees commits only: with
  // files not committed yet, or the change on its base branch, the dialog says so and pushes nothing. Comments come back
  // to the fixing agents; an approving review by a writer on the pushed commit settles the gate, once no writer still asks for changes. After the approval the
  // header offers Create pull request instead (App.jsx; its sheet is the Workflow model's after-approval.html).
  // ?pr=none|pushed|waiting|update|refused shows each state.
  function GetApproval({ ready }) {
    const asked = new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).get("pr");
    const [state, setState] = useState(["pushed", "waiting", "update"].includes(asked) ? asked : "none");
    const [menu, setMenu] = useState(false);
    const [toast, setToast] = useState(null);
    const [asking, setAsking] = useState(asked === "refused");
    const n = "318";
    const url = "https://github.com/acme/api/pull/" + n;
    const branch = "dev";
    const compare = "https://github.com/acme/api/compare/main..." + branch + "?expand=1";
    const named = state === "waiting" || state === "update";
    const label = !named ? "Request review on GitHub…" : "#" + n + (state === "update" ? " · update" : " · open");
    const push = () => { setMenu(false); setAsking(false); if (state === "none") setToast("pushed"); setState(state === "update" ? "waiting" : "pushed"); };
    const click = () => { setMenu(false); setAsking(true); };
    const shell = document.querySelector(".ql");
    return <span className="get-approval" data-screen-label="Pull request">
      <span className="get-approval-anchor">
        {named
          ? <Btn sm icon="git-pull-request" aria-haspopup="menu" aria-expanded={menu} title={url} onClick={() => setMenu(!menu)}>{label}<Icon name="chevron-down" size={13} /></Btn>
          : <Btn sm disabled={!ready} title={state === "pushed" ? compare : undefined} onClick={click}>{label}</Btn>}
        {menu ? <div className="pop menu get-approval-menu" role="menu" aria-label="Pull request" id="get-approval-menu">
          <button type="button" className="mi" role="menuitem" onClick={() => { setMenu(false); window.open(url, "_blank", "noopener"); }}><Icon name="external-link" size={14} /><span>#{n} on GitHub</span><span /></button>
          {state === "update" ? <button type="button" className="mi" role="menuitem" onClick={click}><Icon name="upload" size={14} /><span>Push the update</span><span /></button> : null}
        </div> : null}
      </span>
      {asking && shell ? ReactDOM.createPortal(<div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setAsking(false); }}>
        <div className="dialog" role="dialog" aria-labelledby="request-review-h" data-screen-label="Request review on GitHub">
          <h3 id="request-review-h">Request review on GitHub</h3>
          <p>Pushes the current branch to GitHub{state === "update" ? " to update #" + n : " and opens the comparison page"}. Approval here stays separate.</p>
          <p><b>acme/api</b><br /><code>{branch}</code>{asked === "refused" ? null : <><br /><span className="muted">{state === "update" ? "Sends 63bdc6e Preview both invoices to github.com/acme/api" : "Sends 2 commits (63bdc6e, 2f81ac9) to github.com/acme/api"}</span></>}</p>
          {asked === "refused" ? <p role="alert">3 changed files are not committed yet, so a push would leave them out. Approve it here first; then <b>Create pull request</b> commits and pushes it for you.</p> : null}
          <div className="acts"><Btn onClick={() => setAsking(false)}>Cancel</Btn><Btn pri disabled={asked === "refused"} onClick={push}>{state === "update" ? "Push branch and update PR" : "Push branch and open GitHub"}</Btn></div>
        </div>
      </div>, shell) : null}
      {toast === "pushed" ? <div className="toast" role="status"><span className="toast-t">Pushed {branch} · create the pull request on GitHub</span><button type="button" onClick={() => { setToast(null); window.open(compare, "_blank", "noopener"); }}>Open</button></div> : null}
    </span>;
  }

  Object.assign(QL, { TerminalPrompt, PlanApproveSplit, GetApproval, LaunchCard, BuildLaunchCard, AgentRow, BranchChoice, WhereChoice, LaunchFiles, BuildArtifactFiles, whereOf, AgentPanel, AgentMenu, AgentDialog, BuildHandover, buildChoiceOf, agentNameOf:nameOf, ArtifactAgentPanel, ArtifactAgentMenu, LaunchFields, TaskLaunchCard, launchDefaults, launchModelsOf, launchOptionsOf, installedAgentsOf, preferredAgentOf });
})();
