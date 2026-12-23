"""The static App update feeds the release writes for the website: no network, a saved release list.

Run: python3 -m unittest qualitylayer/tests/scripts/test_write_app_feeds.py
"""

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[3]
WRITER = ROOT / ".github/scripts/write-app-feeds.py"
spec = importlib.util.spec_from_file_location("write_app_feeds", WRITER)
feeds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(feeds)

REPO = "maxritter/qualitylayer"
PACKAGE_TAILS = ["macos-arm64.dmg", "macos-x64.dmg", "x64-setup.exe", "linux-x64.AppImage", "linux-arm64.AppImage"]


def manifest(version):
    return {"version": version, "notes": f"manifest notes {version}", "pub_date": "2026-12-01T00:00:00Z",
            "platforms": {"darwin-aarch64": {"signature": "sig", "url": f"https://example.invalid/{version}.tar.gz"}}}


def release(version, *, prerelease=None, draft=False, body=None, published="2026-12-01T10:00:00Z", app=True, packages=None):
    """A GitHub release row; app releases carry latest.json and their packages."""
    assets = []
    if app:
        assets.append({"name": "latest.json", "url": f"https://api.github.invalid/assets/{version}/latest.json", "size": 10})
        for tail in PACKAGE_TAILS if packages is None else packages:
            name = f"QualityLayer-{version}-{tail}"
            assets.append({"name": name, "size": 1000, "browser_download_url": f"https://github.com/{REPO}/releases/download/v{version}/{name}"})
    return {"tag_name": "v" + version, "name": "v" + version, "draft": draft,
            "prerelease": ("-" in version) if prerelease is None else prerelease,
            "body": f"Notes for {version}" if body is None else body, "published_at": published, "assets": assets}


class WriteAppFeedsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.out = self.root / "app"
        self.fetched = []
        original = feeds.github

        def fake_github(url, token, accept="application/vnd.github+json"):
            # Only a release's own latest.json asset is fetched; the release list comes from the saved file.
            self.fetched.append(url)
            version = url.split("/assets/")[1].split("/")[0]
            return json.dumps(manifest(version)).encode(), ""

        feeds.github = fake_github
        self.addCleanup(setattr, feeds, "github", original)

    def run_writer(self, rows, *extra):
        saved = self.root / "releases.json"
        saved.write_text(json.dumps(rows))
        argv = ["write-app-feeds.py", "--out", str(self.out), "--releases-json", str(saved), *extra]
        stderr = io.StringIO()
        old = sys.argv
        sys.argv = argv
        try:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(stderr):
                try:
                    code = feeds.main()
                except SystemExit as stop:  # argparse errors
                    code = stop.code
                except (ValueError, OSError, KeyError, StopIteration) as error:  # what the script turns into exit 1
                    code, _ = 1, stderr.write(str(error))
        finally:
            sys.argv = old
        return code, stderr.getvalue()

    def read(self, name):
        return json.loads((self.out / name).read_text())

    def test_stable_feed_skips_prereleases_and_beta_feed_takes_the_newest_by_version(self):
        # Published out of order: a wrong implementation that takes the newest date or sorts tags as text fails.
        rows = [
            release("16.0.0-beta.9", published="2026-12-20T10:00:00Z"),
            release("16.0.0-beta.10", published="2026-12-19T10:00:00Z"),
            release("15.10.0", published="2026-12-01T10:00:00Z"),
            release("15.9.0", published="2026-12-10T10:00:00Z"),
            release("15.11.0-rc.1", prerelease=False),  # a '-' tag is never stable, even when GitHub calls it a release
            release("17.0.0", draft=True),  # drafts are never offered
            release("18.0.0", app=False),  # no latest.json: not an App release
        ]
        code, err = self.run_writer(rows)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read("latest.json")["version"], "15.10.0")
        self.assertEqual(self.read("latest-beta.json")["version"], "16.0.0-beta.10")
        self.assertEqual(self.read("downloads.json")["version"], "15.10.0")

    def test_a_release_after_its_prereleases_wins_the_beta_channel(self):
        code, err = self.run_writer([release("16.0.0-beta.3"), release("16.0.0"), release("15.6.0")])
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read("latest-beta.json")["version"], "16.0.0")
        self.assertEqual(self.read("latest.json")["version"], "16.0.0")

    def test_versions_before_12_never_feed_the_updater(self):
        # Pilot Shell tags carry no App; even with a latest.json they must not be offered as an update.
        code, err = self.run_writer([release("11.9.0"), release("12.99.0")])
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read("latest.json")["version"], "12.99.0")

    def test_feed_notes_are_the_release_body_without_html_comments(self):
        code, err = self.run_writer([release("16.0.0", body="<!-- internal -->\nSoftware factories.\n<!-- x\ny -->")])
        self.assertEqual(code, 0, err)
        latest = self.read("latest.json")
        self.assertEqual(latest["notes"], "Software factories.")
        self.assertEqual(latest["platforms"], manifest("16.0.0")["platforms"])

    def test_downloads_list_present_packages_in_page_order(self):
        rows = [release("16.0.0", packages=["linux-arm64.AppImage", "macos-arm64.dmg", "x64-setup.exe"])]
        code, err = self.run_writer(rows)
        self.assertEqual(code, 0, err)
        downloads = self.read("downloads.json")
        self.assertEqual([p["id"] for p in downloads["packages"]], ["macos-arm64", "windows-x64", "linux-arm64"])
        self.assertEqual(downloads["packages"][0]["url"],
                         f"https://github.com/{REPO}/releases/download/v16.0.0/QualityLayer-16.0.0-macos-arm64.dmg")
        self.assertEqual(downloads["published"], "2026-12-01T00:00:00Z")

    def test_from_version_16_the_manifest_dates_a_release_and_before_it_github_does(self):
        # The licence covers a version by the commit time in the binary, not by the hour it was published.
        code, err = self.run_writer([release("16.0.0"), release("15.6.0"), release("16.1.0", draft=True)])
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read("releases.json")["releases"], {"16.0.0": "2026-12-01T00:00:00Z", "15.6.0": "2026-12-01T10:00:00Z"})
        self.assertEqual(self.read("latest.json")["pub_date"], "2026-12-01T00:00:00Z")
        self.assertEqual(len(self.fetched), len(set(self.fetched)))  # one read per manifest

    def test_a_version_16_release_without_a_date_is_refused(self):
        original = feeds.github
        feeds.github = lambda url, token, accept="": (json.dumps({**manifest("16.0.0"), "pub_date": None}).encode(), "")
        self.addCleanup(setattr, feeds, "github", original)
        code, err = self.run_writer([release("16.0.0")])
        self.assertEqual(code, 1)
        self.assertIn("no release date", err)

    def test_release_notes_come_100_to_a_page_and_stale_pages_go(self):
        self.out.mkdir(parents=True)
        (self.out / "releases-4.json").write_text("{}")  # left from an earlier, longer list
        rows = [release(f"15.{minor}.0", app=minor == 0) for minor in range(205)]
        rows.append(release("11.0.0", app=False))
        rows.append(release("15.999.0", body="<!-- only a comment -->", app=False))  # no notes: left out
        code, err = self.run_writer(rows)
        self.assertEqual(code, 0, err)
        first, second, third = self.read("releases.json"), self.read("releases-2.json"), self.read("releases-3.json")
        self.assertFalse((self.out / "releases-4.json").exists())
        self.assertEqual([len(first["notes"]), len(second["notes"]), len(third["notes"])], [100, 100, 6])
        self.assertEqual([first["nextPage"], second["nextPage"], third["nextPage"]], [2, 3, None])
        self.assertEqual(first["notes"][0]["version"], "15.204.0")  # newest first, by number not text
        self.assertEqual(third["notes"][-1], {"version": "11.0.0", "label": "11.0.0 (Pilot Shell)", "notes": "Notes for 11.0.0"})
        self.assertNotIn("15.999.0", [n["version"] for page in (first, second, third) for n in page["notes"]])
        self.assertEqual(first["releases"]["15.204.0"], "2026-12-01T10:00:00Z")

    def test_a_staged_candidate_replaces_its_listed_tag_and_needs_no_download(self):
        candidate = self.root / "candidate"
        candidate.mkdir()
        (candidate / "latest.json").write_text(json.dumps({**manifest("16.0.0"), "notes": "Staged notes"}))
        (candidate / "QualityLayer-16.0.0-macos-arm64.dmg").write_bytes(b"x" * 7)
        stale = release("16.0.0", body="Old draft notes", draft=True)
        code, err = self.run_writer([release("15.6.0"), stale], "--candidate-dir", str(candidate), "--candidate-version", "16.0.0")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read("latest.json")["version"], "16.0.0")
        self.assertEqual(self.read("latest.json")["notes"], "Staged notes")
        self.assertEqual(self.read("downloads.json")["packages"],
                         [{"id": "macos-arm64", "name": "QualityLayer-16.0.0-macos-arm64.dmg", "size": 7,
                           "url": f"https://github.com/{REPO}/releases/download/v16.0.0/QualityLayer-16.0.0-macos-arm64.dmg"}])
        self.assertNotIn("16.0.0", "".join(self.fetched))  # the candidate's manifest is read from disk

    def test_a_beta_candidate_leaves_the_stable_feed_on_the_last_stable(self):
        candidate = self.root / "candidate"
        candidate.mkdir()
        (candidate / "latest.json").write_text(json.dumps(manifest("16.0.0-beta.2")))
        code, err = self.run_writer([release("15.6.0")], "--candidate-dir", str(candidate), "--candidate-version", "16.0.0-beta.2")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read("latest.json")["version"], "15.6.0")
        self.assertEqual(self.read("latest-beta.json")["version"], "16.0.0-beta.2")

    def test_a_candidate_whose_manifest_names_another_version_is_refused(self):
        candidate = self.root / "candidate"
        candidate.mkdir()
        (candidate / "latest.json").write_text(json.dumps(manifest("15.9.9")))
        code, err = self.run_writer([release("15.6.0")], "--candidate-dir", str(candidate), "--candidate-version", "16.0.0")
        self.assertEqual(code, 1)
        self.assertIn("another version", err)
        self.assertFalse((self.out / "latest.json").exists())

    def test_no_qualifying_release_writes_nothing(self):
        code, err = self.run_writer([release("16.0.0-beta.1"), release("11.0.0")])
        self.assertEqual(code, 1)
        self.assertIn("No published App release", err)
        self.assertFalse(self.out.exists())

    def test_candidate_dir_and_version_go_together(self):
        code, _ = self.run_writer([release("15.6.0")], "--candidate-version", "16.0.0")
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
