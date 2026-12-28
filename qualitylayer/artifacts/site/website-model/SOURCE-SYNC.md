# Website model

## Buying QualityLayer, 22 December 2026

`/pricing` follows the design Max approved (`docs/artifacts/pricing-buy-once`): two plans, what
happens after a year, six questions. Prices come only from `docs/site/src/lib/pricing.ts`. The header
and footer link to it, and the hero has one line under its buttons; the homepage has no pricing section.
The hero chip announces version 16 with its fourteen open-source factories. Billing shows a licence that
was bought once by the date its updates run to; a subscriber's page stays as in version 15. The buttons
send `create-checkout` with a plan name; in this model they answer that no checkout opens. This replaces
the older notes below about Pricing's place between Teams and Docs.

## Share, open and edit, 26 December 2026

Max approved the words (`docs/artifacts/share-and-open`, section 5): the privacy page's **Shared links**, the
guide section **Share and open** in Artifacts, and "until you share them" where a text says that work stays on
your computer. The guide section is the one place that explains links; other pages name Share in a sentence and
link to it. ShipStatic serves the links, so the website has no page for them. The privacy page and the terms
each show their own date (`docs/site/src/lib/legal.ts`). Links of older versions stay under **Services for older
versions** as **Old share links**. On 27 December 2026 Max approved two more sentences there, about the person's
own ShipStatic key. The guide says what the key changes: how long a link works, and that it can be deleted.

## Project Board

Lead with Board and keep Home as the second tab. The desktop crop starts below the filters to keep all four column headings and the last dependency label visible. Enlarge shows the full App. The phone view opens the invoice idea with feedback and its planning agent. Use the same images in the README and show the overview in the App guide. In the existing App feature list, show how Board turns feedback into ranked ideas and link directly to the interactive invoice example at /app-demo/#/board/pay. The App guide distinguishes Home for immediate decisions from Board for cross-project priorities, with an All projects default and a project filter. The invoice demo remains a direct link to its own project. The App guide explains task archive, permanent deletion, separate idea deletion and recovery from missing workflows.

The Supported agents guide and interactive demo show Antigravity model and effort separately. Each effort selects a native model ID. Cursor keeps its combined names.

## Appearance in 15.2.0

The existing Settings entry links workflow choices to the theme gallery. The App demo opens Appearance, switches from Light to Dark and compares Dim with Graphite in the production picker. The settings guide owns mode pairing, creation and import instructions. Keep the existing walkthrough scenes and update the dark captures to Graphite.

## Walkthrough media refresh, 13 November 2026

Max asked the newsletter session to reuse its high-resolution walkthrough for the
website and README, check documentation consumers, and coordinate with the release
owner. Preserve the existing interactive hero, chapter controls, theme switching,
phone still and reduced-motion behavior. Its enlarged card offers the matching
1920-pixel MP4 through a “Watch as video” link in its existing description. The
README keeps its theme-aware animated image, now recorded at 1920 pixels wide
under GitHub's 5 MiB limit, and its existing caption links to the full-resolution
video and browser demo. Both media formats retain the approved source framing and
fictional billing example, including the separate Approve and Pull request actions.
The documentation's README preview follows the same source. The source-availability
FAQ describes the published commercial source and contribution permissions rather
than a future publication; private build components and licensed product use remain
distinct. This is the scope Max delegated for completion, not a new visual direction.

The lasting **Website** artifact is registered at
`.qualitylayer/artifacts/website/artifact.json`. Its source folder is
`qualitylayer/artifacts/site/website-model/current`: the homepage, pricing,
download and billing pages, the comparison pages, a static capture of the page
a retired share link opens, and the natural-language wording preview. Documentation
belongs to this same Website artifact: `docs/` retains its canonical `copy.json`,
`render.mjs`, pages and assets. The normal Website exporter adds those guides as
top-level `current/docs--*.html` pages with local navigation and rebased asset links,
because the Library lists top-level HTML pages. Their authoring sources are never
deleted or replaced by the redundant Library registration's removal.

The v14 workflow is Plan, Implement and Verify, with the Plan approval and the
final approval in Verify. Historical capture decisions below retain their dates
and earlier step names as provenance; they do not define a second current workflow.
Prepared source and generated model pages do not claim a deployed backend, source
publication or current live billing qualification.

