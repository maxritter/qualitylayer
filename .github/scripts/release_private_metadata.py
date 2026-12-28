"""Failure-metadata extraction from test-run records and logs."""
import json
import math
from pathlib import Path
import re
import sys
import time
import unicodedata

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from release_private_source import (
    committed_test_line_counts,
    git_head,
    invalid_json_constant,
    json_object,
    read_bounded_regular,
    require,
    test_record_directory,
)

RECORD_STATES = ("passed", "failed", "interrupted", "incomplete")
BUILD_MODES = ("private-binary-build-source", "provided-runtime")
HEADER_LINE_RE = re.compile(r"──── (?:FAIL )?(?:tests|src)/[^\r\n]+ ────")
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
BROWSER_FAILURE_RE = re.compile(
    r"^::error file=(qualitylayer/tests/frontend/[A-Za-z0-9_-]+\.spec\.ts),[^\r\n]*?\bline=([1-9][0-9]{0,5}),", re.MULTILINE)
KIND_PATTERNS = (
    (re.compile(r"(?:^|\n)(?:TimeoutError:|error: Test [^\n]* timed out after [0-9]+ ?ms)"), "timeout"),
    (re.compile(r"(?:^|\n)(?:AssertionError:|error: expect\()"), "assertion"),
    (re.compile(r"(?:^|\n)exit -?[0-9]+ · signal (?:SIG[A-Z0-9]+|[1-9][0-9]*)\s*(?:\n|$)"), "process"),
)


def test_run_record(path, window):
    content = read_bounded_regular(path, 1024 * 1024, window)
    record = json.loads(content, object_pairs_hook=json_object, parse_constant=invalid_json_constant)
    require(isinstance(record, dict) and type(record.get("schema")) is int and record["schema"] == 1)
    require(record.get("state") in RECORD_STATES and record.get("sourceDrift") == [])
    require(isinstance(record.get("results"), list))
    build = record.get("buildSource")
    if build is not None:
        require(isinstance(build, dict) and build.get("mode") in BUILD_MODES and build.get("tests") == "live-source")
    return record


def _validate_result_path(file, tracked):
    require(isinstance(file, str) and file.startswith(("tests/", "src/")))
    require(len(file) <= 1024 and "\\" not in file)
    require(all(part not in ("", ".", "..") for part in file.split("/")))
    require(all(unicodedata.category(char) not in ("Cc", "Cf", "Zl", "Zp") for char in file))
    require("qualitylayer/" + file in tracked)


def _validate_result_row(row, tracked):
    require(isinstance(row, dict))
    file = row.get("file")
    _validate_result_path(file, tracked)
    require(all(type(row.get(key)) is int for key in ("code", "pass", "fail")))
    require(row["pass"] >= 0 and row["fail"] >= 0)
    seconds = row.get("seconds")
    require(type(seconds) in (int, float) and math.isfinite(seconds) and seconds >= 0)
    require("signal" not in row or isinstance(row["signal"], str))
    return file


def _collect_record_failures(path, window, tracked, failed):
    record = test_run_record(path, window)
    require(len(record["results"]) <= 2048)
    for row in record["results"]:
        file = _validate_result_row(row, tracked)
        failed_row = row["code"] != 0 or row["fail"] > 0 or row.get("signal")
        if record["state"] != "passed" and failed_row:
            failed.add("qualitylayer/" + file)


def failed_test_paths(scope, window):
    try:
        require(scope is not None)
        workspace, head, tracked, existing, _crypt = scope
        require(git_head(workspace) == head)
        records = [path for path in test_record_directory(workspace).glob("*.json") if path.name not in existing]
        require(len(records) <= 32)
        failed = set()
        for path in records:
            _collect_record_failures(path, window, tracked, failed)
        require(len(failed) <= 2048)
        return sorted(failed)
    except Exception:
        return []


def _classify_failure_kind(nearby):
    for pattern, kind in KIND_PATTERNS:
        if pattern.search(nearby):
            return kind
    return "unknown"


def _scan_frame_line(line, context, workspace, counts, found):
    for file, maximum in counts.items():
        relative = file.removeprefix("qualitylayer/")
        paths = (str(workspace / file), "./" + relative, relative, file)
        pattern = r"(?:^|[\s(])(?:" + "|".join(re.escape(path) for path in paths) + r"):([1-9][0-9]{0,8})(?::[1-9][0-9]{0,8})?\)?\s*$"
        frame = re.search(pattern, line)
        if frame is None or int(frame[1]) > maximum:
            continue
        found.add((file, int(frame[1]), _classify_failure_kind("\n".join(context))))
        require(len(found) <= 256)


def failed_test_locations(scope, files, log):
    try:
        require(scope is not None and bool(files) and len(files) <= 64 and log is not None)
        content = read_bounded_regular(log, 8 * 1024 * 1024)
        counts = committed_test_line_counts(scope, files)
        workspace, head, _tracked, _existing, _crypt = scope
        found, context = set(), []
        clean = ANSI_RE.sub("", content.decode("utf-8", errors="strict"))
        for line in clean.splitlines():
            if len(line) > 16 * 1024:
                context = []
                continue
            if HEADER_LINE_RE.fullmatch(line):
                context = []
            # Bun stacks may contain names/values; only the independently validated location escapes.
            context = (context + [line])[-16:]
            _scan_frame_line(line, context, workspace, counts, found)
        require(git_head(workspace) == head)
        return [{"file": file, "line": line, "kind": kind} for file, line, kind in sorted(found)]
    except Exception:
        return []


def failed_browser_tests(scope, log):
    """Playwright writes no run record; its GitHub reporter names the file and line of each failure."""
    try:
        require(scope is not None and log is not None)
        tracked = scope[2]
        clean = ANSI_RE.sub("", read_bounded_regular(log, 8 * 1024 * 1024).decode("utf-8", errors="strict"))
        found = {(file, int(line)) for file, line in BROWSER_FAILURE_RE.findall(clean) if file in tracked}
        require(len(found) <= 256)
        return [{"file": file, "line": line, "kind": "browser"} for file, line in sorted(found)]
    except Exception:
        return []


def failure_metadata(scope, started, log=None):
    files = failed_test_paths(scope, (started, time.time()))
    locations = failed_test_locations(scope, files, log)
    if not files:
        locations = failed_browser_tests(scope, log)
        files = sorted({row["file"] for row in locations})
    metadata = {"failedTestFiles": files, "failedTestLocations": locations}
    # Keep exact JSON values without allowing tracked filenames to become Actions commands.
    return json.dumps(metadata, ensure_ascii=True, separators=(",", ":")).replace("::", "\\u003a\\u003a").replace("#", "\\u0023").replace("%", "\\u0025")
