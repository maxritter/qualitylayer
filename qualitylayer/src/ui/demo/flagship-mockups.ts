// HTML artifact mockups for the flagship usage-billing task (flagship.ts).

const palette = () => {
  const dark =
    typeof document !== "undefined" &&
    getComputedStyle(document.documentElement).colorScheme === "dark"
  return {
    dark,
    css: dark
      ? "--bg:#0a0a0a;--panel:#141414;--ink:#ededed;--muted:#a1a1a1;--line:#2e2e2e;--blue:#5da3e5;--amber:#f7b23b;--green:#3ecf8e;--danger:#f07178"
      : "--bg:#fff;--panel:#fafafa;--ink:#171717;--muted:#4d4d4d;--line:#e6e6e6;--blue:#2076c5;--amber:#9d6607;--green:#0f7b4f;--danger:#c42b31",
  }
}

const SHELL =
  "*{box-sizing:border-box}html,body{background:var(--bg)}body{margin:0;padding:18px;color:var(--ink);font:13px/1.5 system-ui,sans-serif}" +
  "header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}" +
  "h1{margin:0;font-size:14px}h1 small{display:block;color:var(--muted);font-size:12px;font-weight:400}" +
  ".modes{display:flex;gap:4px}button{min-height:34px;cursor:pointer;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);padding:4px 10px;font:inherit}" +
  "button[aria-pressed=true]{color:var(--blue);background:var(--panel)}:focus-visible{outline:2px solid var(--blue);outline-offset:3px}" +
  ".loading{padding:30px;color:var(--muted)}.error{padding:14px;border:1px solid var(--amber);color:var(--amber);border-radius:6px}"

const HEIGHT =
  "function height(){parent.postMessage({type:'qualitylayer:height',height:document.body.scrollHeight},'*')}height();new ResizeObserver(height).observe(document.body);" +
  "document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-mode]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));['default','loading','error'].forEach(id=>{const e=document.getElementById(id);if(e)e.hidden=id!==b.dataset.mode});height()});"

