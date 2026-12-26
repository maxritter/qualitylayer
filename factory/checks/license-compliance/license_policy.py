"""Reads license names as SPDX expressions and holds them against allowed and denied ones."""
import fnmatch
import re

ALIASES = {
    "mit license": "MIT", "the mit license": "MIT", "mit": "MIT", "expat": "MIT",
    "apache 2.0": "Apache-2.0", "apache-2": "Apache-2.0", "apache license 2.0": "Apache-2.0",
    "apache software license": "Apache-2.0", "apache license, version 2.0": "Apache-2.0", "apache2": "Apache-2.0",
    "bsd": "BSD-3-Clause", "bsd license": "BSD-3-Clause", "new bsd license": "BSD-3-Clause",
    "bsd-3": "BSD-3-Clause", "3-clause bsd": "BSD-3-Clause", "simplified bsd": "BSD-2-Clause",
    "isc license": "ISC", "isc license (iscl)": "ISC", "python software foundation license": "PSF-2.0",
    "mozilla public license 2.0 (mpl 2.0)": "MPL-2.0", "mpl 2.0": "MPL-2.0",
    "gnu general public license v3 (gplv3)": "GPL-3.0-only", "gplv3": "GPL-3.0-only", "gpl-3.0": "GPL-3.0-only",
    "gnu general public license v2 (gplv2)": "GPL-2.0-only", "gplv2": "GPL-2.0-only",
    "gnu affero general public license v3": "AGPL-3.0-only", "agpl-3.0": "AGPL-3.0-only",
    "gnu lesser general public license v3 (lgplv3)": "LGPL-3.0-only", "lgplv3": "LGPL-3.0-only",
    "the unlicense (unlicense)": "Unlicense", "public domain": "Unlicense", "0bsd": "0BSD",
}


def normalize(raw):
    if raw is None:
        return None
    text = str(raw).strip()
    if not text or text.upper() in ("UNKNOWN", "NOASSERTION", "NONE", "SEE LICENSE IN LICENSE"):
        return None
    return ALIASES.get(text.lower(), text)


def alternatives(expr):
    """SPDX expression -> list of AND-groups; the package complies when one group fully complies."""
    cleaned = re.sub(r"[()]", " ", expr)
    return [[normalize(t) for t in re.split(r"\s+AND\s+", part.strip(), flags=re.I) if t.strip()]
            for part in re.split(r"\s+OR\s+|\s*/\s*", cleaned, flags=re.I) if part.strip()]


def verdict(expr, allow, deny):
    """Returns (rule, severity) or None when compliant."""
    groups = alternatives(expr)
    def ok(lic):
        if any(fnmatch.fnmatchcase(lic, pat) for pat in deny):
            return "denied"
        if allow and not any(fnmatch.fnmatchcase(lic, pat) for pat in allow):
            return "not-allowed"
        return None
    results = [[ok(lic) for lic in group if lic] for group in groups]
    if any(all(r is None for r in group) for group in results if group):
        return None
    flat = [r for group in results for r in group]
    return ("denied", "high") if "denied" in flat else ("not-allowed", "medium")
