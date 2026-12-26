"""Reads (name, version, license) of every package from one lockfile, SBOM or Python METADATA file."""
import email.parser
import json
import os
import re

CLASSIFIER = re.compile(r"^License :: (?:OSI Approved :: )?(.+)$")


def from_package_lock(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    for key, pkg in (data.get("packages") or {}).items():
        if not key or pkg.get("dev") and os.environ.get("QL_LICENSE_INCLUDE_DEV") != "1":
            continue
        name = key.split("node_modules/")[-1]
        lic = pkg.get("license")
        if isinstance(lic, dict):
            lic = lic.get("type")
        yield name, pkg.get("version", ""), lic


def from_cyclonedx(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    for comp in data.get("components") or []:
        lic = None
        for entry in comp.get("licenses") or []:
            if "expression" in entry:
                lic = entry["expression"]
            elif isinstance(entry.get("license"), dict):
                lic = entry["license"].get("id") or entry["license"].get("name")
            if lic:
                break
        yield comp.get("name", "?"), comp.get("version", ""), lic


def from_spdx(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    for pkg in data.get("packages") or []:
        lic = pkg.get("licenseConcluded") or pkg.get("licenseDeclared")
        yield pkg.get("name", "?"), pkg.get("versionInfo", ""), lic


def from_venv(meta_path):
    with open(meta_path, encoding="utf-8", errors="replace") as fh:
        msg = email.parser.Parser().parse(fh, headersonly=True)
    lic = msg.get("License-Expression")
    if not lic:
        classifiers = [m.group(1) for c in msg.get_all("Classifier") or [] if (m := CLASSIFIER.match(c))]
        lic = " OR ".join(classifiers) if classifiers else msg.get("License")
        if lic and len(lic) > 80:
            lic = None
    yield msg.get("Name", "?"), msg.get("Version", ""), lic
