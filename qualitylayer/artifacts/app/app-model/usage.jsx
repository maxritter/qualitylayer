// Usage: what the agents used, and for an agent billed by use (an API key, a gateway) what it cost.
// The sidebar foot's quick look and its popover, and Settings › Usage. Loaded after marks.jsx, before settings.jsx.
// Approved freshness: visible selected quota consumers share five-minute automatic source attempts;
// manual refresh retains its one-minute floor, no-plan/backoff stays quiet, and failures keep source ages.
// Source revisions update all App usage surfaces through the existing event stream; no widget polls a provider.
// Dollars appear only for agents billed by use, always as an estimate at list prices. An agent on a plan shows
// its limits and tokens; what its use would cost at API prices appears only when the person turns that on in
// Settings › Usage, marked "not billed". Every number is illustrative and made up from a fixed seed.
(function () {
  const QL = (window.QL = window.QL || {});
  const { useState, useMemo } = React;
  const { Icon, Popover, Seg, Switch, Mark } = QL;

  // Lucide icons (ISC) this layer adds to the model's set.
  Object.assign(QL.icons, {
    binary: [["rect", { x: "14", y: "14", width: "4", height: "6", rx: "2" }], ["rect", { x: "6", y: "4", width: "4", height: "6", rx: "2" }], ["path", { d: "M6 20h4" }], ["path", { d: "M14 10h4" }], ["path", { d: "M6 14h2v6" }], ["path", { d: "M14 4h2v6" }]],
    "file-diff": [["path", { d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" }], ["path", { d: "M9 10h6" }], ["path", { d: "M12 13V7" }], ["path", { d: "M9 17h6" }]],
  });

  /* ── the made-up history: 60 days per agent, per model, per kind of token ── */
  const N = 60;
  const TODAY = new Date(2026, 9, 22);
  const DAYS = Array.from({ length: N }, (_, i) => { const d = new Date(TODAY); d.setDate(d.getDate() - (N - 1 - i)); return d; });
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dayLabel = (d) => d.getDate() + " " + MON[d.getMonth()];
  const dayLong = (d, i) => (i === N - 1 ? "Today" : WD[d.getDay()]) + " " + dayLabel(d);
  function rng(seed) { let t = seed >>> 0; return () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }

  /* List prices in USD per million tokens [input, output, cache read], as src/core/cost/prices.ts holds them;
     a cache write costs 1.25 × input. A model without a confirmed price counts its tokens and no dollars. */
  function rateOf(model) {
    const m = model.toLowerCase();
    if (/fable-5-2/.test(m)) return [8, 40, 0.2];
    if (/fable-5-1/.test(m)) return [10, 50, 0.25];
    if (/haiku-5-5/.test(m)) return [0.1, 0.5, 0.01];
    if (/sonnet-5-[56]/.test(m)) return [2, 10, 0.1];
    if (/opus/.test(m)) return [4, 20, 0.2];
    if (/^gpt-6\.1-sol$/.test(m)) return [2, 10, 0.1];
    if (/^gpt-6-luna$/.test(m)) return [0.1, 0.5, 0.01];
    return null;
  }
  // Per agent: tokens on an ordinary weekday, its models and their share, the kinds [cache read, cache write, input, output],
  // the share of calls on a fast (priority) tier, which costs twice, and tokens per session.
  const MIX = {
    claude: { base: 60e6, models: [["claude-opus-5-5", 0.6], ["claude-sonnet-5-5", 0.3], ["claude-fable-5-1", 0.08], ["claude-haiku-5-5", 0.02]], kinds: [0.9, 0.05, 0.01, 0.04], fast: 0.06, per: 6e6, seed: 11 },
    codex: { base: 20e6, models: [["gpt-6.1-sol", 0.92], ["gpt-6-luna", 0.08]], kinds: [0.85, 0, 0.1, 0.05], fast: 0.2, per: 4e6, seed: 23 },
    pi: { base: 2e6, models: [["anthropic/claude-sonnet-5-5", 1]], kinds: [0.88, 0.05, 0.03, 0.04], fast: 0, per: 1e6, seed: 37 },
    opencode: { base: 1.5e6, models: [["anthropic/claude-haiku-5-5", 0.7], ["alibaba-token-plan/qwen3.8-coder-plus", 0.3]], kinds: [0.8, 0.05, 0.1, 0.05], fast: 0, per: 0.8e6, seed: 41 },
    copilot: { base: 3e6, models: [["claude-sonnet-5.5", 0.7], ["claude-opus-5.5", 0.2], ["auto", 0.1]], kinds: [0.85, 0.05, 0.05, 0.05], fast: 0, per: 1.2e6, seed: 53 },
  };
  const KINDS = ["cr", "cw", "in", "out"];
  const KIND_WORD = { cr: "Cache reads", cw: "Cache writes", in: "Uncached input", out: "Output" };
  const zeroK = () => ({ cr: 0, cw: 0, in: 0, out: 0 });
  const sumK = (k) => k.cr + k.cw + k.in + k.out;

  function dayOf(agent, mix, i, scale, long) {
    const r = rng(mix.seed * 1000 + i);
    const d = DAYS[i].getDay();
    const week = d === 0 ? 0.25 : d === 6 ? 0.35 : 1;
    const trend = 0.72 + 0.48 * (i / (N - 1));
    const f = week * trend * (0.75 + 0.5 * r()) * (i === N - 1 ? 0.55 : 1) * scale;
    const total = mix.base * f;
    const day = { tok: zeroK(), cost: 0, costK: zeroK(), fast: 0, unpriced: 0, sessions: Math.round(total / mix.per), models: {} };
    for (const [id0, share] of mix.models) {
      const id = long && agent === "opencode" && id0.startsWith("alibaba") ? "openrouter/alibaba-token-plan/qwen3.8-coder-plus-20261001-thinking-extended" : id0;
      const mt = total * share;
      const tk = { cr: mt * mix.kinds[0], cw: mt * mix.kinds[1], in: mt * mix.kinds[2], out: mt * mix.kinds[3] };
      const rate = rateOf(id);
      const m = (day.models[id] = day.models[id] || { tok: 0, cost: 0, priced: !!rate, sessions: 0 });
      m.tok += mt;
      m.sessions += (total / mix.per) * Math.min(1, share * 1.6); // kept fractional; shown rounded
      KINDS.forEach((k) => { day.tok[k] += tk[k]; });
      if (!rate) { day.unpriced += mt; continue; }
      const tier = 1 + mix.fast; // the fast share costs twice
      const ck = { cr: (tk.cr * rate[2]) / 1e6 * tier, cw: (tk.cw * rate[0] * 1.25) / 1e6 * tier, in: (tk.in * rate[0]) / 1e6 * tier, out: (tk.out * rate[1]) / 1e6 * tier };
      const c = sumK(ck);
      KINDS.forEach((k) => { day.costK[k] += ck[k]; });
      day.cost += c;
      day.fast += (c / tier) * mix.fast * 2;
      m.cost += c;
    }
    return day;
  }

  /* The billing situations the prototype can show (Prototype controls › Usage, or a page's preset `billing`).
     plan: both agents on a plan · api: every agent billed by use · mixed: Claude Code on a plan, Codex on an API key ·
     claude-key: Claude Code on an API key, Codex on a plan · one: only Claude Code, on an API key · empty: keys, no use yet ·
     huge: the mixed case for a heavy team · partial: still counting · failed: the read failed. */
  const SCENARIOS = {
    plan: { bill: { claude: "plan", codex: "plan", copilot: "plan" } },
    api: { bill: { claude: "gateway", codex: "key", pi: "key", opencode: "key" } },
    mixed: { bill: { claude: "plan", codex: "key" } },
    "claude-key": { bill: { claude: "key", codex: "plan" } },
    one: { bill: { claude: "key" } },
    empty: { bill: { claude: "key", codex: "key" }, empty: true },
    huge: { bill: { claude: "plan", codex: "key", opencode: "key" }, huge: true },
    partial: { bill: { claude: "gateway", codex: "key", pi: "key", opencode: "key" }, pending: 12 },
    failed: { bill: { claude: "gateway", codex: "key", pi: "key", opencode: "key" }, failed: true },
  };
  const SCENARIO_WORDS = [["plan", "Usage · plans only"], ["api", "Usage · API keys and a gateway"], ["mixed", "Usage · Claude plan, Codex API key"], ["claude-key", "Usage · Claude API key, Codex plan"], ["one", "Usage · one agent, API key"], ["empty", "Usage · API keys, no use yet"], ["huge", "Usage · heavy team, large numbers"], ["partial", "Usage · still counting"], ["failed", "Usage · couldn't read"]];

  const cache = {};
  function build(name) {
    if (cache[name]) return cache[name];
    const scn = SCENARIOS[name] || SCENARIOS.plan;
    const agents = Object.keys(scn.bill).map((key) => {
      const mix = MIX[key];
      const days = DAYS.map((_, i) => (scn.empty ? dayOf(key, mix, i, 0) : dayOf(key, mix, i, 1, scn.huge)));
      return { key, billing: scn.bill[key], plan: ((QL.AgentFacts.LIMITS.agents.find((l) => l.agent === key) || {}).plan) || null, days };
    });
    if (scn.huge) {
      // Billed by use reaches $17,993.13 over 30 days (Codex and OpenCode); Claude Code on its plan, 74.6B tokens.
      const scaleBy = (a, k) => a.days.forEach((d) => { KINDS.forEach((x) => { d.tok[x] *= k; d.costK[x] *= k; }); d.cost *= k; d.fast *= k; d.unpriced *= k; d.sessions = Math.round(d.sessions * Math.sqrt(k)); Object.values(d.models).forEach((m) => { m.tok *= k; m.cost *= k; m.sessions *= Math.sqrt(k); }); });
      const last30 = (a, f) => a.days.slice(N - 30).reduce((n, d) => n + f(d), 0);
      const codex = agents.find((a) => a.key === "codex"), claude = agents.find((a) => a.key === "claude");
      const othersCost = agents.filter((a) => a !== codex && a.billing !== "plan").reduce((n, a) => n + last30(a, (d) => d.cost), 0);
      scaleBy(codex, (17993.13 - othersCost) / last30(codex, (d) => d.cost));
      scaleBy(claude, 74.6e9 / last30(claude, (d) => sumK(d.tok)));
    }
    return (cache[name] = { name, agents, pending: scn.pending || 0, failed: !!scn.failed, empty: !!scn.empty });
  }
  /** The usage the prototype shows now: Prototype controls › Usage picks the situation; plans only by default. */
  const usageFor = (s) => build(s.billing || "plan");
  const billedByUse = (a) => a.billing !== "plan";

  /* Sums over a run of days. `from` and `to` are day indexes, `to` included. */
  function sum(a, from, to) {
    const t = { tok: zeroK(), cost: 0, costK: zeroK(), fast: 0, unpriced: 0, sessions: 0, models: {} };
    for (let i = from; i <= to; i++) {
      const d = a.days[i];
      KINDS.forEach((k) => { t.tok[k] += d.tok[k]; t.costK[k] += d.costK[k]; });
      t.cost += d.cost; t.fast += d.fast; t.unpriced += d.unpriced; t.sessions += d.sessions;
      for (const [id, m] of Object.entries(d.models)) { const x = (t.models[id] = t.models[id] || { tok: 0, cost: 0, priced: m.priced, sessions: 0 }); x.tok += m.tok; x.cost += m.cost; x.sessions += m.sessions; }
    }
    t.tokens = sumK(t.tok);
    return t;
  }
  /** The days a period covers, and the same length just before it. */
  function windowOf(period) {
    if (period === "7") return { from: N - 7, to: N - 1, prev: [N - 14, N - 8], word: "7 days", prevWord: "the 7 days before" };
    if (period === "month") {
      // This month so far, against the same days of last month.
      const from = DAYS.findIndex((d) => d.getMonth() === TODAY.getMonth());
      const before = DAYS.findIndex((d) => d.getMonth() === TODAY.getMonth() - 1 && d.getDate() === 1);
      return { from, to: N - 1, prev: [before, before + (N - 1 - from)], word: "this month", prevWord: "1–" + TODAY.getDate() + " " + MON[TODAY.getMonth() - 1] };
    }
    return { from: N - 30, to: N - 1, prev: [N - 60, N - 31], word: "30 days", prevWord: "the 30 days before" };
  }

  /* ── numbers ── */
  const usd = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usdAxis = (n) => (n < 10 && n % 1 ? "$" + n.toFixed(2) : n >= 1000 ? "$" + (n / 1000).toLocaleString("en-US", { maximumFractionDigits: n >= 10000 ? 0 : 1 }) + "K" : "$" + Math.round(n));
  function tok(n) {
    const short = (v, d) => v.toFixed(d).replace(/\.0+$/, "");
    if (n < 1e3) return String(Math.round(n));
    if (n < 1e6) return short(n / 1e3, n < 1e4 ? 1 : 0) + "K";
    if (n < 1e9) return short(n / 1e6, n < 1e8 ? 1 : 0) + "M";
    return short(n / 1e9, n < 1e10 ? 2 : 1) + "B";
  }
  /** The sidebar's short dollars: cents below $100, whole dollars to $10,000, then thousands. The title keeps the cents. */
  const usdShort = (n) => (n < 100 ? usd(n) : n < 10000 ? "$" + Math.round(n).toLocaleString("en-US") : "$" + (n / 1000).toFixed(1) + "K");
  const count = (n) => Math.round(n).toLocaleString("en-US");
  const pct = (n) => (n > 0 && n < 0.5 ? "<1" : Math.round(n)) + " %";
  /** A clean top for an axis: 1, 2, 2.5 or 5 times a power of ten. */
  function niceTop(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v * 1.04) return m * p; return 10 * p; }

  const EST = "Worked out from your agents' own records on this computer, at list prices. Your bill can differ.";
  const NOT_BILLED = "What this plan use would cost at API prices, for comparison. Your plan is not billed by use.";
  /** "estimate" and an info button: hovering names how it is worked out, clicking says it on its own line underneath
      (the line is the last child of a wrapping row, so it takes the row's full width). */
  function Estimate({ word = "estimate" }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <span className="usg-est">{word}<button type="button" className={"usg-tip" + (open ? " on" : "")} title={EST} aria-label="How the estimate is worked out" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="info" size={12} /></button></span>
        {open ? <span className="usg-est-note" role="note">{EST}</span> : null}
      </>
    );
  }
  /** How an agent is billed, as one quiet word with its icon: the plan's name, API key or Gateway. */
  function Billing({ a }) {
    const icon = a.billing === "plan" ? "billing.plan" : a.billing === "gateway" ? "billing.gateway" : "billing.key";
    const word = a.billing === "plan" ? (a.plan ? a.plan + " plan" : "Plan") : a.billing === "gateway" ? "Gateway" : "API key";
    const tip = a.billing === "plan" ? "On a plan: limits, not billed by use" : a.billing === "gateway" ? "Billed by use through a gateway (ANTHROPIC_BASE_URL)" : "Billed by use on an API key";
    return <span className="usg-bill" title={tip}><Icon name={QL.ICON[icon]} size={12} />{word}</span>;
  }
  const name = (k) => QL.AgentFacts.agentName(k);
  const modelWord = (id) => QL.AgentFacts.modelName(id);

  /* ── the sidebar foot ── */
  /** Seven days as seven thin bars, today last and in the text colour. */
  function Spark({ values, words, label }) {
    const top = Math.max(...values, 0) || 1;
    return (
      <span className="usg-spark" role="img" aria-label={label + ": " + values.map((v, i) => words[i]).join(", ")} title={words.join(" · ")}>
        {values.map((v, i) => <i key={i} className={i === values.length - 1 ? "now" : ""} style={{ height: Math.max(1, Math.round((v / top) * 12)) + "px" }} />)}
      </span>
    );
  }
  const lastDays = (n) => Array.from({ length: n }, (_, j) => N - n + j);
  function CostMini({ a }) {
    const today = a.days[N - 1].cost;
    return <span className={"lim-mini usg-mini" + (today ? "" : " zero")} title={name(a.key) + " · " + (a.billing === "gateway" ? "gateway" : "API key") + " · " + usd(today) + " today, estimate"}><QL.AgentMark agent={a.key} size={12} /><span className="usg-mini-n">{usdShort(today)}</span><span className="usg-mini-w">today</span></span>;
  }
  function LimitMini({ a, state, credits = null }) {
    const l = QL.AgentFacts.usedUp(QL.AgentFacts.LIMITS.agents.find((x) => x.agent === a.key), credits);
    // A used-up week on an account with credits keeps working: the row says so instead of "0 % left".
    if (QL.AgentFacts.onCredits(a.key, credits)) return <span className="lim-mini credit" title={name(a.key) + " · " + QL.AgentFacts.creditsLine(a.key, credits)}><QL.AgentMark agent={a.key} size={12} /><span className="lim-mini-n">on credits</span></span>;
    if (a.key === "claude" && state === "failed") return <span className="lim-mini unk" title={name(a.key) + " · couldn't read limits"}><QL.AgentMark agent={a.key} size={12} />unknown</span>;
    const w = QL.AgentFacts.tightest(l);
    return <span className={"lim-mini" + (w.left < QL.AgentFacts.LOW ? " low" : "")} title={name(a.key) + " · " + w.label.toLowerCase() + " · " + (100 - w.left) + " % used · resets in " + w.reset}><QL.AgentMark agent={a.key} size={12} /><span className="lim-mini-bar"><i style={{ width: (100 - w.left) + "%" }} /></span><span className="lim-mini-n">{100 - w.left} %</span></span>;
  }

  /** The usage popover alone, for the task rail's ring: the same contents as the foot's, placed by the caller. */
  function UsagePopover({ app, style }) {
    const s = app.s;
    const u = usageFor(s);
    const state = s.limitsState === "failed" ? "failed" : "ok";
    const plan = u.agents.filter((a) => !billedByUse(a)), keyed = u.agents.filter(billedByUse);
    const title = keyed.length ? "Usage" : "Plan limits";
    return (
      <Popover open={s.pop === "limits"} onClose={() => app.set({ pop: null })} align="left" label={title} className="lim-pop usg-pop" style={style}>
        <UsagePop app={app} u={u} plan={plan} keyed={keyed} state={state} title={title} />
      </Popover>
    );
  }

  /** The foot's line: plan limits for agents on a plan, today's estimated cost for agents billed by use. Opens the popover. */
  function UsageFoot({ app }) {
    const s = app.s;
    const u = usageFor(s);
    const open = s.pop === "limits";
    const state = s.limitsState === "failed" ? "failed" : "ok";
    const credits = s.limitsState === "credits" ? "credits" : null;
    const plan = u.agents.filter((a) => !billedByUse(a)), keyed = u.agents.filter(billedByUse);
    const title = keyed.length ? "Usage" : "Plan limits";
    const week = lastDays(7);
    const weekCost = keyed.length && !plan.length ? week.map((i) => keyed.reduce((n, a) => n + a.days[i].cost, 0)) : null;
    // Two at most: agents on a plan first (their limits stop work), then the agents that cost the most today.
    const minis = plan.concat(keyed.slice().sort((x, y) => y.days[N - 1].cost - x.days[N - 1].cost)).slice(0, 2);
    const words = minis.map((a) => billedByUse(a) ? name(a.key) + " " + usd(a.days[N - 1].cost) + " today" : (a.key === "claude" && state === "failed" ? name(a.key) + " limits unknown" : QL.AgentFacts.onCredits(a.key, credits) ? name(a.key) + " weekly limit used, running on credits" : name(a.key) + " " + (100 - QL.AgentFacts.tightest(QL.AgentFacts.LIMITS.agents.find((x) => x.agent === a.key)).left) + " % used"));
    return (
      <div style={{ position: "relative" }}>
        <button type="button" className={"lim-row" + (open ? " on" : "") + (weekCost && !u.failed ? " billed" : "")} data-pop-anchor aria-haspopup="dialog" aria-expanded={open} onClick={() => app.togglePop("limits")} aria-label={title + (u.failed ? ": couldn't read usage" : ": " + words.join(", ") + (weekCost ? ", " + usd(weekCost.reduce((n, v) => n + v, 0)) + " in 7 days, estimate" : ""))}>
          <Icon name="gauge" size={13} className="lim-ic" />
          {weekCost && !u.failed ? <span className="lim-week"><Spark values={weekCost} words={week.map((i, j) => dayLong(DAYS[i], i) + " " + usd(weekCost[j]))} label="Estimated cost, last 7 days" /><span className="usg-week" title={"Last 7 days: " + usd(weekCost.reduce((n, v) => n + v, 0)) + ", estimate"}>{usdShort(weekCost.reduce((n, v) => n + v, 0))}</span></span> : null}
          {u.failed ? <span className="lim-bars one"><span className="lim-mini unk">Couldn't read usage</span></span> : (
            <span className={"lim-bars" + (minis.length === 1 ? " one" : "")}>{minis.map((a) => billedByUse(a) ? <CostMini key={a.key} a={a} /> : <LimitMini key={a.key} a={a} state={state} credits={credits} />)}</span>
          )}
        </button>
        <Popover open={open} onClose={() => app.set({ pop: null })} align="left" label={title} className="lim-pop usg-pop" style={{ top: "auto", bottom: "calc(100% + 8px)", width: 320 }}>
          <UsagePop app={app} u={u} plan={plan} keyed={keyed} state={state} title={title} />
        </Popover>
      </div>
    );
  }

  function UsagePop({ app, u, plan, keyed, state, title }) {
    const L = QL.AgentFacts.LIMITS;
    const credits = app.s.limitsState === "credits" ? "credits" : null;
    const both = plan.length && keyed.length;
    const head = keyed.length && !plan.length
      ? <div className="lim-pop-h"><b>{title}</b><span className="dim">{u.failed || u.pending ? "" : "updated now"}</span></div>
      : <div className="lim-pop-h"><b>{title}</b>{state === "failed" || both ? null : <span className="dim">checked {L.checked}</span>}</div>;
    return (
      <>
        {head}
        <div style={{padding:"4px 14px 10px"}}>
          {plan.filter((a) => !(state === "failed" && a.key === "claude")).slice(0,3).map((a) => { const w = QL.AgentFacts.tightest(QL.AgentFacts.LIMITS.agents.find((one) => one.agent === a.key)); return <div key={a.key} style={{display:"flex",gap:7,alignItems:"center",padding:"9px 0",fontSize:12}}><QL.AgentMark agent={a.key} size={14}/><span style={{flex:1}}>{name(a.key)}</span><span className="dim">{w.label.replace("This week","Week").replace("This month","Month")}</span><b>{QL.AgentFacts.onCredits(a.key,credits) ? "credits" : (100-w.left)+" % used"}</b></div> })}
          {/* As the App: an agent whose limits could not be read leaves the list for one quiet line; the reason is its tooltip. */}
          {state === "failed" && plan.some((a) => a.key === "claude") ? <p className="dim" style={{margin:"6px 0 0",fontSize:12}} title="Claude Code: couldn't read limits">1 quota unavailable</p> : null}
          {keyed.length ? <div id="daily-cost" data-screen-label="Daily cost" style={{display:"flex",gap:7,alignItems:"center",paddingTop:10,borderTop:"1px solid var(--line)",fontSize:12}}><Icon name={QL.ICON["usage.cost"]} size={14}/><span>API spend today</span><b style={{marginLeft:"auto"}}>{usd(keyed.reduce((sum,a)=>sum+a.days[N-1].cost,0))}</b></div> : null}
          {u.failed ? <PopFailed app={app}/> : null}
        </div>
        <div className="lim-pop-f">
          <button type="button" className="lnk" onClick={() => { app.set({ pop: null }); app.go({ view: "settings", tab: "usage" }); }}>Open Usage</button>
          <span className="sp" />
          <button type="button" className="lnk" onClick={() => { app.set({ pop: null }); app.go({ view: "settings", tab: "sessions" }); }}>4 sessions running</button>
        </div>
      </>
    );
  }
  function PopFailed({ app }) {
    return <p className="usg-fail">Couldn't read your agents' records<button type="button" className="lim-retry" aria-label="Read usage again" title="Read again" onClick={() => app.set({ billing: "api" })}><Icon name={QL.ICON["limits.retry"]} size={12} /></button></p>;
  }

  /** Each agent billed by use: today and the last 7 days, with its tokens and sessions under its name. */
  function SpendTable({ agents }) {
    const rows = agents.map((a) => ({ a, today: a.days[N - 1], week: sum(a, N - 7, N - 1) }));
    const total = rows.reduce((t, r) => ({ today: t.today + r.today.cost, week: t.week + r.week.cost }), { today: 0, week: 0 });
    return (
      <div className="usg-st" role="table" aria-label="Estimated cost by agent">
        <div className="usg-st-r usg-st-h" role="row"><span role="columnheader">Agent</span><span role="columnheader">Today</span><span role="columnheader">7 days</span></div>
        {rows.map(({ a, today, week }) => (
          <div className="usg-st-r" role="row" key={a.key}>
            <span role="cell" className="usg-st-n"><QL.AgentMark agent={a.key} size={14} /><b title={name(a.key)}>{name(a.key)}</b></span>
            <span role="cell" className="usg-st-v">{usd(today.cost)}</span>
            <span role="cell" className="usg-st-v strong">{usd(week.cost)}</span>
            {/* The second line spans the row: how it is billed, then the week's tokens and sessions, and any model without a price. */}
            <span className="usg-st-sub"><Billing a={a} /><span title="Tokens, last 7 days">{tok(week.tokens)} tokens</span><span title="Sessions, last 7 days">{count(week.sessions)} sessions</span>{week.unpriced ? <span className="usg-np" title={tok(week.unpriced) + " tokens on a model without a listed price are not in the estimate"}>+ no price</span> : null}</span>
          </div>
        ))}
        {rows.length > 1 ? <div className="usg-st-r usg-st-t" role="row"><span role="cell">Total</span><span role="cell" className="usg-st-v">{usd(total.today)}</span><span role="cell" className="usg-st-v strong">{usd(total.week)}</span></div> : null}
      </div>
    );
  }

  /** The last 7 days as stacked columns, one colour per agent; hovering or focusing a day reads it out underneath. */
  function WeekBars({ agents }) {
    const [at, setAt] = useState(null);
    const days = lastDays(7);
    const totals = days.map((i) => agents.reduce((n, a) => n + a.days[i].cost, 0));
    const top = Math.max(...totals, 0);
    const pick = at === null ? null : days[at];
    return (
      <div className="usg-wk">
        <div className="usg-wk-plot" role="img" aria-label={"Estimated cost per day, last 7 days: " + days.map((i, j) => dayLong(DAYS[i], i) + " " + usd(totals[j])).join(", ")} onMouseLeave={() => setAt(null)}>
          {days.map((i, j) => (
            <span key={i} className={"usg-wk-col" + (at === j ? " on" : at !== null ? " off" : "")} onMouseEnter={() => setAt(j)}>
              <span className="usg-stack" style={{ height: top ? (totals[j] / top) * 100 + "%" : "0%" }}>
                {agents.map((a) => a.days[i].cost >= top * 0.035 ? <i key={a.key} style={{ flexGrow: a.days[i].cost, background: "var(--ag-" + a.key + ")" }} /> : null)}
              </span>
            </span>
          ))}
        </div>
        <div className="usg-wk-x" aria-hidden="true">{days.map((i) => <span key={i} className={i === N - 1 ? "now" : ""}>{i === N - 1 ? "Today" : WD[DAYS[i].getDay()]}</span>)}</div>
        <div className="usg-wk-read" aria-live="polite">
          {pick === null
            ? (agents.length > 1 ? agents.map((a) => <span key={a.key} className="usg-key"><i style={{ background: "var(--ag-" + a.key + ")" }} />{name(a.key)}</span>) : <span className="dim">Per day, last 7 days</span>)
            : <><b>{dayLong(DAYS[pick], pick)}</b><span className="usg-read-v">{usd(totals[at])}</span>{agents.length > 1 ? agents.map((a) => <span key={a.key} className="usg-key"><i style={{ background: "var(--ag-" + a.key + ")" }} />{usd(a.days[pick].cost)}</span>) : null}</>}
        </div>
      </div>
    );
  }

  /** For agents on a plan: what today held, in tokens, sessions and the most used model. No dollars. */
  function TodayFacts({ u, agents }) {
    const t = agents.map((a) => sum(a, N - 1, N - 1));
    const tokens = t.reduce((n, x) => n + x.tokens, 0), sessions = t.reduce((n, x) => n + x.sessions, 0);
    let top = null;
    agents.forEach((a, j) => Object.entries(t[j].models).forEach(([id, m]) => { if (!top || m.tok > top.tok) top = { id, tok: m.tok, agent: a.key }; }));
    const week = lastDays(7).map((i) => agents.reduce((n, a) => n + sumK(a.days[i].tok), 0));
    return (
      <section className="usg-facts" aria-label="Today">
        <div className="usg-facts-h"><span>Today</span><span className="sp" /><Spark values={week} words={lastDays(7).map((i, j) => dayLong(DAYS[i], i) + " " + tok(week[j]) + " tokens")} label="Tokens, last 7 days" /><span className="dim">7 days</span></div>
        <div className="usg-facts-r">
          <span title="Tokens today, across your agents"><Icon name={QL.ICON["usage.tokens"]} size={14} />{tok(tokens)} tokens</span>
          <span title="Sessions today"><Icon name={QL.ICON["usage.sessions"]} size={14} />{count(sessions)} sessions</span>
          {top ? <span className="usg-busiest" title={"Most used today: " + modelWord(top.id) + " in " + name(top.agent)}><QL.AgentMark agent={top.agent} size={13} /><span>{modelWord(top.id)}</span></span> : null}
        </div>
      </section>
    );
  }

  /* ── Settings › Usage ── */
  /** Stacked columns per day, one colour per agent, on a clean axis; hover or arrow keys read a day out. */
  function DailyChart({ agents, from, to, measure }) {
    const [at, setAt] = useState(null);
    const days = Array.from({ length: to - from + 1 }, (_, j) => from + j);
    const val = (a, i) => (measure === "cost" ? a.days[i].cost : sumK(a.days[i].tok));
    const totals = days.map((i) => agents.reduce((n, a) => n + val(a, i), 0));
    const top = niceTop(Math.max(...totals, 0));
    const fmt = measure === "cost" ? usd : (n) => tok(n) + " tokens";
    const axis = measure === "cost" ? usdAxis : tok;
    const empty = totals.every((v) => v === 0);
    const every = days.length <= 7 ? 1 : 7;
    const key = (e) => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (e.key === "Home" || e.key === "End") { e.preventDefault(); setAt(e.key === "Home" ? 0 : days.length - 1); return; }
      if (e.key === "Escape") { setAt(null); return; }
      if (!step) return;
      e.preventDefault();
      setAt((v) => Math.min(days.length - 1, Math.max(0, (v === null ? days.length : v) + step)));
    };
    const tipLeft = at === null ? 0 : ((at + 0.5) / days.length) * 100;
    return (
      <div className="usg-ch">
        <div className="usg-ch-y" aria-hidden="true">{[top, top / 2, 0].map((v, j) => <span key={j}>{empty && j < 2 ? "" : axis(v)}</span>)}</div>
        <div className="usg-ch-body">
          <div className="usg-ch-plot" tabIndex={0} role="img" aria-label={(measure === "cost" ? "Estimated cost" : "Tokens") + " per day, " + dayLabel(DAYS[from]) + " to " + dayLabel(DAYS[to]) + ". Highest " + fmt(Math.max(...totals)) + ". Use the arrow keys to read each day; the By day breakdown below lists every value."} onKeyDown={key} onBlur={() => setAt(null)} onMouseLeave={() => setAt(null)}>
            <i className="usg-grid" style={{ bottom: "50%" }} /><i className="usg-grid" style={{ bottom: "100%" }} /><i className="usg-grid base" style={{ bottom: 0 }} />
            {days.map((i, j) => (
              <span key={i} className={"usg-col" + (at === j ? " on" : at !== null ? " off" : "")} onMouseEnter={() => setAt(j)}>
                <span className="usg-stack" style={{ height: (totals[j] / top) * 100 + "%" }}>
                  {/* A part under 2 px draws nothing; the tooltip and the By day breakdown still name it. */}
                  {agents.map((a) => val(a, i) >= top * 0.013 ? <i key={a.key} style={{ flexGrow: val(a, i), background: "var(--ag-" + a.key + ")" }} /> : null)}
                </span>
              </span>
            ))}
            {empty ? <span className="usg-ch-empty">No use in this period</span> : null}
            {at !== null && !empty ? (
              <div className={"usg-ch-tip" + (tipLeft > 70 ? " left" : tipLeft < 30 ? " right" : "")} style={{ left: tipLeft + "%" }} role="status">
                <b>{dayLong(DAYS[days[at]], days[at])}</b>
                {agents.map((a) => <span key={a.key} className="usg-key"><i style={{ background: "var(--ag-" + a.key + ")" }} /><span>{name(a.key)}</span><span className="v">{measure === "cost" ? usd(val(a, days[at])) : tok(val(a, days[at]))}</span></span>)}
                {agents.length > 1 ? <span className="usg-key total"><span>Total</span><span className="v">{measure === "cost" ? usd(totals[at]) : tok(totals[at])}</span></span> : null}
              </div>
            ) : null}
          </div>
          <div className="usg-ch-x" aria-hidden="true">{days.map((i, j) => <span key={i}>{(days.length - 1 - j) % every === 0 ? (days.length <= 7 ? (i === N - 1 ? "Today" : WD[DAYS[i].getDay()]) : dayLabel(DAYS[i])) : ""}</span>)}</div>
        </div>
      </div>
    );
  }

  /** One horizontal bar split into parts, with a legend row per part: what each part is, its amount and share. */
  function PartsBar({ parts, fmt, label }) {
    const total = parts.reduce((n, p) => n + p.v, 0) || 1;
    return (
      <div className="usg-parts">
        <div className="usg-parts-bar" role="img" aria-label={label + ": " + parts.map((p) => p.word + " " + fmt(p.v) + ", " + pct((p.v / total) * 100)).join("; ")}>
          {parts.map((p) => p.v > 0 ? <i key={p.id} className={"pt-" + p.id} style={{ flexGrow: p.v }} title={p.word + " · " + fmt(p.v)} /> : null)}
        </div>
        <div className="usg-parts-l">{parts.filter((p) => p.v > 0).map((p) => <span key={p.id} className="usg-parts-r"><i className={"pt-" + p.id} />{p.icon ? <Icon name={p.icon} size={13} className="usg-parts-ic" /> : null}<span>{p.word}</span><span className="v">{fmt(p.v)}</span><span className="p">{pct((p.v / total) * 100)}</span></span>)}</div>
      </div>
    );
  }

  function UsagePage({ app }) {
    const s = app.s;
    const u = usageFor(s);
    const [period, setPeriod] = useState("30");
    const [measure, setMeasure] = useState(null);
    const [view, setView] = useState("model");
    const [all, setAll] = useState(false);
    const [value, setValue] = useState(false);
    const [resume, setResume] = useState(true);
    const plan = u.agents.filter((a) => !billedByUse(a)), keyed = u.agents.filter(billedByUse);
    const kind = plan.length && keyed.length ? "mixed" : keyed.length ? "api" : "plan";
    const m = measure || (kind === "api" ? "cost" : "tokens");
    const w = windowOf(period);
    const S = useMemo(() => u.agents.map((a) => ({ a, t: sum(a, w.from, w.to), p: sum(a, w.prev[0], w.prev[1]) })), [u, period]);
    const used = S.filter((x) => x.t.tokens > 0);
    const chartAgents = (m === "cost" ? keyed : u.agents).filter((a) => S.find((x) => x.a === a).t.tokens > 0 || u.empty);
    const tot = (list, f) => list.reduce((n, x) => n + f(x), 0);
    const ofKey = S.filter((x) => billedByUse(x.a)), ofPlan = S.filter((x) => !billedByUse(x.a));
    const cost = tot(ofKey, (x) => x.t.cost), costPrev = tot(ofKey, (x) => x.p.cost);
    const tokens = tot(S, (x) => x.t.tokens), tokensPrev = tot(S, (x) => x.p.tokens);
    const planTokens = tot(ofPlan, (x) => x.t.tokens), planValue = tot(ofPlan, (x) => x.t.cost);
    const sessions = tot(S, (x) => x.t.sessions);
    const unpricedModels = new Set(); ofKey.forEach((x) => Object.entries(x.t.models).forEach(([id, mm]) => { if (!mm.priced && mm.tok > 0) unpricedModels.add(id); }));
    const delta = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
    const Delta = ({ now, before }) => { const d = delta(now, before); return d === null || u.empty ? null : <span className="usg-delta" title={"Compared with " + w.prevWord}><Icon name={d >= 0 ? "arrow-up" : "arrow-down"} size={12} />{Math.abs(d)} % on {w.prevWord}</span>; };
    const shareOf = (x) => (kind === "api" ? (cost ? x.t.cost / cost : 0) : tokens ? x.t.tokens / tokens : 0);
    const shareWord = kind === "api" ? "of cost" : "of tokens";
    // On plans only, there is no cost column unless the person asked for the API-price comparison.
    const showCost = keyed.length > 0 || value;
    const PERIODS = [{ value: "7", label: "7 days", icon: "calendar-days" }, { value: "30", label: "30 days", icon: "calendar-range" }, { value: "month", label: "This month", icon: "calendar" }];

    const costCell = (x, c, priced = true) => {
      if (billedByUse(x)) return priced || c > 0 ? usd(c) : <span className="usg-np" title="No listed price for this model; its tokens are not in the estimate">no price</span>;
      return value ? <span className="usg-value" title={NOT_BILLED}>{usd(c)}<em>not billed</em></span> : <span className="usg-plan" title="On a plan: not billed by use">Plan</span>;
    };

    // The model and day rows of the breakdown.
    const models = [];
    S.forEach((x) => Object.entries(x.t.models).forEach(([id, mm]) => { if (mm.tok > 0) models.push({ id, agent: x.a, ...mm }); }));
    models.sort((p, q) => (kind === "api" ? q.cost - p.cost || q.tok - p.tok : q.tok - p.tok));
    const mTotal = kind === "api" ? cost : tokens;
    const dayRows = [];
    for (let i = w.to; i >= w.from; i--) dayRows.push({ i, tokens: tot(u.agents, (a) => sumK(a.days[i].tok)), cost: tot(keyed, (a) => a.days[i].cost), sessions: tot(u.agents, (a) => a.days[i].sessions), active: u.agents.filter((a) => sumK(a.days[i].tok) > 0) });
    const rows = view === "model" ? models : dayRows;
    const shown = all ? rows : rows.slice(0, 8);

    const tk = zeroK(), ck = zeroK(); let fast = 0, keyCost = 0;
    S.forEach((x) => { KINDS.forEach((k) => { tk[k] += x.t.tok[k]; }); if (billedByUse(x.a)) { KINDS.forEach((k) => { ck[k] += x.t.costK[k]; }); fast += x.t.fast; keyCost += x.t.cost; } });
    // What reading from the cache saved, against paying the input price for the same tokens (agents billed by use).
    const saved = tot(ofKey, (x) => Object.entries(x.t.models).reduce((n, [id, mm]) => { const r = rateOf(id); return r ? n + (mm.tok / x.t.tokens) * x.t.tok.cr * ((r[0] - r[2]) / 1e6) * (1 + MIX[x.a.key].fast) : n; }, 0));

    const limitsCard = plan.length ? (
      <section className="st-g" data-testid="plan-limits"><h2>Plan limits<span className="st-rec">checked {QL.AgentFacts.LIMITS.checked}</span></h2>
        <p className="st-foot">Visible plan readings refresh every five minutes. Copilot depends on its latest local session snapshot.</p>
        <div className="us-limits"><QL.LimitsPanel claude={s.limitsState === "failed" ? "failed" : "ok"} credits={s.limitsState === "credits" ? "credits" : null} agents={plan.map((a) => a.key)} onRetry={() => app.set({ limitsState: null })} /><QL.QuietLimits /></div>
      </section>
    ) : null;
    // The page's one setting has a group of its own: the Plan limits card only reports state.
    const usedUpCard = plan.length ? (
      <section className="st-g" data-testid="limit-used-up"><h2>When a limit is used up</h2>
        <div className="st-r"><div className="st-l"><b><Icon name={QL.ICON["limits.resume"]} size={15} className="st-ic" />Resume when a limit resets</b><span>A build stopped by a plan limit continues by itself when the window resets. Cancel resume in the task's agent status stops that.</span></div><Switch on={resume} onChange={setResume} label="Resume when a limit resets" /></div>
      </section>
    ) : null;

    if (u.failed) return (
      <div className="st">{limitsCard}{usedUpCard}
        <section className="st-g"><h2>What your agents used</h2>
          <div className="usg-failed"><Icon name="circle-alert" size={15} /><span>Couldn't read your agents' records. Nothing was counted.</span><button type="button" className="btn sm" onClick={() => app.set({ billing: "api" })}><Icon name={QL.ICON["limits.retry"]} size={13} />Try again</button></div>
        </section>
      </div>
    );

    // Tokens on a model with no listed price are counted, never priced: said once, on its own line, never added to the total.
    const unpricedLine = unpricedModels.size ? <span className="usg-np-line" title={"Tokens from these models have no listed price and are excluded: " + [...unpricedModels].join(", ")}>{unpricedModels.size} unpriced {unpricedModels.size === 1 ? "model" : "models"}</span> : null;
    const hero = kind === "mixed" ? (
      <div className="usg-tiles">
        <div className="usg-tile"><span className="usg-tile-k"><Icon name={QL.ICON["billing.key"]} size={13} />Billed by use</span><b className="usg-big">{usd(cost)}</b><span className="usg-sub">{ofKey.map((x) => name(x.a.key)).join(", ")} · <Estimate /></span><Delta now={cost} before={costPrev} /></div>
        <div className="usg-tile"><span className="usg-tile-k"><Icon name={QL.ICON["billing.plan"]} size={13} />On plans</span><b className="usg-big">{tok(planTokens)} <small>tokens</small></b><span className="usg-sub">{ofPlan.map((x) => name(x.a.key)).join(", ")} · not billed by use{value ? <span className="usg-value"> · {usd(planValue)} at API prices</span> : null}</span><Delta now={planTokens} before={tot(ofPlan, (x) => x.p.tokens)} /></div>
      </div>
    ) : kind === "api" ? (
      <div className="usg-hero"><b className="usg-big">{usd(cost)}</b><span className="usg-sub">{count(sessions)} sessions · {tok(tokens)} tokens · <Estimate /></span><Delta now={cost} before={costPrev} /></div>
    ) : (
      <div className="usg-hero"><b className="usg-big">{tok(tokens)} <small>tokens</small></b><span className="usg-sub">{count(sessions)} sessions · within your plans{value ? <span className="usg-value"> · {usd(planValue)} at API prices, not billed</span> : null}</span><Delta now={tokens} before={tokensPrev} /></div>
    );

    return (
      <div className="st usg">
        {limitsCard}
        {usedUpCard}
        <section className="st-g" id="usage-history" data-screen-label="Usage history">
          <h2>What your agents used<span className="st-rec">{u.pending ? "" : "updated now"}</span></h2>
          <div className="usg-top">{hero}<Seg small label="Period" value={period} options={PERIODS} onChange={(v) => { setPeriod(v); setAll(false); }} /></div>
          {unpricedLine ? <p className="usg-np-row">{unpricedLine}</p> : null}
          <div className="usg-ch-head">
            {/* An agent under 2 % of the chart's total draws too thin to see: its key says so, the tooltip still lists it. */}
            <span className="usg-legend">{chartAgents.length > 1 ? chartAgents.map((a) => { const x = S.find((y) => y.a === a), all = tot(S.filter((y) => chartAgents.includes(y.a)), (y) => (m === "cost" ? y.t.cost : y.t.tokens)), share = all ? (m === "cost" ? x.t.cost : x.t.tokens) / all : 0; return <span key={a.key} className={"usg-key" + (share < 0.02 ? " tiny" : "")} title={share < 0.02 ? name(a.key) + " is under 2 % here, too thin to see; hover a day to read it" : undefined}><i style={{ background: "var(--ag-" + a.key + ")" }} /><span className="usg-key-mark" role="img" aria-label={name(a.key)} title={share < 0.02 ? undefined : name(a.key)}><QL.AgentMark agent={a.key} size={13} /></span></span>; }) : <span className="dim">{m === "cost" ? "Cost per day" : "Tokens per day"}{chartAgents.length === 1 ? " · " + name(chartAgents[0].key) : ""}</span>}</span>
            {kind !== "plan" ? <Seg small label="Chart shows" value={m} options={[{ value: "cost", label: "Cost", icon: QL.ICON["usage.cost"] }, { value: "tokens", label: "Tokens", icon: QL.ICON["usage.tokens"] }]} onChange={setMeasure} /> : null}
          </div>
          {kind === "mixed" && m === "cost" ? <p className="usg-ch-note">Only agents billed by use. {ofPlan.map((x) => name(x.a.key)).join(", ")} on a plan {ofPlan.length > 1 ? "are" : "is"} not billed by use.</p> : null}
          <DailyChart agents={chartAgents} from={w.from} to={w.to} measure={m} />
          {used.length ? (
            <div className={"usg-at" + (showCost ? "" : " nocost")} role="table" aria-label="By agent">
              <div className="usg-at-r usg-th" role="row"><span role="columnheader">Agent</span><span role="columnheader">Sessions</span><span role="columnheader">Tokens</span>{showCost ? <span role="columnheader" className="r">Est. cost</span> : null}<span role="columnheader">Share {shareWord}</span></div>
              {used.map((x) => (
                <div className="usg-at-r" role="row" key={x.a.key}>
                  <span role="cell" className="usg-who"><i className="usg-dot" style={{ background: "var(--ag-" + x.a.key + ")" }} /><QL.AgentMark agent={x.a.key} size={14} /><b>{name(x.a.key)}</b><Billing a={x.a} /></span>
                  <span role="cell">{count(x.t.sessions)}</span>
                  <span role="cell">{tok(x.t.tokens)}</span>
                  {showCost ? <span role="cell" className="r">{costCell(x.a, x.t.cost)}{billedByUse(x.a) && x.t.unpriced ? <span className="usg-np" title={tok(x.t.unpriced) + " tokens on a model without a listed price are not in the estimate"}> + no price</span> : null}</span> : null}
                  <span role="cell" className="usg-share">{kind === "api" && !billedByUse(x.a) ? null : <><span className="usg-bar"><i style={{ width: Math.max(1, shareOf(x) * 100) + "%" }} /></span><span className="p">{pct(shareOf(x) * 100)}</span></>}</span>
                </div>
              ))}
            </div>
          ) : <p className="usg-empty">No sessions in {w.word === "this month" ? "this month" : "the last " + w.word}. Usage appears here after an agent's first session.</p>}
          <p className="us-none usg-quiet"><span className="usg-quiet-m">{["cursor", "grok", "antigravity"].map((k) => <QL.AgentMark key={k} agent={k} size={13} title={name(k)} />)}</span>Cursor, Grok and Antigravity keep no token counts in their records.</p>
          {plan.length ? <div className="st-r"><div className="st-l"><b><Icon name={QL.ICON["usage.cost"]} size={15} className="st-ic" />Show plan use at API prices</b><span>For comparison only. Your plan is not billed by use.</span></div><Switch on={value} onChange={setValue} label="Show plan use at API prices" /></div> : null}
        </section>

        {used.length ? (
          <section className="st-g" id="usage-kinds" data-screen-label="Where the tokens went">
            <h2>Where the tokens went<span className="st-rec">{w.word === "this month" ? "This month" : "Last " + w.word}</span></h2>
            {!(keyed.length && keyCost > 0) ? (
              // On plans the legend holds every number, so one bar is the whole card.
              <div className="usg-kinds one"><h3>{tok(tokens)} tokens processed · {pct((tk.cr / (tokens || 1)) * 100)} read from the cache</h3>
                <PartsBar label="Tokens by type" fmt={tok} parts={[{ id: "out", word: "Output", v: tk.out }, { id: "in", word: "Uncached input", v: tk.in }, { id: "cw", word: "Cache writes", v: tk.cw }, { id: "cr", word: "Cache reads", v: tk.cr }]} />
              </div>
            ) : (
            <div className="usg-kinds">
              <dl className="usg-totals">
                <div><dt><Icon name={QL.ICON["usage.tokens"]} size={14} />Processed</dt><dd>{tok(tokens)}</dd></div>
                <div><dt>Cache reads</dt><dd>{tok(tk.cr)}<span className="p">{pct((tk.cr / (tokens || 1)) * 100)}</span></dd></div>
                <div><dt>Cache writes</dt><dd>{tok(tk.cw)}</dd></div>
                <div><dt>Uncached input</dt><dd>{tok(tk.in)}</dd></div>
                <div><dt>Output</dt><dd>{tok(tk.out)}</dd></div>
                {saved > 0 ? <div className="saved"><dt>Saved by the cache, est.{kind === "mixed" ? <span className="dim"> · {ofKey.map((x) => name(x.a.key)).join(", ")}</span> : null}</dt><dd title="What the cached tokens would have cost at the input price, less what they cost; agents billed by use">{usd(saved)}</dd></div> : null}
              </dl>
              <div className="usg-kinds-r">
                <h3>Estimated cost by type{kind === "mixed" ? <span className="dim"> · billed by use</span> : null}</h3>
                <PartsBar label="Estimated cost by type" fmt={usd} parts={[{ id: "out", word: "Output", v: ck.out }, { id: "in", word: "Uncached input", v: ck.in }, { id: "cw", word: "Cache writes", v: ck.cw }, { id: "cr", word: "Cache reads", v: ck.cr }]} />
                <h3>Estimated cost by speed</h3>
                <PartsBar label="Estimated cost by speed" fmt={usd} parts={[{ id: "std", word: "Standard", v: keyCost - fast }, { id: "fast", word: "Fast", icon: QL.ICON["usage.fast"], v: fast }]} />
              </div>
            </div>
            )}
          </section>
        ) : null}

        {used.length ? (
          <section className="st-g" id="usage-breakdown" data-screen-label="Usage breakdown">
            <h2>Breakdown<span className="st-rec"><Seg small label="Breakdown by" value={view} options={[{ value: "model", label: "Model" }, { value: "day", label: "Day" }]} onChange={(v) => { setView(v); setAll(false); }} /></span></h2>
            {view === "model" ? (
              <div className={"usg-bt" + (showCost ? "" : " nocost")} role="table" aria-label="By model">
                <div className="usg-bt-r usg-th" role="row"><span role="columnheader" aria-label="Rank">#</span><span role="columnheader">Model</span><span role="columnheader">Sessions</span><span role="columnheader">Tokens</span>{showCost ? <span role="columnheader" className="r">Est. cost</span> : null}<span role="columnheader" className="r">Share</span></div>
                {shown.map((r, j) => {
                  const share = mTotal ? (kind === "api" ? r.cost : r.tok) / mTotal : 0;
                  return (
                    <div className="usg-bt-r" role="row" key={r.agent.key + r.id}>
                      <span role="cell" className="usg-rank">{j + 1}</span>
                      <span role="cell" className="usg-model"><span className="usg-model-n" title={r.id + " · " + name(r.agent.key)}><QL.AgentMark agent={r.agent.key} size={13} /><span>{modelWord(r.id)}</span>{["pi", "opencode", "cursor", "copilot", "antigravity"].includes(r.agent.key) ? <span className="dim">· {name(r.agent.key)}</span> : null}</span><span className="usg-bar thin"><i style={{ width: Math.max(0.5, share * 100) + "%", background: "var(--ag-" + r.agent.key + ")" }} /></span></span>
                      <span role="cell">{count(r.sessions)}</span>
                      <span role="cell">{tok(r.tok)}</span>
                      {showCost ? <span role="cell" className="r">{costCell(r.agent, r.cost, r.priced)}</span> : null}
                      <span role="cell" className="r p">{kind === "api" && !r.priced ? "—" : pct(share * 100)}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={"usg-bt day" + (keyed.length ? "" : " nocost")} role="table" aria-label="By day">
                <div className="usg-bt-r usg-th" role="row"><span role="columnheader">Day</span><span role="columnheader">Sessions</span><span role="columnheader">Tokens</span>{keyed.length ? <span role="columnheader" className="r">Est. cost{kind === "mixed" ? " · by use" : ""}</span> : null}<span role="columnheader">Agents</span></div>
                {shown.map((r) => (
                  <div className="usg-bt-r" role="row" key={r.i}>
                    <span role="cell">{dayLong(DAYS[r.i], r.i)}</span>
                    <span role="cell">{count(r.sessions)}</span>
                    <span role="cell">{tok(r.tokens)}</span>
                    {keyed.length ? <span role="cell" className="r">{usd(r.cost)}</span> : null}
                    <span role="cell" className="usg-marks">{r.active.map((a) => <QL.AgentMark key={a.key} agent={a.key} size={13} title={name(a.key)} />)}</span>
                  </div>
                ))}
              </div>
            )}
            {rows.length > 8 ? <button type="button" className="lnk usg-more" onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all " + rows.length + (view === "model" ? " models" : " days")}</button> : null}
            <p className="st-foot">Read from the agents' own records on this computer.{keyed.length ? " Dollar amounts are estimates at list prices; your bill can differ." : ""}</p>
          </section>
        ) : null}
      </div>
    );
  }

  QL.Usage = { SCENARIOS, SCENARIO_WORDS, usageFor, build, tok, usd, Estimate, EST };
  Object.assign(QL, { UsageFoot, UsagePopover, UsagePage });
})();