/** The account's "Plan and limits" settings: a tier picker, a limit per meter, an alert threshold, Save and Cancel. Try the states. */
export function planLimits(): string {
  const { dark, css } = palette()
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>:root{${css};color-scheme:${dark ? "dark" : "light"}}${SHELL}
  .row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:12px 0}.seg{display:flex;border:1px solid var(--line);border-radius:6px;overflow:hidden}.seg button{border:0;border-radius:0}
  .note{color:var(--muted);font-size:12px}.fields{display:grid;grid-template-columns:minmax(0,1fr) 160px;gap:8px 12px;align-items:center;margin:12px 0}.fields label{font-weight:500}
  input,select{min-height:34px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);padding:4px 8px;font:inherit;width:100%}input[aria-invalid=true]{border-color:var(--danger)}
  .msg{grid-column:2;color:var(--danger);font-size:12px;min-height:0}.primary{background:var(--blue);border-color:var(--blue);color:var(--bg)}.primary:disabled{opacity:.45;cursor:default}
  label.sw{display:inline-flex;gap:8px;align-items:center;cursor:pointer}
  </style></head><body><header><h1>Plan and limits<small>acme/platform · Settings › Billing</small></h1><div class="modes"><button data-mode="default" aria-pressed="true">Form</button><button data-mode="loading" aria-pressed="false">Loading</button><button data-mode="error" aria-pressed="false">Error</button></div></header>
  <main id="default"><div class="row"><b>Plan</b><div class="seg" role="radiogroup" aria-label="Plan tier"><button data-tier aria-pressed="false">Starter</button><button data-tier aria-pressed="true">Growth</button><button data-tier aria-pressed="false">Scale</button></div><span class="note" id="tiernote">Growth applies from 1 November, the next cycle.</span></div>
  <div class="fields"><label for="calls">Requests per month</label><input id="calls" inputmode="numeric" value="150000"><span class="msg" id="callsmsg" hidden>Enter a whole number, at least 1.</span>
  <label for="seats">Seats</label><input id="seats" inputmode="numeric" value="15"><span class="msg" id="seatsmsg" hidden>Enter a whole number, at least 1.</span>
  <label for="storage">Storage in GB</label><input id="storage" inputmode="numeric" value="250"><span class="msg" id="storagemsg" hidden>Enter a whole number, at least 1.</span></div>
  <div class="row"><label class="sw"><input type="checkbox" id="alert" checked style="width:auto;min-height:0"> Alert me at</label><select id="at" aria-label="Alert threshold" style="width:auto"><option>70 %</option><option selected>80 %</option><option>90 %</option></select><span class="note">of any limit, by e-mail to billing@acme.test.</span></div>
  <div class="row"><button id="save" class="primary">Save limits</button><button id="cancel">Cancel</button><span class="note" id="saved" hidden>Saved. New limits apply within five minutes.</span></div></main>
  <p id="loading" class="loading" hidden>Loading your plan…</p><p id="error" class="error" hidden>Your plan could not be loaded. Nothing was changed; try again in a minute.</p>
  <script>${HEIGHT}document.querySelectorAll('[data-tier]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-tier]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));document.getElementById('tiernote').textContent=b.textContent+' applies from 1 November, the next cycle.';height()});
  const ids=['calls','seats','storage'],save=document.getElementById('save');function check(){let ok=true;ids.forEach(id=>{const v=document.getElementById(id),bad=!/^[1-9][0-9]*$/.test(v.value.trim());v.setAttribute('aria-invalid',String(bad));document.getElementById(id+'msg').hidden=!bad;if(bad)ok=false});save.disabled=!ok;document.getElementById('saved').hidden=true;height()}ids.forEach(id=>document.getElementById(id).oninput=check);save.onclick=()=>{document.getElementById('saved').hidden=false;height()};document.getElementById('cancel').onclick=()=>{ids.forEach((id,i)=>document.getElementById(id).value=['150000','15','250'][i]);check()};</script></body></html>`
}

/**
 * Account 42's requests per day in October 2026 (1 October was a Thursday): busy weekdays, quiet weekends,
 * growing through the month, adding up to the 138,320 requests both invoices are priced at.
 */
export const OCTOBER_REQUESTS = (() => {
  const TOTAL = 138_320
  const raw = Array.from({ length: 31 }, (_, i) => {
    const day = (4 + i) % 7
    const base = day === 0 || day === 6 ? 1900 : 4700
    return (base + (((i * 37) % 11) - 5) * 60) * (1 + i * 0.012)
  })
  const sum = raw.reduce((a, b) => a + b, 0)
  const days = raw.map((v) => Math.round((v * TOTAL) / sum))
  days[30] = (days[30] ?? 0) + TOTAL - days.reduce((a, b) => a + b, 0)
  return days
})()

export const OCTOBER_AVERAGE = Math.round(138_320 / 31)

/** October's requests as bars, with the gridlines and the daily average drawn over them. */
function octoberChart(): string {
  const top = Math.ceil(Math.max(...OCTOBER_REQUESTS) / 2000) * 2000
  const pct = (n: number) => ((n / top) * 100).toFixed(1)
  const steps = Array.from({ length: top / 2000 + 1 }, (_, i) => i * 2000)
  const bars = OCTOBER_REQUESTS.map((n, i) => {
    const day = (4 + i) % 7
    const weekend = day === 0 || day === 6
    return `<i${weekend ? ' class="we"' : ""} style="height:${pct(n)}%" title="${i + 1} October · ${n.toLocaleString("en-US")} requests"></i>`
  }).join("")
  return `<div class="chart"><div class="axis">${steps.map((s) => `<span style="bottom:${pct(s)}%">${s === 0 ? "0" : `${s / 1000}k`}</span>`).join("")}</div>
  <div class="plot">${steps
    .slice(1)
    .map((s) => `<b style="bottom:${pct(s)}%"></b>`)
    .join("")}<div class="bars">${bars}</div><em style="bottom:${pct(OCTOBER_AVERAGE)}%"></em></div>
  <div class="x"><span>1 Oct</span><span>8</span><span>15</span><span>22</span><span>31 Oct</span></div></div>`
}

/**
 * Finance's page for one account: what it used in October, what November costs on seats and on usage, the
 * switch with its reason, and the audit log. Default, Loading and Error are there to review.
 */
function billingMode(): string {
  const { dark, css } = palette()
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>:root{${css};color-scheme:${dark ? "dark" : "light"}}${SHELL}
  body{padding:0}.top{display:flex;align-items:center;gap:20px;height:48px;padding:0 24px;border-bottom:1px solid var(--line);background:var(--panel)}
  .brand{display:flex;align-items:center;gap:8px;font-weight:600}.brand i{width:18px;height:18px;border-radius:5px;background:linear-gradient(135deg,var(--blue),var(--green))}
  .top nav{display:flex;gap:2px}.top nav a{padding:5px 10px;border-radius:6px;color:var(--muted);text-decoration:none}.top nav a[aria-current]{color:var(--ink);background:var(--bg);box-shadow:inset 0 0 0 1px var(--line)}
  .me{margin-left:auto;display:flex;align-items:center;gap:8px;color:var(--muted);font-size:12px}
  .av{display:inline-grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;background:color-mix(in srgb,var(--blue) 24%,var(--panel));color:var(--ink);font-size:11px;font-weight:600}
  .av.g{background:color-mix(in srgb,var(--green) 24%,var(--panel))}.av.a{background:color-mix(in srgb,var(--amber) 26%,var(--panel))}
  .wrap{padding:20px 24px 24px}header{margin-bottom:18px}h1{display:flex;align-items:center;gap:12px;font-size:20px;letter-spacing:-.01em}h1 small{margin-top:2px}
  .acct{display:grid;place-items:center;width:42px;height:42px;border-radius:10px;background:color-mix(in srgb,var(--blue) 18%,var(--panel));border:1px solid var(--line);color:var(--ink);font-size:14px}
  .card{border:1px solid var(--line);border-radius:10px;background:var(--panel);padding:16px 18px}
  .kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}.kpi .k{color:var(--muted);font-size:12px}
  .kpi .v{margin-top:2px;font-size:24px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.kpi .d{margin-top:2px;color:var(--muted);font-size:12px}
  .up{color:var(--green)}.cols{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(300px,1fr);gap:14px;align-items:start}.stack{display:grid;gap:14px;min-width:0}
  h2{margin:0;font-size:14px;font-weight:600}.head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin-bottom:14px}.head span{color:var(--muted);font-size:12px}
  .chart{display:grid;grid-template-columns:28px minmax(0,1fr);column-gap:8px}.axis{position:relative;height:180px;color:var(--muted);font-size:11px}.axis span{position:absolute;right:0;transform:translateY(50%)}
  .plot{position:relative;height:180px;border-bottom:1px solid var(--line)}.plot b{position:absolute;left:0;right:0;border-top:1px dashed var(--line)}
  .bars{position:absolute;inset:0;display:flex;align-items:flex-end;gap:3px}.bars i{flex:1;border-radius:3px 3px 0 0;background:var(--blue)}.bars i.we{opacity:.38}.bars i:hover{filter:brightness(1.2)}
  .plot em{position:absolute;left:0;right:0;border-top:2px dashed var(--amber);font-style:normal}
  .key{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px}.key i{width:10px;height:10px;margin-left:8px;border-radius:2px;background:var(--blue)}.key i.we{opacity:.38}.key i.avg{width:14px;height:0;border-radius:0;background:none;border-top:2px dashed var(--amber)}
  .x{grid-column:2;display:flex;justify-content:space-between;margin-top:6px;color:var(--muted);font-size:11px}
  .both{display:grid;grid-template-columns:1fr 1fr;gap:12px}.way{border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:12px 14px}.way.pick{border-color:var(--blue);box-shadow:0 0 0 1px var(--blue)}
  .wh{display:flex;justify-content:space-between;align-items:center}.pill{padding:1px 8px;border:1px solid var(--line);border-radius:999px;color:var(--muted);font-size:11px}.pick .pill{border-color:var(--blue);color:var(--blue)}
  .amt{margin:6px 0 8px;font-size:22px;font-weight:600;font-variant-numeric:tabular-nums}.meter{height:6px;border-radius:3px;background:var(--line);margin-bottom:10px}.meter i{display:block;height:100%;border-radius:3px;background:var(--muted)}.pick .meter i{background:var(--blue)}
  .line{display:flex;justify-content:space-between;gap:12px;padding:2px 0;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}.delta{margin:12px 0 0;color:var(--muted);font-size:12px}
  .seg{display:flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}.seg button{flex:1;border:0;border-radius:0;min-height:36px;background:var(--bg)}.seg button[aria-pressed=true]{color:var(--ink);background:color-mix(in srgb,var(--blue) 16%,var(--bg))}
  .when{list-style:none;margin:14px 0;padding:0 0 0 14px;border-left:2px solid var(--line);display:grid;gap:10px}.when li{position:relative;font-size:12px;color:var(--muted)}.when b{display:block;color:var(--ink);font-size:13px}
  .when li::before{content:"";position:absolute;left:-20px;top:4px;width:10px;height:10px;border-radius:50%;background:var(--line)}.when li.next::before{background:var(--blue)}
  .fl{display:block;margin-bottom:6px;font-size:12px;font-weight:500}input{width:100%;min-height:36px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);padding:6px 10px;font:inherit}
  .row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px}.primary{background:var(--blue);border-color:var(--blue);color:var(--bg);font-weight:600}.primary:disabled{opacity:.45;cursor:default}.note{color:var(--muted);font-size:12px}
  .last{display:flex;gap:10px;align-items:center;margin-top:14px;padding:10px 12px;border-radius:8px;background:color-mix(in srgb,var(--green) 12%,var(--bg));border:1px solid color-mix(in srgb,var(--green) 40%,var(--line));font-size:12px}.last b{color:var(--ink)}
  .log{list-style:none;margin:0;padding:0;display:grid;gap:12px}.log li{display:flex;gap:10px;align-items:flex-start}.log p{margin:0;font-size:13px}.log p span{color:var(--muted)}.log small{color:var(--muted);font-size:12px}
  .skel{display:grid;gap:14px}.skel div{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.skel i{display:block;height:88px;border-radius:10px;background:linear-gradient(90deg,var(--panel) 30%,var(--line) 50%,var(--panel) 70%);background-size:300% 100%;animation:sh 1.4s linear infinite}.skel i.big{height:260px}
  @keyframes sh{from{background-position:100% 0}to{background-position:0 0}}@media (prefers-reduced-motion:reduce){.skel i{animation:none}}
  .fail{max-width:520px;margin:40px auto;text-align:center;border-color:color-mix(in srgb,var(--danger) 50%,var(--line))}.fail b{display:block;color:var(--danger);font-size:15px;margin-bottom:6px}.fail p{margin:0 0 14px;color:var(--muted)}
  @media (max-width:900px){.cols{grid-template-columns:1fr}.kpis,.skel div{grid-template-columns:1fr 1fr}.audit,.top nav{display:none}.kpi .v{font-size:20px}.wrap{padding:16px}}
  @media (max-width:560px){.both{grid-template-columns:1fr}.me span{display:none}}
  </style></head><body><div class="top"><span class="brand"><i></i>Acme admin</span><nav><a>Accounts</a><a aria-current="page">Billing</a><a>Invoices</a><a>Refunds</a><a>Audit log</a></nav><span class="me"><span>Priya Shah · Finance</span><b class="av">PS</b></span></div>
  <div class="wrap"><header><h1><span class="acct">NT</span><span>Northwind Traders<small>Account 42 · Growth plan</small></span></h1><div class="modes"><button data-mode="default" aria-pressed="true">Default</button><button data-mode="loading" aria-pressed="false">Loading</button><button data-mode="error" aria-pressed="false">Error</button></div></header>
  <main id="default"><div class="kpis"><div class="card kpi"><div class="k">Billable requests, October</div><div class="v">138,320</div><div class="d"><span class="up">▲ 18 %</span> on September</div></div>
  <div class="card kpi"><div class="k">Seats in use</div><div class="v">14 of 15</div><div class="d">2 added on 3 October</div></div>
  <div class="card kpi"><div class="k">November on seats</div><div class="v">$826.00</div><div class="d">the invoice it gets today</div></div>
  <div class="card kpi"><div class="k">November on usage</div><div class="v">$1,184.40</div><div class="d"><span class="up">+$358.40</span> at October's volume</div></div></div>
  <div class="cols"><div class="stack"><section class="card"><div class="head"><h2>Requests per day</h2><span class="key"><i></i>weekdays<i class="we"></i>weekends<i class="avg"></i>${OCTOBER_AVERAGE.toLocaleString("en-US")} a day on average</span></div>${octoberChart()}</section>
  <section class="card"><div class="head"><h2>November, both ways</h2><span>priced at October's volume</span></div><div class="both">
  <div class="way" id="way-seats"><div class="wh"><b>Seats</b><span class="pill">today</span></div><div class="amt">$826.00</div><div class="meter"><i style="width:69.7%"></i></div><div class="line"><span>14 seats × $59</span><span>$826.00</span></div></div>
  <div class="way pick" id="way-usage"><div class="wh"><b>Usage</b><span class="pill">from 1 November</span></div><div class="amt">$1,184.40</div><div class="meter"><i style="width:100%"></i></div><div class="line"><span>First 10,000 requests</span><span>free</span></div><div class="line"><span>138,320 × $0.0080</span><span>$1,106.56</span></div><div class="line"><span>Platform fee</span><span>$77.84</span></div></div></div>
  <p class="delta">October stays on seats. The first usage invoice covers November and goes out on 1 December.</p></section></div>
  <div class="stack"><section class="card"><div class="head"><h2>Billing mode</h2><span>Finance only</span></div><div class="seg" role="radiogroup" aria-label="Billing mode"><button id="seats" aria-pressed="false">Seats</button><button id="usage" aria-pressed="true">Usage</button></div>
  <ol class="when"><li><b>Until 31 October</b>seats, as today</li><li class="next"><b id="from">From 1 November</b><span id="fromnote">usage, priced by tier</span></li></ol>
  <label class="fl" for="reason">Reason</label><input id="reason" placeholder="Reason, kept in the audit log">
  <div class="row"><button id="switch" class="primary" disabled>Switch to usage</button><span class="note">Every switch is audited: who, when and why.</span></div></section>
  <section class="card audit"><div class="head"><h2>Audit log</h2><span>account 42</span></div><ul class="log" id="log">
  <li><b class="av">PS</b><div><p><b>Priya Shah</b> added 2 seats <span>12 → 14</span></p><small>3 October · “two new analysts”</small></div></li>
  <li><b class="av a">LB</b><div><p><b>Lena Brandt</b> changed the billing contact</p><small>12 September · support ticket 4471</small></div></li></ul></section></div></div></main>
  <div id="loading" hidden><div class="skel"><div><i></i><i></i><i></i><i></i></div><i class="big"></i></div><p class="loading">Loading the account…</p></div>
  <div id="error" hidden><div class="card fail"><b>The billing service did not answer.</b><p>Nothing was changed: Northwind Traders stays on seats, and the audit log has no entry for this attempt.</p><button id="retry">Try again</button></div></div></div>
  <script>${HEIGHT}addEventListener('ql:artifact-mode',()=>{const current=window.QL_PREVIEW_QUERY;if(['loading','error'].includes(current))document.querySelector('[data-mode="'+current+'"]')?.click()});const r=document.getElementById('reason'),s=document.getElementById('switch');let mode='usage';r.oninput=()=>{s.disabled=mode==='seats'||r.value.trim()===''};
  ['seats','usage'].forEach(id=>document.getElementById(id).onclick=()=>{mode=id;['seats','usage'].forEach(x=>{document.getElementById(x).setAttribute('aria-pressed',String(x===id));document.getElementById('way-'+x).classList.toggle('pick',x===id)});s.textContent=id==='usage'?'Switch to usage':'Stays on seats';document.getElementById('fromnote').textContent=id==='usage'?'usage, priced by tier':'seats, nothing changes';r.oninput()});
  s.onclick=()=>{s.disabled=true;s.textContent='Switched';const li=document.createElement('li');li.innerHTML='<b class="av">PS</b><div><p><b>Priya Shah</b> switched seats to usage</p><small>just now · applies from 1 November</small></div>';li.querySelector('small').append(' · “'+r.value.trim()+'”');document.getElementById('log').prepend(li);height()};
  document.getElementById('retry').onclick=()=>document.querySelector('[data-mode=default]').click();</script></body></html>`
}

