# Third-party notices

## Editor palettes

The theme gallery adapts colours from `@shikijs/themes` 4.5.0.

```
MIT License

Copyright (c) 2021 Pine Wu
Copyright (c) 2023 Anthony Fu <https://github.com/antfu>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Diagrams

The App draws Mermaid diagrams with `mermaid` 12.3.0 (MIT License, Copyright (c) 2014-2022
Knut Sveidqvist). Its ELK layout uses `elkjs` 0.12, which the Eclipse Layout Kernel project
distributes under the Eclipse Public License 2.0 or the GNU General Public License 3.0 or later;
QualityLayer uses it unmodified under the Eclipse Public License 2.0. Its source is available at
https://github.com/kieler/elkjs and the license at https://www.eclipse.org/legal/epl-2.0/.

## Terminal diagrams

`grok-mermaid` 0.2.3 renders Mermaid diagrams as terminal text. It is distributed
under the Apache License 2.0. Copyright Alexey Zaytsev. Its license is included in
the package; source and license are available at https://github.com/xl0/grok-mermaid.

## Document and artifact parsing

The document and artifact readers use `parse5` 8.1.1 to read HTML without creating a
browser document, and `css-tree` 3.2.1 to inspect CSS before it is shown. Both are distributed under the MIT license reproduced below.

- parse5: Copyright (c) 2013-2019 Ivan Nikulin.
- css-tree: Copyright (C) 2016-2026 Roman Dvornov.
- The TypeScript declarations in `@types/css-tree` 3.2.0 are used during development.

These libraries require no account or external service.

## Shared links

Share makes its links with `@shipstatic/ship` 3.15.1 (MIT License, Copyright (c) 2025 ShipStatic;
https://github.com/shipstatic/ship), which carries `@shipstatic/types` under the same license and uses
`junk` 4.0.1 (MIT License, Copyright (c) Sindre Sorhus) and `spark-md5` 3.0.2 (used under the MIT
License, Copyright (c) 2015 André Cruz), and `zod` 4.6.6 (MIT License, Copyright (c) 2025 Colin
McDonnell). The MIT license is reproduced above. It is loaded only when somebody shares a page.

## session-peers

`src/core/peers/` and `src/skills/ql-peer/SKILL.md` are a TypeScript port of
session-peers, a bridge between Claude Code sessions and Codex CLI threads.

```
MIT License

Copyright (c) 2026 Vlad Mocanu

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
## Herdr panel