A stable release rolls out its matching website and docs automatically. Its exact
static build is staged in the existing QualityLayer Production project without
moving the domain, together with an explicitly qualified backend and recorded
compatibility provenance. Staged source hashes, actual runtime, read-only API
checks and desktop/phone website and docs behavior precede promotion. Binary
publication and public-domain website/docs readback must both succeed before the
release is complete. A partial rollout retains the same qualified artifacts and
deployment for recovery. Database migrations, workflow-content uploads or pruning,
release deletion and bridge rewrites remain separately authorized operations.
The complete compatibility record is pinned by an independent protected checksum
or the local operator's exact approved literal. Actual working dependency bytes
are rechecked after building. The local entry stages only; its GET readiness
does not establish browser parity or public delivery. The normal publisher owns
the shared staged qualification, exact-stage promotion and public alias/version
readback, retaining both ordinary current-client and selected-backend checks.

Docs and blog links to main-site routes use canonical absolute URLs. `/inside`
belongs to the main website, so its Docusaurus links use `https://qualitylayer.dev/inside`.

The combined build merges the contents of Docusaurus `build/img` into the site's
existing `dist/img`. Docs logos and diagrams keep their `/img/...` addresses even
when the main-site build has already emitted an author portrait there. Existing
main-site images and the copied asset bytes remain unchanged.

Cancellation feedback keeps its existing optional question and thank-you. The
page does not promise Max reads or receives a cancellation message: owner email
alerts are retired. Its copy is “What made you decide to cancel? Pick any that
apply.” and “Thanks for telling us why.”; the cancellation flow is unchanged.

`docs/site/index.html` is a fingerprinted source input too. Its literal
`noscript` fallback is exported as `current/noscript.html`, with the same
illustrations embedded unchanged, so fallback copy is visible in this model
and cannot drift outside the source inventory.

The application code in `docs/site` owns the interface. `source-entry.tsx`
imports its real page components, shared navigation, styles and palette.
For 13.0, screenshot descriptions follow the rebuilt step pages: Research describes
the current system and impact, Outline describes slices and tasks, and Verify
describes the recorded checks and fix rounds. They do not claim risk badges or a
person-only confirmation on those pages. Review's guide labels the request
refresher **Why**, matching the approved Workflow model.
Existing comparison, guide and privacy copy follows that contract: Verify resolves
the checks before Review; the page shows check stages and pictures, with detail
in its record. Public links use their fragment key, separately from a team's key.
Reader copy includes Technical folds, encrypted text links or picture names in
Markdown, and PNGs in formatted copies. Required-line outcomes remain honest
records; the guide does not promise a separate Not done list on the Review page.
The Skills illustration's REVISE badge keeps amber meaning and its existing dark
ink. In light mode its 12.5 px bold text uses #925e06 on the observed #f3efe6
surface (4.78:1), restoring the 4.5:1 text requirement; the previous #9d6607 was
4.21:1. Desktop and phone axe assertions remain active. Generated export and
rendered verification accompany this source repair; no illustration or layout is
replaced. The hero's existing film link opens YouTube with noopener/noreferrer;
the no-script hero retains its own Download action even when Install has another.
The embedded change map and the App use the same production styles and palette.
Their New/Changed badge backgrounds and dark appearance remain. Shared light
badge text uses the existing accent-hover ink #1a649f: 5.20:1 on #e0ecf7 and
5.62:1 on #edf4fa, replacing the observed 3.92:1 and 4.24:1. Removed/unchanged
marks are untouched; there is no Website-only override hiding an App failure.
Shared App fields keep the App's own Base UI select and overlay helpers when
the website consumes them. Their relative imports resolve the same components
in TypeScript and Vite; the site's separate Radix select is not a substitute.
The production build and prerender server share the same importer-aware aliases
and dependency deduplication. Shared App components keep their own source imports
while React and its consuming packages resolve from the Site's dependency root.
The export fingerprints both that resolver and the prerender configuration.
The screenshot producer uses a separate Vite cache from the live demo and test servers.
The desktop homepage hero retains its approved Plan-decision framing: a1280×900
App viewport,2664×1904with the shared neutral surround, and a readable full
decision diagram. Its desktop image is a separate capture from the tour
scene, so changing tour height cannot shrink the hero diagram again. The
5 November restoration refreshed the phone hero and the then-seven-step tour from the same illustrative task. Max requested this
restoration before deployment on5November2026; the actual homepage before/after
is reviewed in both themes and at desktop/phone widths before publication.
The 5 November restoration of `public/hero/plan-desktop-{light,dark}.webp` reused the exact approved image bytes
fromad982bfee. `public/hero/desktop-capture.json` retains their original producer,
capture time and hashes; these are restored captures, not newly rendered ones.
Release media refresh gives the desktop hero its own `hero` scene: the Plan
decision at 1280×900 with the shared 24px desktop frame, written separately as
`public/hero/plan-desktop-{light,dark}.webp`. Tour refreshes do not write those
files. New captures record their actual scene and producer in the unified
manifest; `desktop-capture.json` remains the historical restoration receipt.
Max's historical 4 November 2026 desktop framing revision gave the earlier seven workflow steps and Pull request tour tab
the same 1280 by 780 source viewport. For13.0, Max approved a1280 by960 Plan tour
capture to show the complete current question; the separate Hero stays1280 by900.
The Plan tour reserves its2664 by2024 image, and its phone diagram uses the
current per-choice preview. The 696px trial cannot contain the
complete Plan question even at minimum native diagram zoom; the shared 780px
height keeps the same navigation and Agent panes in every step. Current Plan, Implement, Verify and Pull request tour
images reserve their matching captured aspect ratio before loading. The historical Research capture began at its
Architecture diagram, with the introductory text above the local reading
viewport. Native diagram fit and zoom keep the complete primary group visible;
the capture never hides content or edits App layout to disguise clipping.
The phone Hero keeps its complete question-card crop and16px page surround,
captured at the native390px phone width so the current rich choices remain
readable. Its desktop Hero viewport is unchanged. Other phone recipes keep their
complete native groups. Draft proofs stay with the private 12.10 release
records, outside the repository; canonical media
and this model's export wait for the committed final App and capture inputs.
Plan's conversation stays at its latest message, with the composer visible and
Jump to latest dismissed by the real scrolling behavior. The capture must not
reset that log to the top and leave a chip covering a cut-off message.
The Start the build capture waits for its always-open Files and Workspace
section. Its proposed desktop framing is760px, keeping the whole card visible
without cutting through the following Outline heading. Review captures stay
unqualified until the current source and the displayed core-image replacement
have passed their required checks and approval. Until that displayed approval,
760px is used only through `--only implement-start --output-dir …
--desktop-height 760`; the published preset stays unchanged.
`sync-source.mjs` builds them with the site's installed Vite, React and Tailwind
packages. The generated files in `current/` (`website.js`, the stylesheet,
`assets-*.js`, the page HTML, `shared*.html`, `guest.css`) are not editable
source; change `docs/site` and regenerate. One hand-written page sits beside
them: `hero-b.html` with `hero-b-images/`. The exporter fingerprints it but does
not write it.

