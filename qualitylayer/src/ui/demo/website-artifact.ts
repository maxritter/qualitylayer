import { FLAGSHIP_ARTIFACTS } from "./flagship.ts"

export function websiteArtifact(page = "index.html"): string {
  const editor = page !== "index.html"
  const render =
    FLAGSHIP_ARTIFACTS[editor ? "artifacts/plan-editor.html" : "artifacts/plan-limits.html"]
  if (!render) throw new Error("The billing example page is unavailable")
  let html = render()
  html = html.replace("<head>", '<head><meta name="viewport" content="width=760">')
  html = html.replace(
    "</style>",
    `
    body{width:760px;max-width:100%;padding:22px;font:16px/1.5 system-ui,sans-serif}
    header{align-items:flex-start;margin-bottom:22px}h1{font-size:23px}h1 small{font-size:13px;margin-top:4px}
    .modes{gap:3px}.modes button{font-size:12px;padding:4px 7px;min-height:30px}
    button,input,select{min-height:40px;font-size:15px}.row{margin:18px 0;gap:12px}.note{font-size:13px}
    .fields{gap:12px 16px;grid-template-columns:minmax(0,1fr) 170px;margin:18px 0}.msg{font-size:13px}
    .usage{width:100%;border-collapse:collapse;margin:22px 0;font-size:14px}
    .usage th{text-align:left;color:var(--muted);font-weight:500}.usage td,.usage th{padding:10px 0;border-bottom:1px solid var(--line)}
    .usage td:nth-child(n+2),.usage th:nth-child(n+2){text-align:right}.usage caption{text-align:left;font-weight:600;font-size:16px;margin-bottom:8px}
    .inv{padding:16px}.inv h2{font-size:14px}.line{font-size:14px;padding:4px 0}
    @media(max-width:500px){body{padding:16px}.fields{grid-template-columns:minmax(0,1fr) 120px}.modes{display:none}.grid{grid-template-columns:1fr}}
    </style>`,
  )
  if (!editor) {
    html = html.replace(
      '<div class="fields">',
      `<table class="usage"><caption>This billing cycle</caption><thead><tr><th>Meter</th><th>Used</th><th>Current limit</th></tr></thead><tbody><tr><td>Requests</td><td>121,604</td><td>150,000</td></tr><tr><td>Seats</td><td>14</td><td>15</td></tr><tr><td>Storage</td><td>41 GB</td><td>250 GB</td></tr></tbody></table><div class="fields">`,
    )
    html = html.replace(
      "</body>",
      `<script>const field=document.getElementById('calls');field.value='-5';field.dispatchEvent(new Event('input',{bubbles:true}));</script></body>`,
    )
  }
  if (page === "verify.html") {
    html = html.replace(
      /<body>[\s\S]*<\/body>/,
      `<body><header><h1>Invoice preview<small>acme/platform · November 2026 · usage billing</small></h1></header><main><p class="note">Preview the next cycle before changing the account's billing mode.</p><table class="usage"><caption>November estimate at October's usage</caption><thead><tr><th>Line item</th><th>Quantity</th><th>Amount</th></tr></thead><tbody><tr><td>Starter allowance</td><td>10,000 requests</td><td>$0.00</td></tr><tr><td>Growth usage</td><td>138,320 requests</td><td>$1,106.56</td></tr><tr><td>Platform fee</td><td>1 month</td><td>$77.84</td></tr><tr><td><b>Total</b></td><td></td><td><b>$1,184.40</b></td></tr></tbody></table><p>The current cycle stays on seats: 14 × $59 = $826.00.</p><p class="note">Preview only. No invoice has been sent.</p></main></body>`,
    )
  }
  return html
}