`src/workflow/mod/herdr/ui.js` adapts controls from herdr-ui
(https://github.com/seidlr/herdr-ui), used with its author's permission.

```
MIT License

Copyright (c) 2026 Herdr UI Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Agent terminal

The terminal host uses `restty@0.3.0` (MIT), `text-shaper@0.1.28` (MIT), and the Ghostty terminal engine compiled into restty's WebAssembly. The browser renderer uses `@xterm/xterm@6.0.0` and `@xterm/addon-webgl@0.19.0`, both MIT. Ghostty's notice is sourced from [its upstream license](https://github.com/ghostty-org/ghostty/blob/main/LICENSE). The text-shaper rasterizer includes work based on FreeType; portions are copyright (c) 1996-2024 The FreeType Project (https://freetype.org).

### Nerd Font glyph fallback

JetBrainsMono Nerd Font Mono Regular from Nerd Fonts 3.5.1 is bundled as WOFF2
under SIL Open Font License 1.1. Copyright 2020 The JetBrains Mono Project
Authors (https://github.com/JetBrains/JetBrainsMono). The font retains its original
copyright and license metadata. The full notice is in
`src/ui/fonts/OFL-jetbrains-mono-nerd.txt`; source URLs, checksums and conversion
details are in `src/ui/fonts/JetBrainsMonoNerdFontMono-provenance.md`.

### xterm.js

```
Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### xterm.js WebGL addon

```
Copyright (c) 2018, The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### restty

```
MIT License

Copyright (c) 2026 Wiedy Mi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### text-shaper

```
MIT License

Copyright (c) 2025 wiedymi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

Portions of the rasterizer are based on FreeType (https://freetype.org).
FreeType is copyright (c) 1996-2024 The FreeType Project.
```

### Ghostty / libghostty-vt

```
MIT License

Copyright (c) 2024 Mitchell Hashimoto, Ghostty contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bundled fonts

The bundled fonts are Geist and Geist Mono (`geist@1.7.2`), Atkinson Hyperlegible Next, Noto Sans Symbols 2 (`@fontsource/noto-sans-symbols-2@5.3.0`), Noto Sans Symbols (`@fontsource/noto-sans-symbols@5.3.0`), Noto Sans Math (`@fontsource/noto-sans-math@5.3.0`) and Noto Emoji (`@fontsource/noto-emoji@5.3.2`). Each is distributed under the SIL Open Font License 1.1, reproduced below. Their copyright notices are:

```
Copyright (c) 2023 Vercel, in collaboration with basement.studio
Copyright 2020-2024 The Atkinson Hyperlegible Next Project Authors (https://github.com/googlefonts/atkinson-hyperlegible-next)
Copyright 2022 The Noto Project Authors (https://github.com/notofonts/symbols)
Copyright 2022 Google LLC. All Rights Reserved.
Copyright 2013 Google LLC
```

```
Copyright (c) 2023 Vercel, in collaboration with basement.studio

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL

-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION AND CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## Agent logos

The App shows each coding agent's own logo next to its name (`src/ui/kit/marks/agent-logos.ts`),
only to say which product is meant. The logos remain the property of their owners and say
nothing about endorsement. Each drawing comes from the vendor's own brand material or from
Simple Icons, whose icons are released under CC0 1.0 (https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md).

| Agent | Source | Licence |
| --- | --- | --- |
| Claude Code | https://github.com/simple-icons/simple-icons/blob/16.35.0/icons/claude.svg | CC0 1.0 |
| Codex | https://github.com/simple-icons/simple-icons/blob/15.22.0/icons/openai.svg | CC0 1.0 |
| Pi | https://github.com/simple-icons/simple-icons/blob/16.35.0/icons/pi.svg | CC0 1.0 |
| OpenCode | https://github.com/anomalyco/opencode/blob/1251a870cb384543c150c4a72fb101b55eec971b/packages/identity/mark.svg | MIT License |
| Cursor | https://github.com/simple-icons/simple-icons/blob/16.35.0/icons/cursor.svg | CC0 1.0 |
| Grok | https://x.ai/legal/brand-guidelines | Vendor brand guidelines |
| Antigravity | https://antigravity.google/assets/image/brand/antigravity-icon__one-color.svg | Vendor press assets |
| GitHub Copilot | https://github.com/primer/octicons/blob/v19.15.0/icons/copilot-24.svg | MIT License |

- Codex uses the OpenAI mark from Simple Icons 15.22.0, the last release that carries it.
- OpenCode's repository is MIT licensed (Copyright (c) 2025 opencode); the mark is the file
  Simple Icons names as its own source, drawn with its inner square at a third of its strength.
- Grok's mark is the one the vendor shows on its brand-guidelines page (https://x.ai/legal/brand-guidelines),
  whose guidelines allow use only to refer to the vendor's product, without alteration. The
  vendor's logo archive refused an automated download, so the drawing is taken from that page;
  it is drawn in the text colour, as the page's black and white versions are.
- Antigravity's mark is the one-colour icon from the vendor's press page (https://antigravity.google/press),
  drawn in the text colour.
- GitHub Copilot's mark is the `copilot` icon of GitHub's Primer Octicons 19.15.0, released under
  the MIT License (Copyright (c) 2025 GitHub Inc.); the mark remains the property of GitHub.


## GitHub mark

Settings › Git and editor shows the GitHub mark beside the GitHub CLI (`src/ui/settings/Git.tsx`),
only to say which product is meant. It is the drawing from Simple Icons 16.35.0
(https://github.com/simple-icons/simple-icons/blob/16.35.0/icons/github.svg), released under CC0 1.0.
The mark remains the property of GitHub and says nothing about endorsement.

## Editor mark

The Files tab and the Review workspace show the Visual Studio Code mark on their Open buttons and
in the Open in menu (`src/ui/files/EditorMark.tsx`), only to say which product is meant. It is the
drawing from Simple Icons 12.4.0, the last release that carries it
(https://github.com/simple-icons/simple-icons/blob/12.4.0/icons/visualstudiocode.svg), released under CC0 1.0.
The mark remains the property of Microsoft and says nothing about endorsement. Cursor uses its agent
mark (see Agent logos); Zed, Finder and Terminal use plain glyphs.

## Security scanners

The installer downloads four scanners, each the unmodified official release at a pinned version and
SHA-256, into `~/.qualitylayer/tools/<scanner>/<version>/<platform>/`, with the project's licence
beside it as `LICENSE.txt`. QualityLayer runs them as separate programs and changes none of them.

| Scanner | Version | Licence | Source |
| --- | --- | --- | --- |
| Betterleaks | 1.9.0 | MIT, Copyright (c) 2026 Zachary Rice | https://github.com/betterleaks/betterleaks/tree/v1.9.0 |
| OSV-Scanner | 2.7.0 | Apache License 2.0, Google LLC | https://github.com/google/osv-scanner/tree/v2.7.0 |
| zizmor | 1.31.1 | MIT, Copyright (c) 2024 William Woodruff | https://github.com/zizmorcore/zizmor/tree/v1.31.1 |
| OpenGrep | 1.31.0 | GNU LGPL 2.1 | https://github.com/opengrep/opengrep/tree/v1.31.0 |

OpenGrep is used under the GNU Lesser General Public License, version 2.1: its complete source for
the version QualityLayer installs is at the link above, and you may replace the installed executable
with your own build of it. The OpenGrep rules QualityLayer runs are its own
(`src/core/code-quality/scanners/rules.yml`); no Semgrep or OpenGrep registry rules are included.