From the repository root:

```sh
bun qualitylayer/artifacts/site/website-model/sync-source.mjs           # regenerate (needs Chrome, about a minute)
bun qualitylayer/artifacts/site/website-model/sync-source.mjs --check
bun test qualitylayer/artifacts/site/website-model/check/
bun qualitylayer/artifacts/site/website-model/check/browser.ts          # packed-viewer render check; evidence in /private/tmp/ql-website-source-review/
```

The guided demo and the presenter share `docs/site/tools/demo/story.mjs` and
`overlay.js`. Both browser modules are committed production inputs and are
fingerprinted by the exporter and its model checker. `present.mjs` is the
committed Node entry for `npm run demo` and `demo:check`; it is not bundled into
the browser. Generated demo captures and other local demo files stay ignored.
On a phone the storyboard opens the App's existing Menu control with or without
its needs-you count before selecting a navigation action.
The Plan's build-choice beat has no planning session open. It uses Choose where
to build to open the existing card before approval; approval stays on that card.
While the guided website demo plays, its example dialogs share interaction with
the guide: Next, Back, length and hide controls stay readable and keyboard
reachable. Taking focus in the guide does not dismiss the example dialog. This
applies only to `/app-demo` with the `guide` query; ordinary demo pages and the
native App keep their production modal focus behavior. No approval is implied.

Generation reads local source and installed dependencies. It does not run the
production site's build or deploy plugins, load `.env` files, start the site's
API, contact Polar, download a release or launch the installed App.

## Site navigation and author portrait

The main header and phone menu put Blog immediately after Docs, using a normal
anchor to Docusaurus at `/blog`. The footer keeps the same Docs, Blog order.
These links reuse the existing navigation styles and layout. Pricing links to the
existing `/pricing` page between Teams and Docs in both the main header and phone
menu. It keeps the existing menu-close behavior and the footer Pricing link;
there is no new promotion copy or automatic coupon application. Max approved the
source-backed `website-pricing-nav/index.html` proposal on30October2026, revision
`d8818da408ff34df5a06b8dc1f5fb85f4a186d14d645dcc2721c0452ea190dc0`.
At860px the current header allows its longer labels to wrap; at859px it switches
to the existing phone Menu. The approved change preserves that reflow.
Without JavaScript, the server-rendered navigation keeps its existing links and
wraps below the logo at phone widths. Its row grows to contain them, so the page
stays within the viewport instead of clipping the links or hiding the overflow.

