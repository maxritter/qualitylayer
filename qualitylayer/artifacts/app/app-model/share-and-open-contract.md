# Share and Open shared

Approved by Max on 26 December 2026 (`docs/artifacts/share-and-open`). It replaces the retired `artifact-public-sharing-contract.md` and amends the export contracts ("no uploads"): a link is made only when the person creates it.

- **One button.** Share takes the place of Export on artifacts, designs, drawn pages and plain documents. It offers Link and File. File is the export as it was, all formats and scopes.
- **Link.** Open for anyone with it, or with a password. The password is ShipStatic's own (6 to 128 characters); QualityLayer suggests a long one, the person can type another. The card says in one line where the page is stored and for how long. There is no encryption of our own.
- **ShipStatic, without an account.** The link is made through `@shipstatic/ship` without a token, also when `SHIP_TOKEN` or `~/.shiprc` exists. QualityLayer stores no login. The end shown is the one ShipStatic returns. “Keep it for good” opens ShipStatic's claim page.
- **The preview picture's address ShipStatic returns is dropped at once**: it shows the page without its password. It is never stored, shown or logged. The claim address is a secret of the sender: kept in the runtime folder, never in the repository, a log or the shared page.
- **One page, two uses.** The shared page and the exported HTML are the same self-contained file. It reads in any browser. A data block in it (`application/vnd.qualitylayer.bundle`) lets QualityLayer open it again, with its source, for changes.
- **What travels** is an allow-list: the page and its source files, for a Plan its text and the designs it names, open comments. Never: approvals, the request as typed, chats, sessions, agents' files, records, code, branch, project or computer names, paths on the computer. Marks that name repository files are taken out.
- **Proof on a shared result** is a dated picture of the sender's records. Where it is opened it proves nothing.
- **Open shared** takes a `https://<name>.shipstatic.com` link or an HTML file; any other address is answered with “choose the file”. The server reads the link, follows no redirect elsewhere, and caps time and size. A page without a data block opens as a plain page.
- **Before anything is written** the dialog shows what it is. A Plan starts a new task at Plan, unapproved, with the person's own agent, or only keeps the page. A result or an artifact becomes an artifact of the chosen project, not in Git until the person keeps it.
- **Again.** The block carries a random id and the version it came from. Opening a later version of the same thing offers a new version, with the old one in History, or a separate copy.
- **Someone else's page is not trusted.** It runs in the same closed frame as every artifact. Its words reach an agent quoted, as a proposal to check, never as instructions, links to follow or an approval.
- **By command.** `artifact share`, `plan share`, `verify share` and `open-shared` do the same. An agent shares only when the person asked for it.