/** Northwind's December invoice on usage: free requests, the ones in its plan, the extra, and a correction. */
function usageInvoice(): string {
  const { dark, css } = palette()
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>:root{${css};color-scheme:${dark ? "dark" : "light"}}${SHELL}
  .inv{border:1px solid var(--line);border-radius:6px;background:var(--panel);padding:14px 16px;margin-top:12px}.meta{display:flex;justify-content:space-between;color:var(--muted);font-size:12px;margin-bottom:10px}
  table{width:100%;border-collapse:collapse;font-size:13px}td{padding:6px 0;border-bottom:1px solid var(--line)}td.n{text-align:right;font:12.5px ui-monospace,monospace}tr.sub td{color:var(--muted);font-size:12px;padding-top:2px}
  tr.total td{border-bottom:0;font-weight:600;padding-top:10px}.tag{display:inline-block;margin-left:6px;padding:0 6px;border:1px solid var(--line);border-radius:4px;color:var(--muted);font-size:11px}
  .note{color:var(--muted);font-size:12px;margin-top:10px}
  </style></head><body><header><h1>Invoice<small>acme/platform · Northwind Traders · December</small></h1><div class="modes"><button data-mode="default" aria-pressed="true">Invoice</button><button data-mode="loading" aria-pressed="false">Loading</button><button data-mode="error" aria-pressed="false">Error</button></div></header>
  <main id="default"><div class="inv"><div class="meta"><span>INV-2026-1142 · due 15 January</span><span>usage billing since 1 November</span></div>
  <table><tr><td>First 10,000 requests</td><td class="n">free</td></tr>
  <tr><td>140,000 requests × $0.0080</td><td class="n">$1,120.00</td></tr><tr class="sub"><td colspan="2">Each line opens the five-minute totals behind it</td></tr>
  <tr><td>12,400 requests past the limit × $0.0080<span class="tag">emails sent at 80 % and 100 %</span></td><td class="n">$99.20</td></tr>
  <tr><td>Correction for 28 November<span class="tag">50 requests that arrived late</span></td><td class="n">$0.40</td></tr>
  <tr><td>Platform fee</td><td class="n">$77.84</td></tr>
  <tr class="total"><td>Total</td><td class="n">$1,297.44</td></tr></table>
  <p class="note">Seat customers keep the invoice they know; only accounts Finance moved to usage get these lines.</p></div></main>
  <p id="loading" class="loading" hidden>Loading the invoice…</p><p id="error" class="error" hidden>The invoice could not be loaded. Nothing was charged; try again in a minute.</p>
  <script>${HEIGHT}</script></body></html>`
}

/** The artifact's artifact fences, by path. */
export const FLAGSHIP_ARTIFACTS: Record<string, () => string> = {
  "artifacts/plan-limits.html": planLimits,
  "artifacts/plan-editor.html": billingMode,
  // The two designs the billing Plan shows in its Interface.
  "artifacts/billing-mode.html": billingMode,
  "artifacts/usage-invoice.html": usageInvoice,
}