Max's blog author portrait uses `/img/authors/max-ritter-profile.webp`, a 512px
square crop of his supplied `Profile_1 2.jpg`. The site public asset and the
Docusaurus static copy are identical, so standalone docs development and the
combined site serve the same portrait. The current `/inside` page has no separate
speaker portrait; its existing poster, video and generated share image stay as
they are.

## Exporter files

`sync-source.mjs` (the exporter), `source-entry.tsx` (the page bundle entry),
`source-runtime.ts` (the review adapter), `guest-entry.tsx` (the guest preview
entry) and `natural-language.html` (copied as is). `qualitylayer/scripts/models/website.ts`
lists the same files for `bun run check:models`.

`source-runtime.ts` supplies local API responses, guards external destinations,
connects the host theme to the site's theme store, and dispatches validated form
events because the sandbox disallows native form navigation. MemoryRouter keeps
the routes local. Analytics are omitted. Account, invoice, licence, download and
release data are labelled examples; external destinations open a local
explanation and no checkout, download or sign-in contacts a service.

The 900px review viewport gives the site's sticky chapters a fixed height.
Exported CSS maps `vh`, `svh` and `dvh` to it, so the viewer does not keep
growing a viewport-relative page. This is an export adaptation, not a website
change.

## Retired share link

Max retired every public share link of older versions on 11 November 2026. `/s/<id>` answers with the site's
404 page and reads neither the link's id nor its key. `/api/share` and its store stay as they are, so older
Apps that still call it get valid answers.

## Manifest

`sync-manifest.json` records a SHA-256 for every export input (website source
without tests, shared App source without bundles, public images and fonts, the
site's package files, the shared App package version and the exporter files) and for every file in `current/`.
The demo and connected tour keep that display version when substituting illustrative licence fields; no other source account fields are copied.
`--check` fails for added, removed or changed inputs and for altered output; the
tests show both failures in a disposable copy. `bun run check:models` and the
commit hook use the same manifest.

## Changing the website

The model comes first. Prepare the proposed website source diff in an isolated
copy with the same dependencies, run the exporter there, and bring only its
`current/` and `sync-manifest.json` into the Website artifact for review. The
source check against the production working files reports drift until the
proposal is approved. After approval, apply that source diff, regenerate from
the real files and run `--check`. Never hand-write a second set of page
components or copy changes back from generated output.

The local fixtures show the interface and its sandbox integration. Production
billing, external media, real downloads, the installed App and deployment are
qualified separately.

## Analytics privacy contract

This transport repair changes no visible interface. Successful Web Analytics
collection stays off on the old source. The model sandbox continues to omit
analytics.

Both React SDKs register the same `beforeSend` filter before collecting: accepted
URLs contain only the current origin and an explicitly public pathname, never
query, fragment or credentials. React derives its allowed paths from
`PUBLIC_PAGES`; the Docusaurus injector derives its paths from the generated
public HTML files. Shared links, App handoff links, billing, checkout, invitations,
unknown paths and foreign origins send no events. A callback left by an earlier
public page must also refuse events when the current page is private. Neither SDK
receives a route prop: the installed Speed Insights collector applies only the
returned URL, not a returned route. Do not imply that an unused returned field
protects the wire. Custom-event payload collection is not enabled by this repair.

The SDK constructs its JSON referrer separately from the callback. Reject an
event if the incoming `document.referrer` contains credentials, a query or a
fragment, or a non-public path (including a same-origin shared ID without a
fragment). Origin-only referrers are safe; other same-origin paths must also be
in that entry point's public list. Use the existing global
`Referrer-Policy` header with `strict-origin`, so same-origin collectors receive
only an origin in HTTP `Referer`; retain the stronger existing `no-referrer`
overrides. HTTPS providers retain the same origin-only referrer as before, and
billing's existing Origin/session checks remain binding.

Verify actual registered callbacks for Analytics and Speed Insights, initial
injection and public-to-private navigation, docs/blog bootstrap ordering, and
synthetic request bodies plus HTTP headers. No real shared key, billing token,
customer URL or personal browser profile belongs in those fixtures. Passing
local tests is not proof of the deployed collector. The project flag is
deployment-bound: enable it only while independently confirming that the current
Production script and collector still return 404, then deploy the fixed SHA once
and immediately check fresh actual vendor request bodies and headers. If the old
collector becomes active before deployment, stop and disable the flag. Mark
collection qualified only when the exact repaired deployment sends clean public
measurements and sends nothing from private views. Speed Insights' setting stays
unchanged and its actual wire traffic is checked in that same deployment.
Cached older clients remain a separate containment limitation.
