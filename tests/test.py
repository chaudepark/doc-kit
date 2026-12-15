#!/usr/bin/env python3
import html
import importlib.machinery
import importlib.util
import io
import json
import os
import pathlib
import plistlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
import unittest.mock

REPO = pathlib.Path(__file__).resolve().parent.parent
os.environ["DOCKIT_BROWSER"] = str(REPO / "tests" / "no-browser-in-tests")
DIST_NAME = json.loads((REPO / "packages" / "cli" / "package.json").read_text(encoding="utf-8"))["name"]


def end_of_quoted_string(text: str, opening_quote_at: int) -> int:
    quote = text[opening_quote_at]
    i = opening_quote_at + 1
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == quote:
            return i + 1
        i += 1
    return len(text)


def end_of_js_comment(text: str, i: int):
    if text.startswith("//", i):
        line_end = text.find("\n", i + 2)
        return len(text) if line_end == -1 else line_end + 1
    if text.startswith("/*", i):
        comment_end = text.find("*/", i + 2)
        return len(text) if comment_end == -1 else comment_end + 2
    return None


def index_of_the_top_level_colon(entry: str) -> int:
    depth = 0
    quote = None
    for idx, ch in enumerate(entry):
        if quote is not None:
            closes_the_quote = ch == quote and (idx == 0 or entry[idx - 1] != "\\")
            quote = None if closes_the_quote else quote
            continue
        if ch in ("'", '"', "`"):
            quote = ch
        elif ch in "({[":
            depth += 1
        elif ch in ")}]":
            depth = max(0, depth - 1)
        elif ch == ":" and depth == 0:
            return idx
    return -1


def record_a_workflow_step_key(steps: list, items_at: int, line: str):
    m = re.fullmatch(r"(\s*)(- )?([\w-]+): ?(.*)", line)
    if not m:
        return None
    indent, dash, key, value = m.groups()
    if dash and len(indent) == items_at:
        steps.append({"name": None, "run": None})
    if len(indent) + len(dash or "") != items_at + 2 or key not in ("name", "run"):
        return None
    if value in ("|", ">"):
        steps[-1][key] = ""
        return items_at + 2
    steps[-1][key] = value.strip()
    return None


def write_an_npm_tarball_holding(path: pathlib.Path, manifest: dict, names):
    with tarfile.open(path, "w:gz") as tf:
        for name in names:
            data = json.dumps(manifest).encode("utf-8") if name == "package/package.json" else b""
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tf.addfile(info, io.BytesIO(data))


def release_jobs() -> dict:
    wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    parts = re.split(r"(?m)^  ([a-z][\w-]*):\n", wf[wf.index("\njobs:\n") :])[1:]
    return dict(zip(parts[::2], parts[1::2]))


def node_test_exists(rel: str, title: str) -> bool:
    path = REPO / rel
    if not path.is_file():
        return False
    source = path.read_text(encoding="utf-8")
    return any(f"{call}({quote}{title}{quote}" in source for call in ("test", "t.test", "describe") for quote in "'`")


class TestVersionConsistency(unittest.TestCase):
    @staticmethod
    def _read_cargo_workspace_version() -> str:
        in_ws_pkg = False
        for line in (REPO / "Cargo.toml").read_text(encoding="utf-8").splitlines():
            st = line.strip()
            if st.startswith("["):
                in_ws_pkg = st == "[workspace.package]"
                continue
            m = re.match(r'^version\s*=\s*"([^"]+)"', st) if in_ws_pkg else None
            if m:
                return m.group(1)
        raise AssertionError("missing [workspace.package].version in Cargo.toml")

    @staticmethod
    def _read_cargo_lock_versions(names: set) -> dict:
        found = {}
        cur_name = None
        for line in (REPO / "Cargo.lock").read_text(encoding="utf-8").splitlines():
            st = line.strip()
            if st == "[[package]]":
                cur_name = None
                continue
            if st.startswith("name = "):
                m = re.match(r'^name\s*=\s*"([^"]+)"', st)
                cur_name = m.group(1) if m else None
                continue
            m = re.match(r'^version\s*=\s*"([^"]+)"', st) if cur_name in names and st.startswith("version = ") else None
            if m:
                found[cur_name] = m.group(1)
        return found

    def test_manifests_and_lockfile_match(self):
        cargo_ver = self._read_cargo_workspace_version()
        self.assertRegex(cargo_ver, r"^\d+\.\d+\.\d+$")

        self.assertFalse(
            (REPO / "packages" / "cli" / "version.py").exists(), "the Python package is retired; packages/cli/package.json is the package"
        )

        plugin_data = json.loads((REPO / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
        self.assertEqual(plugin_data.get("version"), cargo_ver)

        npm_package = json.loads((REPO / "packages" / "cli" / "package.json").read_text(encoding="utf-8"))
        self.assertEqual(npm_package.get("version"), cargo_ver)

        lock_vers = self._read_cargo_lock_versions({"dockit-core", "doc-kit-studio"})
        self.assertEqual(lock_vers, {"dockit-core": cargo_ver, "doc-kit-studio": cargo_ver})

    def test_every_agent_manifest_names_the_npm_package_version_and_release_py_bumps_it_issue_139(self):
        release = TestReleaseAutomation._load_release_script()
        npm_version = json.loads((REPO / "packages" / "cli" / "package.json").read_text(encoding="utf-8"))["version"]
        on_disk = {p.relative_to(REPO).as_posix() for p in (*REPO.glob(".*-plugin/plugin.json"), *REPO.glob("*-extension.json"))}
        self.assertEqual(on_disk, {".claude-plugin/plugin.json", ".cursor-plugin/plugin.json", "gemini-extension.json"})
        self.assertLessEqual(on_disk, set(release.VERSIONED_MANIFESTS), "scripts/release.py bumps every agent manifest")
        for rel in release.VERSIONED_MANIFESTS:
            self.assertEqual(json.loads((REPO / rel).read_text(encoding="utf-8"))["version"], npm_version, rel)

    @staticmethod
    def _agent_manifests() -> dict:
        read = lambda rel: json.loads((REPO / rel).read_text(encoding="utf-8"))  # noqa: E731
        marketplace = read(".claude-plugin/marketplace.json")
        return {
            ".claude-plugin/plugin.json": read(".claude-plugin/plugin.json"),
            ".cursor-plugin/plugin.json": read(".cursor-plugin/plugin.json"),
            "gemini-extension.json": read("gemini-extension.json"),
            ".claude-plugin/marketplace.json plugins[0]": {**marketplace["plugins"][0], "marketplace": marketplace["name"]},
        }

    @staticmethod
    def _skill_name() -> str:
        skill_md = (REPO / "skills" / "doc-kit" / "SKILL.md").read_text(encoding="utf-8")
        return re.search(r"(?m)^name: (\S+)$", skill_md.split("\n---\n", 1)[0]).group(1)

    def test_every_agent_manifest_names_the_same_plugin_description_and_skill_folder_issue_139(self):
        manifests = self._agent_manifests()
        versioned = {rel: m for rel, m in manifests.items() if "marketplace" not in m}
        self.assertEqual(len({m["version"] for m in versioned.values()}), 1, versioned)
        self.assertNotIn("version", manifests[".claude-plugin/marketplace.json plugins[0]"], "plugin.json alone holds the version")
        self.assertEqual({m["name"] for m in manifests.values()}, {self._skill_name()})
        self.assertEqual(len({m["description"] for m in manifests.values()}), 1, {rel: m["description"] for rel, m in manifests.items()})
        skill_dirs = {p.parent.relative_to(REPO).as_posix() for p in REPO.glob("skills/*/SKILL.md")}
        self.assertEqual(skill_dirs, {f"skills/{self._skill_name()}"})
        for rel, manifest in manifests.items():
            self.assertNotIn("skills", manifest, f"{rel}: every agent finds the skill in skills/ by default")
        cursor = manifests[".cursor-plugin/plugin.json"]
        self.assertLessEqual(set(cursor), {"name", "version", "description", "author", "license", "repository", "homepage", "keywords"})
        self.assertEqual(set(cursor["author"]), {"name"}, "Cursor's schema allows only name and email for the author")
        self.assertRegex(manifests["gemini-extension.json"]["name"], r"^[a-z0-9-]+$")

    def test_the_readme_install_lines_name_what_the_manifests_say_issue_139(self):
        manifests = self._agent_manifests()
        entry = manifests[".claude-plugin/marketplace.json plugins[0]"]
        repo = re.fullmatch(r"https://github\.com/([\w.-]+/[\w.-]+?)\.git", entry["source"]["url"]).group(1)
        plugin_id = f"{entry['name']}@{entry['marketplace']}"
        expected = (
            f"claude plugin marketplace add {repo}",
            f"claude plugin install {plugin_id}",
            f"codex plugin marketplace add {repo}",
            f"codex plugin add {plugin_id}",
            f"copilot plugin marketplace add {repo}",
            f"copilot plugin install {plugin_id}",
            f"gemini extensions install https://github.com/{repo}`",
            f"gh skill install {repo} {self._skill_name()} --agent",
        )
        for readme in ("README.md", "README.ja.md"):
            text = (REPO / readme).read_text(encoding="utf-8")
            for line in expected:
                self.assertIn(line, text, readme)
            listed = re.findall(r"(?m)^\| [^|]+ \| `(\w+) ", text[text.index("claude plugin install") :])
            self.assertEqual(listed[:4], ["codex", "copilot", "gemini", "gh"], f"{readme} has one row per agent")

    def test_tauri_conf_omits_version_and_bundle_script_reads_workspace(self):
        tauri_conf = json.loads((REPO / "apps" / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        self.assertNotIn("version", tauri_conf)

        bundle_path = REPO / "scripts" / "bundle-macos-app.py"
        spec = importlib.util.spec_from_file_location("bundle_macos_app", str(bundle_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        self.assertEqual(mod.read_workspace_version(), self._read_cargo_workspace_version())


class TestDesktopBundleMetadata(unittest.TestCase):
    @staticmethod
    def _load_bundle_script():
        bundle_path = REPO / "scripts" / "bundle-macos-app.py"
        spec = importlib.util.spec_from_file_location("bundle_macos_app_meta", str(bundle_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_bundle_script_reads_tauri_conf_and_checks_host_path(self):
        mod = self._load_bundle_script()
        tauri_conf = mod.read_tauri_config()
        version = mod.read_workspace_version()
        with (REPO / "apps" / "desktop" / "src-tauri" / "Info.plist").open("rb") as f:
            base_plist = plistlib.load(f)

        merged = mod.build_info_plist(base_plist, tauri_conf, version)
        self.assertEqual(merged["CFBundleName"], tauri_conf["productName"])
        self.assertEqual(merged["CFBundleDisplayName"], tauri_conf["productName"])
        self.assertEqual(merged["CFBundleIdentifier"], tauri_conf["identifier"])
        self.assertEqual(merged["CFBundleVersion"], version)
        self.assertEqual(merged["CFBundleShortVersionString"], version)
        self.assertEqual(
            merged["LSMinimumSystemVersion"],
            tauri_conf["bundle"]["macOS"]["minimumSystemVersion"],
        )

        with tempfile.TemporaryDirectory() as td:
            clean_bin = pathlib.Path(td) / "clean"
            clean_bin.write_bytes(b"\x00binary-without-host-path\x00")
            mod.verify_no_host_path_embedded(clean_bin, REPO)

            dirty_bin = pathlib.Path(td) / "dirty"
            dirty_bin.write_bytes(b"\x00" + str(REPO.resolve()).encode("utf-8") + b"\x00")
            with self.assertRaises(SystemExit):
                mod.verify_no_host_path_embedded(dirty_bin, REPO)

    def test_info_plist_matches_tauri_file_associations_and_retains_folder(self):
        tauri_conf = json.loads((REPO / "apps" / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        with (REPO / "apps" / "desktop" / "src-tauri" / "Info.plist").open("rb") as f:
            plist = plistlib.load(f)

        doc_types = plist.get("CFBundleDocumentTypes", [])
        by_name = {entry.get("CFBundleTypeName"): entry for entry in doc_types}
        self.assertIn("Folder", by_name)
        self.assertIn("public.folder", by_name["Folder"].get("LSItemContentTypes", []))

        for assoc in tauri_conf["bundle"]["fileAssociations"]:
            name = assoc["name"]
            self.assertIn(name, by_name, f"Info.plist missing CFBundleDocumentTypes entry for {name}")
            entry = by_name[name]
            self.assertEqual(entry.get("CFBundleTypeRole"), assoc["role"])
            self.assertEqual(entry.get("LSHandlerRank"), assoc["rank"])
            self.assertEqual(entry.get("CFBundleTypeExtensions"), assoc["ext"])
            self.assertEqual(entry.get("LSItemContentTypes"), assoc["contentTypes"])

    def test_makefile_app_target_uses_custom_protocol(self):
        mk = (REPO / "Makefile").read_text(encoding="utf-8")
        m = re.search(r"^app:.*(?:\n\t.*)+", mk, re.M)
        self.assertIsNotNone(m)
        self.assertIn("--features tauri/custom-protocol", m.group(0))

    def test_tauri_bundle_targets_and_adhoc_signing(self):
        tauri_conf = json.loads((REPO / "apps" / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        bundle = tauri_conf["bundle"]
        self.assertEqual(bundle.get("targets"), ["dmg", "nsis", "deb", "rpm"])
        self.assertEqual(
            bundle.get("macOS", {}).get("signingIdentity"),
            "-",
            "intentional tripwire: update this assertion and the docs when switching from ad-hoc signing to Developer ID",
        )

    def test_collect_release_assets_sanitizes_names_and_checks_host_path(self):
        script_path = REPO / "scripts" / "collect-release-assets.py"
        spec = importlib.util.spec_from_file_location("collect_release_assets", str(script_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        self.assertEqual(
            mod.sanitize_asset_name("doc-kit Studio_0.9.0_aarch64.dmg"),
            "doc-kit-studio_0.9.0_aarch64.dmg",
        )
        self.assertEqual(
            mod.sanitize_asset_name("doc-kit Studio_0.9.0_x64-setup.exe"),
            "doc-kit-studio_0.9.0_x64-setup.exe",
        )

        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            bundle_root = root / "target" / "release" / "bundle"
            (bundle_root / "dmg").mkdir(parents=True)
            (bundle_root / "dmg" / "doc-kit Studio_0.9.0_aarch64.dmg").write_bytes(b"dmg-payload")
            out_dir = root / "out"
            collected = mod.collect_bundles(bundle_root, ["dmg"], out_dir)
            self.assertEqual([p.name for p in collected], ["doc-kit-studio_0.9.0_aarch64.dmg"])
            self.assertEqual(collected[0].read_bytes(), b"dmg-payload")

            clean_bin = root / "clean-bin"
            clean_bin.write_bytes(b"\x00safe-release-binary\x00")
            mod.verify_no_host_path_embedded(clean_bin, root)

            dirty_bin = root / "dirty-bin"
            dirty_bin.write_bytes(b"\x00" + str(root.resolve()).encode("utf-8") + b"\x00")
            with self.assertRaises(SystemExit):
                mod.verify_no_host_path_embedded(dirty_bin, root)

    def test_desktop_tauri_security_csp_and_bundle_assets(self):
        tauri_cfg = REPO / "apps" / "desktop" / "src-tauri" / "tauri.conf.json"
        self.assertTrue(tauri_cfg.exists())
        cfg_text = tauri_cfg.read_text(encoding="utf-8")
        self.assertIn("doc-kit Studio", cfg_text)
        self.assertIn("default-src 'none'", cfg_text)
        self.assertIn("connect-src ipc: http://ipc.localhost", cfg_text)
        cfg_obj = json.loads(cfg_text)
        sec_cfg = cfg_obj["app"]["security"]
        self.assertEqual(sec_cfg.get("dangerousDisableAssetCspModification"), ["style-src"])
        csp_directives = {part.strip().split()[0]: part.strip().split()[1:] for part in sec_cfg["csp"].split(";") if part.strip()}
        self.assertEqual(csp_directives.get("frame-src"), ["'none'"])
        script_src = csp_directives.get("script-src", [])
        for forbidden in ("'unsafe-eval'", "http:", "https:", "*"):
            self.assertNotIn(forbidden, script_src)
        lib_rs = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        self.assertIn(".on_navigation(", lib_rs)
        self.assertIn("is_allowed_webview_navigation(", lib_rs)
        info_plist = REPO / "apps" / "desktop" / "src-tauri" / "Info.plist"
        self.assertTrue(info_plist.exists())
        self.assertIn("public.folder", info_plist.read_text(encoding="utf-8"))
        for ico in ("32x32.png", "128x128.png", "128x128@2x.png", "icon.ico", "icon.icns"):
            self.assertTrue((REPO / "apps" / "desktop" / "src-tauri" / "icons" / ico).exists(), f"missing desktop icon {ico}")


class TestReleaseAutomation(unittest.TestCase):
    def setUp(self):
        self._saved_git_env = {k: os.environ.pop(k) for k in list(os.environ) if k.startswith("GIT_")}

    def tearDown(self):
        for k in list(os.environ):
            if k.startswith("GIT_"):
                os.environ.pop(k, None)
        os.environ.update(self._saved_git_env)

    @staticmethod
    def _load_release_script():
        script_path = REPO / "scripts" / "release.py"
        spec = importlib.util.spec_from_file_location("release_script_mod", str(script_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_version_validation_and_changelog(self):
        mod = self._load_release_script()
        self.assertEqual(mod.validate_version("1.0.0"), (1, 0, 0))
        for bad in ("v1.0.0", "1.0", "1.0.0-beta.1", "abc"):
            with self.assertRaises(ValueError):
                mod.validate_version(bad)

        self.assertFalse(hasattr(mod, "update_pyproject_text"), "pyproject.toml carries no release version any more")

        sec = mod.build_changelog_section(
            "1.0.0",
            "2026-12-07",
            [
                ("abc1234", "feat(studio): add new widget"),
                ("def5678", "fix(core): prevent crash"),
                ("9990001", "feat!: drop legacy format"),
            ],
        )
        self.assertIn("## [1.0.0] - 2026-12-07", sec)
        self.assertIn("### Breaking Changes", sec)
        self.assertIn("### Features", sec)
        self.assertIn("### Fixes", sec)

        existing = "# Changelog\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n"
        merged = mod.prepend_changelog(existing, sec, "1.0.0")
        self.assertLess(merged.index("## [1.0.0]"), merged.index("## [0.9.0]"))
        with self.assertRaises(ValueError):
            mod.prepend_changelog(merged, sec, "1.0.0")

    def test_a_hand_written_intro_leads_the_release_notes(self):
        mod = self._load_release_script()
        commits = [("abc1234", "feat(cli): add a menu")]
        intro = "First public release.\n\n### Highlights\n- one\n"
        sec = mod.build_changelog_section("1.0.0", "2026-12-09", commits, intro=intro)
        self.assertTrue(sec.startswith("## [1.0.0] - 2026-12-09\n\nFirst public release.\n\n### Highlights\n- one\n\n### Features\n"), sec)
        self.assertEqual(
            mod.build_changelog_section("1.0.0", "2026-12-09", commits),
            mod.build_changelog_section("1.0.0", "2026-12-09", commits, intro="  \n"),
        )
        with tempfile.TemporaryDirectory() as td:
            repo = pathlib.Path(td)
            self.assertEqual(mod.read_release_intro(repo, "1.0.0"), "")
            notes_dir = repo / "docs" / "release-notes"
            notes_dir.mkdir(parents=True)
            (notes_dir / "1.0.0.md").write_text(intro, encoding="utf-8")
            self.assertEqual(mod.read_release_intro(repo, "1.0.0"), intro)
            self.assertEqual(mod.read_release_intro(repo, "1.0.1"), "")

    def test_promote_stable_fast_forwards_stable_to_a_release_tag_and_never_back(self):
        mod = self._load_release_script()
        os.environ.update(
            GIT_AUTHOR_NAME="t",
            GIT_AUTHOR_EMAIL="t@t",
            GIT_COMMITTER_NAME="t",
            GIT_COMMITTER_EMAIL="t@t",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_SYSTEM=os.devnull,
        )
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            sh = lambda line, cwd=root: subprocess.run(["sh", "-c", line], cwd=cwd, capture_output=True, text=True, check=True)  # noqa: E731
            sh("git init -q --bare -b main remote.git && git init -q -b main work")
            work = root / "work"
            sh("git remote add origin ../remote.git && git commit -q --allow-empty -m 'chore: start'", work)
            sh("git tag -a v0.9.0 -m v0.9.0 && git push -q origin main HEAD:refs/heads/stable", work)
            sh("git commit -q --allow-empty -m 'feat: more' && git tag -a v1.0.0 -m v1.0.0", work)
            mod.promote_stable(work, "1.0.0")
            remote_stable = sh("git rev-parse stable", root / "remote.git").stdout
            self.assertEqual(remote_stable, sh("git rev-parse 'v1.0.0^{commit}'", work).stdout)
            with self.assertRaises(subprocess.CalledProcessError, msg="stable never moves back to an older release"):
                mod.promote_stable(work, "0.9.0")
            with self.assertRaises(ValueError, msg="only a tag that exists can be promoted"):
                mod.promote_stable(work, "1.0.1")
            with self.assertRaises(ValueError, msg="a prerelease never reaches stable"):
                mod.promote_stable(work, "1.1.0-rc.1")
        self.assertRegex(
            (REPO / "Makefile").read_text(encoding="utf-8"),
            r'(?m)^promote-stable:.*## .*\n(?:\t.*\n)*\t\$\(PYTHON\) scripts/release\.py "\$\(V\)" --promote-stable$',
        )

    def test_a_release_has_content_and_its_notes_come_from_the_changelog(self):
        mod = self._load_release_script()
        with self.assertRaises(ValueError, msg="a tag with no commit since the last one releases nothing"):
            mod.build_changelog_section("1.0.1", "2026-12-09", [])
        changelog = (
            "# Changelog\n\n## [1.1.0] - 2026-12-10\n\n### Breaking Changes\n- **cli**: drop x (`abc`)\n\n### Fixes\n- y (`def`)\n\n"
            "## [1.0.0] - 2026-12-09\n\n### Features\n- z (`123`)\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n"
        )
        notes = mod.changelog_notes(changelog, "1.1.0")
        self.assertTrue(notes.startswith("### Breaking Changes\n- **cli**: drop x"), notes)
        self.assertIn("### Fixes\n- y", notes)
        self.assertNotIn("## [", notes)
        self.assertNotIn("z (`123`)", notes)
        with self.assertRaises(ValueError):
            mod.changelog_notes(changelog, "2.0.0")
        with self.assertRaises(ValueError, msg="a section without a single entry is not release notes"):
            mod.changelog_notes(changelog, "0.9.0")
        cli = [sys.executable, str(REPO / "scripts" / "release.py")]
        r = subprocess.run([*cli, "0.9.0", "--notes"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertRegex(r.stdout, r"(?m)^- \S")
        self.assertNotIn("## [0.9.0]", r.stdout)
        r = subprocess.run([*cli, "9.9.9", "--notes"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 1)
        self.assertIn("no section for [9.9.9]", r.stderr)

    def test_release_workflow_never_re_releases_a_tag_and_ships_the_smoke_tested_npm_tarball(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        verify = wf[wf.index("\n  verify:") : wf.index("\n  build-npm:")]
        self.assertIn('scripts/release.py "${TAG_NAME#v}" --notes', verify, "a tag without CHANGELOG entries fails before any build")
        draft = wf[wf.index("\n  publish-draft:") : wf.index("\n  verify-published-release:")]
        self.assertIn("actions/checkout@", draft)
        self.assertIn("--notes-file", draft)
        self.assertNotIn("--generate-notes", draft, "release notes are the CHANGELOG section, written by people")
        self.assertIn("isDraft", draft)
        self.assertIn("already published", draft, "a published tag is never released again; fixes take a new tag")
        build = wf[wf.index("\n  build-npm:") : wf.index("\n  build-desktop:")]
        self.assertIn("make smoke-installed DIST_DIR=dist", build, "the release ships the tarball the smoke test installed and ran")
        self.assertIn("path: dist/*.tgz", build)
        self.assertIn("needs: [build-npm, build-desktop]", draft)
        self.assertNotRegex(wf, r"(?i)pypi|pnpm publish", "PyPI publishing stopped; the CLI is published to npm only")
        self.assertEqual([job for job, body in release_jobs().items() if re.search(r"\bnpm (?:stage )?publish\b", body)], ["publish-npm"])

    def test_publish_npm_installs_nothing_and_stages_only_the_checksummed_tarball_issue_135(self):
        jobs = release_jobs()
        verify, publish = jobs["verify-published-release"], jobs["publish-npm"]
        self.assertLess(
            verify.index("gh attestation verify"),
            verify.index("name: verified-npm-dist"),
            "only a tarball whose provenance verified is handed on",
        )
        head = publish[: publish.index("    steps:")]
        self.assertIn("needs: [verify-published-release]", head)
        self.assertIn("environment: npm", head, "the npm environment waits for the maintainer and is what the trusted publisher matches")
        self.assertIn("    permissions:\n      contents: read\n      id-token: write\n", head)
        self.assertIn("name: verified-npm-dist", publish, "the job publishes the tarball verify-published-release checked")
        self.assertNotRegex(publish, r"actions/(?:checkout|cache)@", "the publish job reads no repository code and restores no cache")
        self.assertNotRegex(
            publish, r"(?m)^\s*(?:cache|cache-dependency-path|registry-url):", "setup-node restores no cache and writes no .npmrc"
        )
        self.assertIn("package-manager-cache: false", publish, "setup-node's automatic package cache stays off")
        self.assertNotRegex(
            publish,
            r"\b(?:npm (?:ci|install|i|add|run|run-script|exec|rebuild|pack|test|start|link)|pnpm|yarn|npx|corepack|make)\b",
            "nothing in the publish job installs a package or runs a lifecycle script",
        )
        self.assertNotRegex(publish, r"\bnpm publish\b", "CI only stages: the maintainer makes a version live on npmjs.com with 2FA")
        publishes = re.findall(r"(?m)^\s*run: (npm stage publish [^\n]+)$", publish)
        self.assertEqual(len(publishes), 1, publish)
        for flag in ("--ignore-scripts", "--provenance", "--access public"):
            self.assertIn(flag, publishes[0])
        self.assertIn('"./doc-kit-studio-${TAG_NAME#v}.tgz"', publishes[0], "the tarball published is the one named by the release tag")
        self.assertLess(
            publish.index("sha256sum -c"), publish.index("npm stage publish"), "the checksum is checked before anything is staged"
        )
        self.assertLess(
            publish.index('"$(npm --version)"'), publish.index("npm stage publish"), "npm 11.15.0 or later is checked before staging"
        )
        self.assertIn("SHA256SUMS.txt", publish)
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        self.assertEqual(
            set(re.findall(r"secrets\.(\w+)", wf)), {"GITHUB_TOKEN"}, "trusted publishing needs no npm token, so none is stored"
        )

    def test_smoke_npm_waits_for_the_maintainers_approval_then_installs_the_version_and_runs_it_issue_135(self):
        smoke = release_jobs()["smoke-npm"]
        self.assertIn("needs: [publish-npm]", smoke)
        self.assertIn("timeout-minutes: 75", smoke, "the wait has a limit")
        wait = smoke[smoke.index("for i in $(seq 1 120); do") : smoke.index("npm install ")]
        self.assertIn('npm view "doc-kit-studio@${VERSION}" version --prefer-online', wait, "a staged version is not served until approved")
        self.assertIn("sleep 30", wait)
        self.assertIn("npm stage approve", wait, "a timeout says how to approve and rerun")
        self.assertIn("    permissions:\n      contents: read\n    steps:", smoke)
        install = re.search(r"(?m)^\s*(npm install [^\n]+)$", smoke).group(1)
        for part in ("--global --prefix", "--ignore-scripts", '"doc-kit-studio@${VERSION}"'):
            self.assertIn(part, install)
        self.assertIn("for i in 1 2 3 4 5 6 7 8 9 10; do", smoke, "the registry may take a while to serve a new version")
        self.assertIn("sleep 30", smoke)
        for command in (
            'test "$(dockit --version)" = "dockit ${VERSION}"',
            "dockit html smoke.md -o smoke.html",
            "dockit check smoke.html",
        ):
            self.assertIn(command, smoke)
        self.assertIn("dist.attestations.provenance.predicateType", smoke, "the published version carries npm provenance")
        self.assertIn("https://slsa.dev/provenance/v1", smoke)
        self.assertIn(
            'grep -F "  doc-kit-studio-${VERSION}.tgz" SHA256SUMS.txt | sha256sum -c -', smoke, "the registry serves the released bytes"
        )

    def test_the_package_name_is_written_once(self):
        self.assertEqual(DIST_NAME, "doc-kit-studio", "the npm name follows the PyPI name: doc-kit reads as the unrelated dockit")
        self.assertIn(f'PACKAGE_NAME = "{DIST_NAME}"', (REPO / "scripts" / "smoke-installed.py").read_text(encoding="utf-8"))

    def test_release_dry_run_rollback_on_ci_failure_and_success(self):
        mod = self._load_release_script()
        with tempfile.TemporaryDirectory() as td:
            dst = pathlib.Path(td) / "repo"
            dst.mkdir()
            for rel in mod.RELEASE_FILES:
                src = REPO / rel
                out = dst / rel
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(src.read_bytes())

            subprocess.run(["git", "init", "-q", "-b", "main"], cwd=dst, check=True)
            subprocess.run(["git", "config", "user.email", "t@t"], cwd=dst, check=True)
            subprocess.run(["git", "config", "user.name", "t"], cwd=dst, check=True)
            subprocess.run(["git", "config", "commit.gpgsign", "false"], cwd=dst, check=True)
            subprocess.run(["git", "config", "tag.gpgsign", "false"], cwd=dst, check=True)
            subprocess.run(["git", "add", "."], cwd=dst, check=True)
            subprocess.run(["git", "commit", "-q", "-m", "feat(core): initial commit"], cwd=dst, check=True)

            before_bytes = {rel: (dst / rel).read_bytes() for rel in mod.RELEASE_FILES}

            def fake_refresh_lock(repo_dir: pathlib.Path) -> None:
                lock = repo_dir / "Cargo.lock"
                lock.write_text(lock.read_text(encoding="utf-8") + "\n# lock-refreshed\n", encoding="utf-8")

            for downgrade_or_same_version in ("0.1.0", "0.9.0"):
                self.assertRaises(
                    ValueError, mod.run_release, dst, downgrade_or_same_version, dry_run=True, skip_fetch=True, date_str="2026-12-07"
                )
            with self.assertRaises(ValueError, msg="an invalid --since revision is refused"):
                mod.run_release(dst, "1.0.0", dry_run=True, skip_fetch=True, since_rev="nosuchrev", date_str="2026-12-07")

            mod.run_release(dst, "1.0.0", dry_run=True, skip_fetch=True, date_str="2026-12-07")
            for rel, data in before_bytes.items():
                self.assertEqual((dst / rel).read_bytes(), data, f"--dry-run with no prior tag modified {rel}")
            self.assertEqual(subprocess.check_output(["git", "tag"], cwd=dst, text=True).strip(), "")

            (dst / "Makefile").write_text("ci:\n\texit 1\n", encoding="utf-8")
            subprocess.run(["git", "add", "Makefile"], cwd=dst, check=True)
            subprocess.run(["git", "commit", "-q", "-m", "chore: failing ci"], cwd=dst, check=True)
            head_before = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=dst, text=True).strip()

            with (
                unittest.mock.patch.object(mod, "refresh_cargo_lock", side_effect=fake_refresh_lock),
                self.assertRaises(subprocess.CalledProcessError),
            ):
                mod.run_release(dst, "1.0.0", skip_fetch=True, date_str="2026-12-07")
            for rel, data in before_bytes.items():
                self.assertEqual((dst / rel).read_bytes(), data, f"{rel} was not restored on CI failure")
            self.assertEqual(subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=dst, text=True).strip(), head_before)
            self.assertEqual(subprocess.check_output(["git", "tag"], cwd=dst, text=True).strip(), "")
            self.assertEqual(subprocess.check_output(["git", "status", "--porcelain"], cwd=dst, text=True).strip(), "")

            bumped_from = mod.manifest_versions(dst)["packages/cli/package.json"]
            index_of_an_outer_pre_commit_hook = pathlib.Path(td) / "outer-git-index"
            with (
                unittest.mock.patch.object(mod, "refresh_cargo_lock", side_effect=fake_refresh_lock),
                unittest.mock.patch.dict(os.environ, {"GIT_INDEX_FILE": str(index_of_an_outer_pre_commit_hook)}),
            ):
                mod.run_release(dst, "1.0.0", skip_fetch=True, skip_ci=True, date_str="2026-12-07")
            self.assertFalse(index_of_an_outer_pre_commit_hook.exists(), "release.py must not write to outer GIT_INDEX_FILE")
            self.assertIn('version = "1.0.0"', (dst / "Cargo.toml").read_text(encoding="utf-8"))
            self.assertIn("# lock-refreshed", (dst / "Cargo.lock").read_text(encoding="utf-8"))
            bumped = mod.manifest_versions(dst)
            self.assertEqual(set(mod.VERSIONED_MANIFESTS) - set(mod.RELEASE_FILES), set(), "a release commits every manifest it bumps")
            self.assertEqual(
                {rel: bumped[rel] for rel in ("Cargo.toml", *mod.VERSIONED_MANIFESTS)},
                dict.fromkeys(("Cargo.toml", *mod.VERSIONED_MANIFESTS), "1.0.0"),
            )
            for rel in (".claude-plugin/plugin.json", ".cursor-plugin/plugin.json", "gemini-extension.json"):
                self.assertEqual(
                    (dst / rel).read_text(encoding="utf-8"),
                    (REPO / rel).read_text(encoding="utf-8").replace(f'"version": "{bumped_from}"', '"version": "1.0.0"'),
                    f"only the version of {rel} changes",
                )
            self.assertFalse(
                any("pyproject" in rel or "uv.lock" in rel for rel in bumped), "the dev-tools pyproject.toml carries no release version"
            )
            self.assertEqual(json.loads((dst / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"], "1.0.0")
            npm_package = (dst / "packages" / "cli" / "package.json").read_text(encoding="utf-8")
            self.assertEqual(json.loads(npm_package)["version"], "1.0.0")
            self.assertEqual(
                npm_package,
                (REPO / "packages" / "cli" / "package.json")
                .read_text(encoding="utf-8")
                .replace(
                    f'"version": "{mod.read_section_version((REPO / "Cargo.toml").read_text(encoding="utf-8"), "[workspace.package]")}"',
                    '"version": "1.0.0"',
                ),
                "only the version changes",
            )
            self.assertIn("## [1.0.0] - 2026-12-07", (dst / "CHANGELOG.md").read_text(encoding="utf-8"))
            self.assertEqual(subprocess.check_output(["git", "tag"], cwd=dst, text=True).strip(), "v1.0.0")
            self.assertEqual(
                subprocess.check_output(["git", "log", "-1", "--pretty=%s"], cwd=dst, text=True).strip(),
                "chore(release): v1.0.0",
            )

    def test_check_tag_holds_the_manifests_to_the_tag_and_the_tag_to_main(self):
        mod = self._load_release_script()
        with tempfile.TemporaryDirectory() as td:
            dst = pathlib.Path(td) / "repo"
            for rel in ("Cargo.toml", "Cargo.lock", *mod.VERSIONED_MANIFESTS):
                (dst / rel).parent.mkdir(parents=True, exist_ok=True)
                (dst / rel).write_bytes((REPO / rel).read_bytes())
            version = mod.read_section_version((dst / "Cargo.toml").read_text(encoding="utf-8"), "[workspace.package]")
            for args in (["init", "-q", "-b", "main"], ["add", "."], ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "chore: start"]):
                subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *args], cwd=dst, check=True)
            self.assertEqual(mod.check_tag(dst, version, skip_fetch=True), ["HEAD is not on origin/main"])
            subprocess.run(["git", "update-ref", "refs/remotes/origin/main", "HEAD"], cwd=dst, check=True)
            self.assertEqual(mod.check_tag(dst, version, skip_fetch=True), [])
            problems = mod.check_tag(dst, "9.9.9", skip_fetch=True)
            self.assertEqual(len(problems), 7, problems)
            for label in (
                "Cargo.toml",
                ".claude-plugin/plugin.json",
                ".cursor-plugin/plugin.json",
                "gemini-extension.json",
                "packages/cli/package.json",
                "Cargo.lock (dockit-core)",
                "Cargo.lock (doc-kit-studio)",
            ):
                self.assertIn(label, "\n".join(problems))
        r = subprocess.run(
            [sys.executable, str(REPO / "scripts" / "release.py"), "9.9.9", "--check-tag", "--skip-fetch"], capture_output=True, text=True
        )
        self.assertEqual(r.returncode, 1)
        self.assertIn("packages/cli/package.json", r.stderr)
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertIn('scripts/release.py "$(V)" --check-tag', make)
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        verify = wf[wf.index("\n  verify:") : wf.index("\n  build-npm:")]
        self.assertIn('make check-release-tag V="${TAG_NAME#v}"', verify)

    def test_publishing_a_release_checks_its_tag_in_a_checkout_of_that_tag(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        job = wf[wf.index("\n  verify-published-release:") :]
        step = job[job.index("- name: Verify published tag is on main") :]
        script = step[step.index("run: |\n") + len("run: |\n") :].split("\n\n")[0]
        script = "\n".join(line[10:] for line in script.splitlines())
        env = {
            **os.environ,
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_EDITOR": "false",
            "GIT_AUTHOR_NAME": "t",
            "GIT_AUTHOR_EMAIL": "t@example.invalid",
            "GIT_COMMITTER_NAME": "t",
            "GIT_COMMITTER_EMAIL": "t@example.invalid",
        }

        def git(cwd, *args):
            return subprocess.run(["git", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout.strip()

        def verify(work, tag, sha):
            return subprocess.run(
                ["bash", "-e", "-c", script],
                cwd=work,
                env={**env, "TAG_NAME": tag, "GITHUB_SHA": sha},
                capture_output=True,
                text=True,
                timeout=60,
            )

        def clone_with_lightweight_tags_as_actions_checkout_v4_left_a_release_event(td, origin, work, on_main, off_main):
            git(td, "clone", "-q", "--no-tags", str(origin), str(work))
            git(work, "fetch", "-q", "--no-tags", "origin", "side")
            git(work, "tag", "v9.9.9", on_main)
            git(work, "tag", "v9.9.8", off_main)

        def fetch_annotated_tags_as_actions_checkout_v7_leaves_a_release_event(td, origin, work, on_main, off_main):
            git(td, "init", "-q", str(work))
            git(work, "remote", "add", "origin", str(origin))
            git(work, "fetch", "-q", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*", "+refs/tags/*:refs/tags/*")

        with tempfile.TemporaryDirectory() as td:
            origin = pathlib.Path(td, "origin")
            git(td, "init", "-q", "-b", "main", str(origin))
            git(origin, "commit", "-q", "--allow-empty", "-m", "chore(release): v9.9.9")
            git(origin, "tag", "-a", "v9.9.9", "-m", "v9.9.9")
            on_main = git(origin, "rev-parse", "HEAD")
            git(origin, "checkout", "-q", "-b", "side")
            git(origin, "commit", "-q", "--allow-empty", "-m", "off main")
            git(origin, "tag", "-a", "v9.9.8", "-m", "v9.9.8")
            off_main = git(origin, "rev-parse", "HEAD")
            checkout_shapes = (
                clone_with_lightweight_tags_as_actions_checkout_v4_left_a_release_event,
                fetch_annotated_tags_as_actions_checkout_v7_leaves_a_release_event,
            )
            for shape in checkout_shapes:
                work = pathlib.Path(td, shape.__name__)
                shape(td, origin, work, on_main, off_main)
                r = verify(work, "v9.9.9", on_main)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertNotEqual(verify(work, "v9.9.8", off_main).returncode, 0, "a tag off main must not publish")

    def test_release_workflow_gates_publishing_and_skill_dir(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        self.assertNotIn("--clobber", wf)
        self.assertIn("types: [published]", wf)
        self.assertIn("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')", wf)
        self.assertNotRegex(wf, r"ENABLE_\w*PUBLISH", "a variable that silently skips publishing hides why nothing was published")
        verify = wf[wf.index("\n  verify-published-release:") :]
        self.assertIn("gh attestation verify", verify)
        self.assertIn("sha256sum -c", verify)
        self.assertIn("*.tgz", verify, "the published release's npm tarball is checked against its checksum and provenance")
        self.assertFalse((REPO / ".github" / "workflows" / "release-desktop.yml").exists())
        skill_md = (REPO / "skills" / "doc-kit" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("${CLAUDE_SKILL_DIR}/scripts/dockit", skill_md)
        self.assertNotIn("python3 scripts/dockit", skill_md)
        sentences = re.split(r"(?<=\.)\s+", skill_md[skill_md.index("## Commands") :])
        launcher = next(s for s in sentences if "${CLAUDE_SKILL_DIR}" in s)
        self.assertTrue(launcher.startswith("In Claude Code"), f"other agents have no CLAUDE_SKILL_DIR: {launcher!r}")
        self.assertLess(skill_md.index("npx -y doc-kit-studio"), skill_md.index("${CLAUDE_SKILL_DIR}"), "npx is the fallback everywhere")
        marketplace = json.loads((REPO / ".claude-plugin" / "marketplace.json").read_text(encoding="utf-8"))
        plugins = marketplace.get("plugins", [])
        self.assertEqual(len(plugins), 1)
        self.assertEqual(
            plugins[0].get("source"),
            {"source": "url", "url": "https://github.com/chaudepark/doc-kit.git", "ref": "stable"},
            "Codex skips a github source; Claude Code, Codex and Copilot CLI all read a url source",
        )


class TestWebsite(unittest.TestCase):
    def test_the_website_prompt_is_the_readme_prompt(self):
        readme = (REPO / "README.md").read_text(encoding="utf-8")
        prompt = re.search(r"```text\n(.*?)\n```", readme, re.S).group(1)
        site = (REPO / "apps" / "web" / "index.html").read_text(encoding="utf-8")
        shown = re.search(r'<pre id="ai-prompt">(.*?)</pre>', site, re.S).group(1)
        self.assertEqual(html.unescape(shown), prompt, "the site copies the README's agent prompt; change both together")

    def test_the_readme_links_only_to_pages_the_site_builds(self):
        mk = (REPO / "Makefile").read_text(encoding="utf-8")
        site = re.search(r"^site:.*(?:\n\t.*)+", mk, re.M).group(0)
        for readme in ("README.md", "README.ja.md"):
            for page in re.findall(r"https://doc-kit\.app/([^)\s]*)", (REPO / readme).read_text(encoding="utf-8")):
                self.assertIn(f"_site/{page}", site, f"{readme} links to doc-kit.app/{page}, which make site does not build")


class TestMakefile(unittest.TestCase):
    def test_make_ci_needs_no_mise_and_the_release_tests_every_supported_node_line(self):
        mk = (REPO / "Makefile").read_text(encoding="utf-8")
        ci = re.search(r"^ci:([^#\n]*)", mk, re.M)
        self.assertIsNotNone(ci)
        self.assertNotIn("test-node-lts", ci.group(1).split(), "make ci and pre-push run without mise; test-node-lts is by hand")
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        job = wf[wf.index("\n  node-lts:") : wf.index("\n  build-npm:")]
        self.assertIn('node: ["22.24.0", "24.24.0"]', job, "the 22 and 24 LTS lines at their security floors")
        self.assertIn("node-version: ${{ matrix.node }}", job)
        self.assertIn("run: make test-node", job)
        build_npm = wf[wf.index("\n  build-npm:") :]
        self.assertIn("needs: [verify, node-lts]", build_npm[: build_npm.index("runs-on")])

    def test_make_help_groups_the_targets_and_every_target_is_phony(self):
        mk = (REPO / "Makefile").read_text(encoding="utf-8")
        helped = re.findall(r"^([a-zA-Z0-9_-]+):.*?## ", mk, re.M)
        phony = re.search(r"^\.PHONY:(.*)$", mk, re.M).group(1).split()
        self.assertEqual(sorted(set(helped) - set(phony)), [])
        out = subprocess.run(["make", "--no-print-directory", "help"], cwd=REPO, capture_output=True, text=True, check=True).stdout
        headings = [line.strip() for line in out.splitlines() if line and not line.startswith(" ")]
        self.assertEqual(headings, ["Everyday", "Single checks", "Release and CI"])
        everyday = out[: out.index("Single checks")]
        for target in ("setup", "build", "test", "lint", "studio", "ci"):
            self.assertRegex(everyday, rf"(?m)^  {target} ")
        release = out[out.index("Release and CI") :]
        for target in ("release", "check-release-tag", "promote-stable", "ci-plan"):
            self.assertRegex(release, rf"(?m)^  {target} ")
        listed = re.findall(r"(?m)^  (\S+) ", out)
        self.assertEqual(sorted(listed), sorted(helped))


class TestRepositoryContracts(unittest.TestCase):
    def test_the_repository_is_laid_out_in_apps_and_packages_issue_150(self):
        tracked = set(subprocess.run(["git", "ls-files", "-z"], cwd=REPO, capture_output=True, text=True, check=True).stdout.split("\0"))
        retired = sorted({rel.split("/")[0] for rel in tracked} & {"desktop", "doc_kit", "src", "showcase"})
        self.assertEqual(
            retired,
            [],
            "these moved: desktop/ to apps/desktop/ (its scripts/ to scripts/), doc_kit/ to packages/cli/, "
            "src/ to packages/cli/src/ and apps/web/, showcase/ to apps/web/",
        )
        for rel in (
            "apps/desktop/src-tauri/Cargo.toml",
            "apps/desktop/README.md",
            "scripts/bundle-macos-app.py",
            "scripts/check-airgap-deps.py",
            "scripts/collect-release-assets.py",
            "packages/cli/package.json",
            "packages/cli/bin/dockit.js",
            "packages/cli/src/kit.css",
            "packages/cli/assets/kit.css",
            "apps/web/sample.md",
            "apps/web/showcase/index.md",
        ):
            self.assertIn(rel, tracked)

    def test_release_workflow_pins_every_action_by_sha_and_scopes_permissions(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        uses = re.findall(r"(?m)^\s*-?\s*uses:\s*([^\s#]+)", wf)
        self.assertGreater(len(uses), 10)
        loose = [u for u in uses if not u.startswith("./") and not re.search(r"@[0-9a-f]{40}$", u)]
        self.assertEqual(loose, [], "release.yml runs with write access: pin every action to a full commit SHA")
        self.assertRegex(wf, r"(?m)^permissions:\n  contents: read\n", "default token is read-only; jobs widen it themselves")

    def test_only_publish_draft_and_publish_npm_get_a_write_scope_in_release_yml(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        jobs = re.split(r"(?m)^  ([a-z][\w-]*):\n", wf[wf.index("\njobs:\n") :])[1:]
        self.assertGreater(len(jobs) // 2, 5)
        writes = {}
        for name, body in zip(jobs[::2], jobs[1::2]):
            block = re.search(r"(?m)^    permissions:\n((?:      [\w-]+: \w+\n)+)", body)
            scopes = dict(re.findall(r"([\w-]+): (\w+)", block.group(1))) if block else {}
            writes.update({name: scopes} if "write" in scopes.values() else {})
        self.assertEqual(
            writes,
            {
                "publish-draft": {"contents": "write", "id-token": "write", "attestations": "write"},
                "publish-npm": {"contents": "read", "id-token": "write"},
            },
            "a new write scope in release.yml is a security change: say so in SECURITY.md section 7",
        )

    def test_every_workflow_pins_every_action_to_one_commit_sha(self):
        workflows = sorted((REPO / ".github" / "workflows").glob("*.yml"))
        self.assertGreaterEqual(len(workflows), 3)
        pins: dict = {}
        uses_of_published_actions = [
            (wf, action, ref, comment)
            for wf in workflows
            for action, ref, comment in re.findall(
                r"(?m)^\s*-?\s*uses:\s*([^\s@#]+)@(\S+)[ \t]*(#[^\n]*)?$", wf.read_text(encoding="utf-8")
            )
            if not action.startswith("./")
        ]
        for wf, action, ref, comment in uses_of_published_actions:
            where = f"{wf.name}: {action}@{ref}"
            self.assertRegex(ref, r"^[0-9a-f]{40}$", f"{where}: pin the action to a full commit SHA, not a movable tag")
            self.assertRegex(comment or "", r"^# \S+$", f"{where}: say which tag the SHA is, e.g. `# v4`")
            pins.setdefault(action, set()).add((ref, comment))
        self.assertIn("actions/checkout", pins)
        split = {a: sorted(p) for a, p in pins.items() if len(p) > 1}
        self.assertEqual(split, {}, "one action, one pin: bump it in every workflow at once")

    NODE_SECURITY_FLOOR = {22: (22, 24, 0), 24: (24, 24, 0), 26: (26, 15, 0)}

    def test_every_workflow_runs_an_exact_node_at_or_above_the_security_floor(self):
        versions = [
            (wf.name, raw.strip("\"'"))
            for wf in sorted((REPO / ".github" / "workflows").glob("*.yml"))
            for raw in re.findall(r"(?m)^\s*node-version:\s*(.+?)\s*$", wf.read_text(encoding="utf-8"))
        ]
        versions += [
            (wf.name, v)
            for wf in sorted((REPO / ".github" / "workflows").glob("*.yml"))
            for line in re.findall(r"(?m)^\s*node:\s*\[(.*)\]", wf.read_text(encoding="utf-8"))
            for v in re.findall(r'"([^"]+)"', line)
        ]
        self.assertNotEqual(versions, [], "test.yml sets up Node for oxlint, pnpm and the Studio runtime tests")
        for name, v in versions:
            m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", v)
            if m is None:
                self.assertIn("matrix.", v, f"{name}: node-version {v} lets setup-node take an older cached build; pin an exact x.y.z")
                continue
            version = tuple(map(int, m.groups()))
            floor = self.NODE_SECURITY_FLOOR.get(version[0])
            self.assertIsNotNone(floor, f"{name}: Node {version[0]} is not a supported LTS line {sorted(self.NODE_SECURITY_FLOOR)}")
            self.assertGreaterEqual(version, floor, f"{name}: node-version {v} is below {'.'.join(map(str, floor))}")

    CI_SETUP_STEPS = {
        "Read Rust toolchain version",
        "Install Linux WebKitGTK dependencies",
        "Verify all required CI jobs succeeded",
        "Verify commit is still main HEAD",
        "Wait before retrying Pages deployment",
    }

    @staticmethod
    def _workflow_steps(rel: str) -> list:
        steps, items_at, block_at = [], None, None
        for line in (REPO / rel).read_text(encoding="utf-8").splitlines():
            indent = len(line) - len(line.lstrip())
            if block_at is not None and (not line.strip() or indent > block_at):
                steps[-1]["run"] += line.strip() + "\n"
                continue
            block_at = None
            if not line.strip():
                continue
            if re.fullmatch(r"\s*steps:", line):
                items_at = indent + 2
                continue
            if items_at is not None and indent < items_at:
                items_at = None
            if items_at is None:
                continue
            block_at = record_a_workflow_step_key(steps, items_at, line)
        return steps

    def test_ci_only_calls_make_targets_so_every_check_runs_locally(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        steps = [s for s in self._workflow_steps(".github/workflows/test.yml") if s["run"] is not None]
        self.assertGreater(len(steps), 10)
        self.assertEqual(self.CI_SETUP_STEPS - {s["name"] for s in steps}, set(), "drop setup steps test.yml no longer has")
        checks = [s for s in steps if s["name"] not in self.CI_SETUP_STEPS]
        self.assertGreater(len(checks), 6)
        for step in checks:
            run = step["run"].strip()
            self.assertRegex(
                run, r"^make( [a-z][\w-]*)+( [A-Z_]+=\S+)*$", f"{step['name']}: CI calls make; move the check into the Makefile"
            )
            self.assertEqual(step["name"], run, "a CI step is named after the make command it runs")
            for target in re.findall(r" ([a-z][\w-]*)", run):
                self.assertRegex(make, rf"(?m)^{target}:.*## ", f"{target} is a make target listed by make help")
        self.assertIn("make smoke-installed", [s["run"].strip() for s in checks])
        self.assertTrue(re.search(r"(?m)^ci: [^#]*\bsmoke-installed\b", make), "make ci runs the installed-package smoke test")

    def test_ci_never_cancels_a_main_run_and_skips_rust_for_other_changes(self):
        wf = (REPO / ".github" / "workflows" / "test.yml").read_text(encoding="utf-8")
        self.assertRegex(
            wf,
            r"(?m)^concurrency:\n  group: [^\n]+\n  cancel-in-progress: \$\{\{ github\.ref != 'refs/heads/main' \}\}$",
            "a newer push may cancel a PR run, never a main run: every main commit gets a verdict",
        )
        rust = wf[wf.index("\n  rust-lint:") :]
        head = rust[: rust.index("steps:")]
        self.assertIn("needs: [changes, test]", head, "the cross-OS Rust jobs start only after the Linux test job passes")
        self.assertIn("if: ${{ needs.changes.outputs.rust_os != '[]' }}", head, "Rust jobs skip docs-only changes")
        self.assertIn("os: ${{ fromJSON(needs.changes.outputs.rust_os) }}", head, "make ci-plan picks the runner OSes")
        changes = wf[wf.index("\n  changes:") : wf.index("\n  test:")]
        self.assertIn("run: make ci-plan", changes)
        self.assertFalse(
            "- name: Run benchmark\n" in wf,
            "a benchmark nobody asserts on only spends runner time (test_performance_under_50ms has the threshold)",
        )

    def test_security_md_names_the_report_channel_and_claims_only_what_checks_hold(self):
        sec = (REPO / "SECURITY.md").read_text(encoding="utf-8")
        reporting = sec[sec.index("\n## Reporting a vulnerability\n") :]
        reporting = reporting[: reporting.index("\n## ", 5)]
        self.assertIn("https://github.com/chaudepark/doc-kit/security/advisories/new", reporting, "private vulnerability reporting")

        claim = re.search(r"(?m)^- \*\*No network crates in the shipped desktop builds\*\*:([^\n]*)$", sec)
        self.assertIsNotNone(claim, "SECURITY.md states that the desktop build has no network crates")
        self.assertIn("`python3 scripts/check-airgap-deps.py`", claim.group(1), "the claim names the check that holds it")
        suites = "".join(p.read_text(encoding="utf-8") for p in (REPO / "tests").glob("test*.py"))
        cited = set(re.findall(r"`(?:test\w*\.py::)?(Test\w+|test_\w+)`", sec))
        node_cited = re.findall(r"`(tests/node/[\w.-]+\.test\.js)::([^`]+)`", sec)
        self.assertGreater(len(cited) + len(node_cited), 10)
        self.assertEqual(
            {t for t in cited if not re.search(rf"\b(?:def|class) {t}\(", suites)}, set(), "SECURITY.md cites a test that does not exist"
        )
        self.assertEqual([ref for ref in node_cited if not node_test_exists(*ref)], [], "SECURITY.md cites a node test that does not exist")
        for path in re.findall(r"`((?:apps|crates|packages|scripts|tests)/[\w./-]+)`", sec):
            self.assertTrue((REPO / path).exists(), f"SECURITY.md names {path}, which does not exist")

    def test_release_workflow_runs_only_for_a_tag_a_published_release_or_by_hand(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        on = wf[wf.index("\non:\n") : wf.index("\npermissions:")]
        self.assertEqual(
            on.strip(),
            'on:\n  push:\n    tags:\n      - "v*"\n  release:\n    types: [published]\n  workflow_dispatch:',
            "releases are cut by tag; pushing main builds nothing here",
        )
        self.assertNotIn("refs/heads/main' &&", wf, "no job is left waiting for a main push")

    def test_tauri_cli_version_agrees_everywhere(self):
        read = lambda rel: (REPO / rel).read_text(encoding="utf-8")  # noqa: E731
        tauri = re.search(r'(?m)^  TAURI_CLI_VERSION: "(\S+)"$', read(".github/workflows/release.yml")).group(1)
        for rel in ("apps/desktop/README.md",):
            found = set(re.findall(r"tauri-cli --version (\d+\.\d+\.\d+)", read(rel)))
            self.assertTrue(found, f"{rel} no longer names the tauri-cli version; drop this check with it")
            self.assertEqual(found - {tauri}, set(), f"{rel} names a tauri-cli other than release.yml's {tauri}")

    def test_contributing_prerequisites_name_the_linux_packages_ci_installs(self):
        read = lambda rel: (REPO / rel).read_text(encoding="utf-8")  # noqa: E731
        installs = {
            rel: re.search(r"(?m)^\s*sudo apt-get install -y ([^\n]+)$", read(rel)).group(1).split()
            for rel in (".github/workflows/test.yml", ".github/workflows/release.yml")
        }
        ci = installs[".github/workflows/test.yml"]
        self.assertEqual(installs[".github/workflows/release.yml"], ci, "release.yml builds with the packages test.yml lints with")
        contributing = read("CONTRIBUTING.md")
        prereq = contributing[contributing.index("### Prerequisites") : contributing.index("### Local gates")]
        self.assertIn(f"sudo apt-get install {' '.join(ci)}", prereq, "CONTRIBUTING's Linux prerequisites follow test.yml")
        for tool in ("`uv`", "Node.js", "`npm`"):
            self.assertIn(tool, prereq, f"make ci needs {tool}; say so in Prerequisites")

    def test_tdd_gate_table_names_every_implementation_glob_the_gate_judges(self):
        gate = REPO / ".githooks" / "tdd-gate"
        table = subprocess.run([sys.executable, str(gate), "table"], capture_output=True, text=True, check=True).stdout
        self.assertTrue(table.startswith("| Implementation staged | Its test, in the same commit |"), table)
        globs = re.findall(r'^\s*\("([^"]+)", re\.compile', gate.read_text(encoding="utf-8"), re.M)
        self.assertGreater(len(globs), 5)
        self.assertEqual([g for g in globs if f"`{g}`" not in table], [], "CONTRIBUTING points at this table for the whole map")

    def test_every_rule_in_the_index_names_a_check_that_exists(self):
        contributing = (REPO / "CONTRIBUTING.md").read_text(encoding="utf-8")
        section = contributing[contributing.index("## Rules") :]
        section = section[: section.index("\n## ", 4)]
        rows = [r for r in section.splitlines() if r.startswith("| ") and not r.startswith("| Rule") and not r.startswith("| ---")]
        self.assertGreater(len(rows), 10)
        suites = {p.name: p.read_text(encoding="utf-8") for p in (REPO / "tests").glob("test*.py")}
        for row in rows:
            cells = [c.strip() for c in row.strip("|").split("|")]
            self.assertEqual(len(cells), 2, row)
            refs = re.findall(r"`([^`]+)`", cells[1])
            self.assertTrue(refs or cells[1] == "judgment", f"a rule names its check or says judgment: {row}")
            for ref in refs:
                self._assert_the_check_a_rule_names_exists(ref, suites)

    def _assert_the_check_a_rule_names_exists(self, ref: str, suites: dict):
        node = re.fullmatch(r"(tests/node/[\w.-]+\.test\.js)::(.+)", ref)
        if node:
            self.assertTrue(node_test_exists(node.group(1), node.group(2)), f"{ref} names no node test")
            return
        m = re.fullmatch(r"(test\w*\.py)::(\w+)(?:\.(\w+))?", ref)
        if m:
            src = suites.get(m.group(1), "")
            self.assertIn(f"class {m.group(2)}(", src, ref)
            if m.group(3):
                self.assertIn(f"def {m.group(3)}(", src, ref)
            return
        self.assertTrue((REPO / ref.split()[0].split("::")[0]).exists() or ref.startswith("make "), f"{ref} does not exist")
        if ref.startswith("make "):
            self.assertRegex((REPO / "Makefile").read_text(encoding="utf-8"), rf"(?m)^{re.escape(ref[5:])}:", ref)


class TestCiPlan(unittest.TestCase):
    @staticmethod
    def _plan():
        spec = importlib.util.spec_from_file_location("ci_plan", str(REPO / "scripts" / "ci-plan.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_a_rust_change_runs_every_os_on_a_pull_request_and_leaves_macos_to_pre_push_on_main(self):
        plan = self._plan()
        everywhere = ["ubuntu-22.04", "macos-latest", "windows-latest"]
        self.assertEqual(plan.rust_runner_oses("pull_request", ["crates/dockit-core/src/lib.rs"]), everywhere)
        self.assertEqual(plan.rust_runner_oses("push", ["apps/desktop/src-tauri/src/commands.rs"]), ["ubuntu-22.04", "windows-latest"])
        self.assertEqual(plan.rust_runner_oses("push", ["packages/cli/studio/js/app.js", "README.md"]), ["ubuntu-22.04", "windows-latest"])

    def test_the_desktop_build_scripts_in_scripts_still_run_the_rust_jobs_issue_150(self):
        plan = self._plan()
        for script in ("bundle-macos-app.py", "check-airgap-deps.py", "collect-release-assets.py"):
            self.assertEqual(plan.rust_runner_oses("push", [f"scripts/{script}"]), ["ubuntu-22.04", "windows-latest"], script)
        self.assertEqual(plan.rust_runner_oses("push", ["scripts/release.py"]), [])

    def test_a_change_to_the_ci_plumbing_alone_lints_rust_on_linux_only(self):
        plan = self._plan()
        for event in ("push", "pull_request"):
            self.assertEqual(plan.rust_runner_oses(event, [".github/workflows/test.yml"]), ["ubuntu-22.04"])
            self.assertEqual(plan.rust_runner_oses(event, ["Makefile", "docs/syntax.md"]), ["ubuntu-22.04"])

    def test_docs_and_other_workflows_skip_rust_and_an_unknown_diff_runs_everything(self):
        plan = self._plan()
        self.assertEqual(plan.rust_runner_oses("push", ["docs/syntax.md", ".github/workflows/release.yml", "renovate.json"]), [])
        self.assertEqual(plan.rust_runner_oses("workflow_dispatch", None), ["ubuntu-22.04", "macos-latest", "windows-latest"])
        self.assertEqual(plan.rust_runner_oses("push", None), ["ubuntu-22.04", "macos-latest", "windows-latest"])

    def test_make_ci_plan_is_a_listed_target(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^ci-plan: .*## .+\n\t\$\(PYTHON\) scripts/ci-plan\.py$")

    def test_renovate_batches_updates_into_few_weekly_pull_requests(self):
        renovate = json.loads((REPO / "renovate.json").read_text(encoding="utf-8"))
        self.assertTrue(renovate.get("schedule"), "updates arrive on a schedule, not one PR per release")
        self.assertLessEqual(renovate.get("prConcurrentLimit", 99), 3)
        groups = {rule.get("groupName") for rule in renovate["packageRules"]}
        self.assertIn("GitHub Actions", groups)
        self.assertIn("dev tools", groups)


class TestMakeTargets(unittest.TestCase):
    @staticmethod
    def _load(name: str):
        spec = importlib.util.spec_from_file_location(name.replace("-", "_"), str(REPO / "scripts" / f"{name}.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    @staticmethod
    def _git_env() -> dict:
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)
        return env

    def test_check_drift_fails_only_for_what_the_build_changed(self):
        script = REPO / "scripts" / "check-drift.py"
        with tempfile.TemporaryDirectory() as td:
            repo = pathlib.Path(td)
            (repo / "built.css").write_text("a\n", encoding="utf-8")
            (repo / "notes.md").write_text("mine\n", encoding="utf-8")
            for args in (["init", "-q"], ["add", "."], ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "chore: start"]):
                subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *args], cwd=repo, check=True, env=self._git_env())
            (repo / "notes.md").write_text("my uncommitted edit\n", encoding="utf-8")
            (repo / "draft.md").write_text("untracked\n", encoding="utf-8")

            def drift(build: str) -> subprocess.CompletedProcess:
                cmd = [sys.executable, str(script), "sh", "-c", build]
                return subprocess.run(cmd, cwd=repo, capture_output=True, text=True, env=self._git_env())

            r = drift("echo a > built.css")
            self.assertEqual(r.returncode, 0, "a build that changes nothing passes, whatever else is uncommitted: " + r.stderr)
            for build, path in (
                ("echo b > built.css", "built.css"),
                ("echo new > stray.txt", "stray.txt"),
                ("echo more >> draft.md", "draft.md"),
                ("rm notes.md", "notes.md"),
            ):
                r = drift(build)
                self.assertEqual(r.returncode, 1, build)
                self.assertIn(path, r.stderr, build)
                subprocess.run(["git", "checkout", "-q", "--", "built.css"], cwd=repo, env=self._git_env())
                (repo / "stray.txt").unlink(missing_ok=True)
                (repo / "notes.md").write_text("my uncommitted edit\n", encoding="utf-8")
                (repo / "draft.md").write_text("untracked\n", encoding="utf-8")
            self.assertEqual(drift("exit 3").returncode, 3, "a failing build fails the check with its own code")
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^check-drift:.*\n\t\$\(PYTHON\) scripts/check-drift\.py \$\(MAKE\) [^\n]*build$")

    def test_smoke_installed_packs_the_npm_tarball_and_checks_what_it_ships(self):
        mod = self._load("smoke-installed")
        out, prefix, tgz = pathlib.Path("out"), pathlib.Path("prefix"), pathlib.Path("d.tgz")
        self.assertEqual(mod.pack_command(out, "/bin/npm")[:3], ["/bin/npm", "pack", "--ignore-scripts"])
        install = mod.install_command(tgz, prefix, "/bin/npm")
        for flag in ("--global", "--offline", "--ignore-scripts"):
            self.assertIn(flag, install)
        with self.assertRaises(SystemExit) as cm:
            mod.pack_command(out, None)
        self.assertIn("npm", str(cm.exception.code))
        with tempfile.TemporaryDirectory() as td:
            dist = pathlib.Path(td)
            write_an_npm_tarball_holding(
                dist / "doc-kit-studio-1.0.0.tgz", {"name": "doc-kit-studio"}, (*mod.TARBALL_HAS, "package/cli/version.py")
            )
            self.assertEqual(mod.tarball_problems(dist), ["tarball ships .py"])
            write_an_npm_tarball_holding(dist / "doc-kit-studio-1.0.0.tgz", {"name": "dockit", "scripts": {}}, mod.TARBALL_HAS[:-1])
            self.assertEqual(
                mod.tarball_problems(dist),
                [
                    f"tarball lacks {mod.TARBALL_HAS[-1]}",
                    "package.json declares scripts",
                    "package.json names 'dockit', not doc-kit-studio",
                ],
            )
            (dist / "doc-kit-studio-1.0.0.tgz").unlink()
            self.assertIn("one npm tarball", mod.tarball_problems(dist)[0])
        self.assertEqual(
            {name: source.relative_to(REPO).as_posix() for name, source in mod.SHIPPED_COPIES.items()},
            {"package/docs/syntax.en.md": "docs/syntax.en.md", "package/docs/syntax.md": "docs/syntax.md"},
        )
        self.assertTrue(set(mod.SHIPPED_COPIES) <= set(mod.TARBALL_HAS))
        with tempfile.TemporaryDirectory() as td:
            dist, source = pathlib.Path(td, "dist"), pathlib.Path(td, "guide.md")
            dist.mkdir()
            source.write_text("# Guide\n", encoding="utf-8")
            write_an_npm_tarball_holding(dist / "doc-kit-studio-1.0.0.tgz", {"name": "doc-kit-studio"}, ("package/docs/guide.md",))
            self.assertEqual(
                mod.copy_problems(dist, {"package/docs/guide.md": source}),
                [f"tarball's package/docs/guide.md differs from {source}; run make build"],
            )
            source.write_bytes(b"")
            self.assertEqual(mod.copy_problems(dist, {"package/docs/guide.md": source}), [])
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^smoke-installed: .*## .+\n\t\$\(PYTHON\) scripts/smoke-installed\.py")

    def test_smoke_installed_also_installs_the_tarball_with_pnpm_yarn_and_bun_into_a_throwaway_home_issue_137(self):
        mod = self._load("smoke-installed")
        home, tgz = pathlib.Path("/tmp/h"), pathlib.Path("/tmp/d.tgz")
        self.assertEqual(mod.OTHER_MANAGERS, ("pnpm", "yarn", "bun"))
        pnpm = mod.install_plan("pnpm", "/bin/pnpm", tgz, home)
        self.assertEqual(pnpm.command[:3], ["/bin/pnpm", "add", "--global"])
        self.assertIn("--offline", pnpm.command)
        self.assertEqual(pnpm.env["PNPM_HOME"], str(home))
        self.assertTrue(all(home in d.parents or d == home for d in pnpm.bin_dirs))
        yarn = mod.install_plan("yarn", "/bin/yarn", tgz, home)
        self.assertEqual(yarn.command[:4], ["/bin/yarn", "global", "add", "--prefix"])
        for flag in ("--offline", "--ignore-scripts", "--non-interactive"):
            self.assertIn(flag, yarn.command)
        bun = mod.install_plan("bun", "/bin/bun", tgz, home)
        self.assertEqual(bun.command, ["/bin/bun", "add", "--global", str(tgz)])
        self.assertEqual((bun.env["BUN_INSTALL"], bun.bin_dirs), (str(home), [home / "bin"]))
        for plan in (pnpm, yarn, bun):
            self.assertEqual(plan.command[-1], str(tgz), "each manager installs the packed tarball, not the registry's")
        self.assertIsNone(mod.skip_reason("yarn", "/bin/yarn", "1.22.22"))
        self.assertIn("no global install", mod.skip_reason("yarn", "/bin/yarn", "4.19.0"))
        self.assertIn("not on PATH", mod.skip_reason("bun", None, ""))
        self.assertIsNone(mod.skip_reason("pnpm", "/bin/pnpm", "12.26.0"))
        for readme in ("README.md", "README.ja.md"):
            text = (REPO / readme).read_text(encoding="utf-8")
            listed = re.findall(r"`(\w+) (?:add -g|global add) doc-kit-studio`", text)
            self.assertEqual(listed, list(mod.OTHER_MANAGERS), f"{readme} lists only the managers make smoke-installed installs with")

    def test_dev_tools_come_from_the_lockfiles(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        pyproject = (REPO / "pyproject.toml").read_text(encoding="utf-8")
        package = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
        self.assertNotRegex(make, r"\b(uvx|npx)\b|@\d+\.\d+", "the lockfiles pin the tools, not the Makefile")
        self.assertRegex(make, r"(?m)^setup: deps\b")
        self.assertRegex(make, r"(?m)^deps: .*## .+\n\tuv sync --locked --only-group dev\b.*\n\tpnpm install --frozen-lockfile$")
        self.assertRegex(make, r"(?m)^UV_RUN := uv run --locked --only-group dev\b")
        self.assertRegex(make, r"(?m)^lint-py: .*\n\t\$\(UV_RUN\) ruff check\b")
        self.assertRegex(package["packageManager"], r"^pnpm@\d+\.\d+\.\d+$")
        dev_group = re.search(r"(?ms)^\[dependency-groups\]\ndev = \[(.*?)\]$", pyproject).group(1)
        uv_lock = (REPO / "uv.lock").read_text(encoding="utf-8")
        for tool in ("ruff", "uncomment"):
            self.assertIn(f'"{tool}==', dev_group)
            self.assertIn(f'name = "{tool}"', uv_lock)
        pnpm_lock = (REPO / "pnpm-lock.yaml").read_text(encoding="utf-8")
        for tool in package["devDependencies"]:
            self.assertIn(f"  {tool}:", pnpm_lock)
        self.assertIn("node_modules/", (REPO / ".gitignore").read_text(encoding="utf-8").splitlines())

    @unittest.skipUnless(shutil.which("uv"), "uv is not installed")
    def test_uv_lock_holds_without_anyones_personal_uv_config(self):
        with tempfile.TemporaryDirectory() as empty_config_home:
            env = {**os.environ, "XDG_CONFIG_HOME": empty_config_home}
            env.pop("UV_EXCLUDE_NEWER", None)
            result = subprocess.run(["uv", "lock", "--check"], cwd=REPO, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_site_link_check_finds_relative_links_with_no_target(self):
        script = REPO / "scripts" / "check-site-links.py"
        with tempfile.TemporaryDirectory() as td:
            site = pathlib.Path(td)
            (site / "sub").mkdir()
            (site / "index.html").write_text(
                '<a href="sub/page.html#top">ok</a><a href="https://example.com/x.md">ext</a><a href="#here">frag</a>'
                '<img src="data:image/png;base64,AA"><script>const t = `<a href="${u}">`;</script>',
                encoding="utf-8",
            )
            (site / "sub" / "page.html").write_text('<a href="../index.html">up</a>', encoding="utf-8")
            ok = subprocess.run([sys.executable, str(script), str(site)], capture_output=True, text=True)
            self.assertEqual(ok.returncode, 0, ok.stdout + ok.stderr)
            (site / "sub" / "page.html").write_text('<a href="../index.html">up</a><a href="syntax.en.md">EN</a>', encoding="utf-8")
            bad = subprocess.run([sys.executable, str(script), str(site)], capture_output=True, text=True)
            self.assertEqual(bad.returncode, 1, bad.stdout + bad.stderr)
            self.assertIn("syntax.en.md", bad.stderr)
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(
            make, r"(?m)^site:[^\n]*\n(?:\t[^\n]*\n)*?\t[^\n]*scripts/check-site-links\.py _site$", "make site checks _site's links"
        )


class TestFlatCommentFreeCode(unittest.TestCase):
    OXLINT = REPO / "node_modules" / ".bin" / "oxlint"
    COMMENTED_PYTHON = (
        "#!/usr/bin/env python3\n"
        "# -*- coding: utf-8 -*-\n"
        '"""Docstring."""\n'
        "import os  # noqa: F401\n"
        "count = 0  # type: int\n"
        "# TODO: kept\n"
        "# FIXME: removed\n"
        "# HACK: removed\n"
        "# XXX: removed\n"
        "# plain\n"
    )
    NESTED_PYTHON = (
        "def drain(values):\n"
        "    for value in values:\n"
        "        if value:\n"
        "            while value:\n"
        "                value -= 1\n"
        "    return 0\n\n\n"
        "def sign(value):\n"
        "    if value:\n"
        "        return 1\n"
        "    else:\n"
        "        return 0\n"
    )
    NESTED_JS = (
        "function drain(values) { for (const v of values) { if (v) { while (v) { break; } } } return 0; }\n"
        "function sign(v) { if (v) { return 1; } else { return 0; } }\n"
        "function pick(a, b) { if (a) { return 1; } else { if (b) { return 2; } } return 3; }\n"
    )

    def _uv_run(self, cwd: pathlib.Path, *argv: str) -> subprocess.CompletedProcess:
        if shutil.which("uv") is None:
            self.skipTest("uv runs the Python dev tools (make deps)")
        command = ["uv", "run", "--project", str(REPO), "--locked", "--only-group", "dev", "--python", ">=3.11", *argv]
        return subprocess.run(command, cwd=cwd, capture_output=True, text=True, timeout=300)

    def test_lint_comments_keeps_only_todo_and_machine_directives(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^lint-comments: .*## .+\n\t\$\(UV_RUN\) uncomment --check \$\(COMMENT_SCOPE\) \.$")
        self.assertRegex(make, r"(?m)^COMMENT_SCOPE \?=$")
        self.assertRegex(make, r"(?m)^lint: [^#]*\blint-comments\b")
        escape_hatch = "~" + "keep"
        marked = subprocess.run(["git", "grep", "-l", "-F", escape_hatch], cwd=REPO, capture_output=True, text=True).stdout.split()
        self.assertEqual(marked, [], "a comment is removed, not marked to stay")
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            shutil.copy(REPO / ".uncomment.toml", root)
            (root / "tdd-gate").write_text(self.COMMENTED_PYTHON, encoding="utf-8")
            (root / "dockit").write_text("#!/usr/bin/env node\n// plain\n// TODO: kept\nimport './main.js';\n", encoding="utf-8")
            (root / "Makefile").write_text("help: ## Show help\n\t@echo help\n# plain\n", encoding="utf-8")
            (root / "app.js").write_text("// plain\n// TODO: kept\n// oxlint-disable-next-line max-depth\nconst a = 1;\n", encoding="utf-8")
            r = self._uv_run(root, "uncomment", "--check", "--format", "json", ".")
        self.assertEqual(r.returncode, 1, r.stderr)
        flagged = {(v["path"], v["excerpt"]) for v in json.loads(r.stdout)["violations"]}
        expected = {("tdd-gate", text) for text in ('"""Docstring."""', "# FIXME: removed", "# HACK: removed", "# XXX: removed", "# plain")}
        self.assertEqual(flagged, expected | {("Makefile", "# plain"), ("app.js", "// plain"), ("dockit", "// plain")})

    def test_nesting_and_else_after_return_are_errors_in_every_language(self):
        pyproject = (REPO / "pyproject.toml").read_text(encoding="utf-8")
        select = re.search(r"(?m)^select = \[(.*)\]$", pyproject).group(1)
        for rule in ("RET505", "RET506", "RET507", "RET508", "SIM102", "SIM108", "PLR5501", "PLR1702", "C901", "PLR0912"):
            self.assertIn(f'"{rule}"', select)
        self.assertIn("explicit-preview-rules = true", pyproject, "preview turns on PLR1702 alone")
        ceilings = {"max-nested-blocks": 2, "max-branches": 8, "max-complexity": 8}
        found = {key: int(re.search(rf"(?m)^{key} = (\d+)$", pyproject).group(1)) for key in ceilings}
        self.assertEqual({k: v for k, v in found.items() if v > ceilings[k]}, {})
        oxlint = json.loads((REPO / ".oxlintrc.json").read_text(encoding="utf-8"))["rules"]
        self.assertLessEqual(oxlint["max-depth"][1]["max"], 2)
        self.assertLessEqual(oxlint["max-nested-callbacks"][1]["max"], 2)
        self.assertLessEqual(oxlint["complexity"][1]["max"], 8)
        self.assertEqual(oxlint["no-else-return"], ["error", {"allowElseIf": False}])
        self.assertEqual(oxlint["no-lonely-if"], "error")
        cargo = (REPO / "Cargo.toml").read_text(encoding="utf-8")
        for lint in (
            "excessive_nesting",
            "cognitive_complexity",
            "collapsible_if",
            "collapsible_else_if",
            "redundant_else",
            "needless_else",
        ):
            self.assertRegex(cargo, rf'(?m)^{lint} = "deny"$')
        clippy = (REPO / "clippy.toml").read_text(encoding="utf-8")
        self.assertLessEqual(int(re.search(r"(?m)^excessive-nesting-threshold = (\d+)$", clippy).group(1)), 3)
        self.assertLessEqual(int(re.search(r"(?m)^cognitive-complexity-threshold = (\d+)$", clippy).group(1)), 10)

    def test_ruff_flags_deep_nesting_and_else_after_return(self):
        with tempfile.TemporaryDirectory() as td:
            (pathlib.Path(td) / "nested.py").write_text(self.NESTED_PYTHON, encoding="utf-8")
            argv = ("ruff", "check", "--no-cache", "--config", str(REPO / "pyproject.toml"), "--output-format", "json", "nested.py")
            r = self._uv_run(pathlib.Path(td), *argv)
        self.assertEqual({d["code"] for d in json.loads(r.stdout)}, {"PLR1702", "RET505"}, r.stderr)

    def test_oxlint_flags_deep_nesting_else_after_return_and_lonely_if(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^lint-js: .*## .+\n(\t.*\n)*\t\$\(OXLINT\) --deny-warnings \$\(JS_FILES\)$")
        if not self.OXLINT.exists():
            self.skipTest("make deps installs oxlint")
        with tempfile.TemporaryDirectory() as td:
            (pathlib.Path(td) / "nested.js").write_text(self.NESTED_JS, encoding="utf-8")
            argv = [str(self.OXLINT), "-c", str(REPO / ".oxlintrc.json"), "-f", "json", "nested.js"]
            r = subprocess.run(argv, cwd=td, capture_output=True, text=True, timeout=120)
        codes = {d["code"] for d in json.loads(r.stdout)["diagnostics"]}
        self.assertEqual(codes, {"eslint(max-depth)", "eslint(no-else-return)", "eslint(no-lonely-if)"})

    def test_pre_commit_and_ci_run_the_same_gates(self):
        pre = (REPO / ".githooks" / "pre-commit").read_text(encoding="utf-8")
        self.assertIn("make lint-comments COMMENT_SCOPE=--staged", pre)
        self.assertIn('make lint-py PY_FILES="$PY_STAGED"', pre)
        self.assertIn('make lint-js JS_FILES="$JS_STAGED"', pre)
        runs = {s["run"].strip() for s in TestRepositoryContracts._workflow_steps(".github/workflows/test.yml") if s["run"]}
        self.assertLessEqual({"make lint-comments", "make lint-py", "make lint-js"}, runs)

    def test_make_ci_pre_commit_and_ci_run_the_node_cli_tests_and_lint_its_sources_issue_132(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^test: [^#]*\btest-node\b", "make test, so make ci, runs the Node CLI tests")
        self.assertRegex(
            make,
            r"(?m)^test-node: .*## .+\n\tnode --test tests/node/\*\.test\.js$",
            "a file list, since Node 22 and 24 read a directory as a module",
        )
        self.assertRegex(make, r"(?m)^JS_FILES \?= .*\bpackages/cli/cli packages/cli/bin tests/node$")
        self.assertTrue((REPO / "tests" / "node" / "parity.test.js").is_file(), "the golden outcomes of the CLI")
        runs = {s["run"].strip() for s in TestRepositoryContracts._workflow_steps(".github/workflows/test.yml") if s["run"]}
        self.assertIn("make test-node", runs)
        pre = (REPO / ".githooks" / "pre-commit").read_text(encoding="utf-8")
        self.assertIn("make test-node", pre)
        self.assertIn("packages/cli/(studio/js|assets|cli|bin)|tests/node", pre)


class TestTddGate(unittest.TestCase):
    GATE = REPO / ".githooks" / "tdd-gate"
    RUST = "crates/dockit-core/src/scope.rs"
    RUST_SRC = "pub fn f() -> u8 {\n    1\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn f_is_one() {\n        assert_eq!(super::f(), 1);\n    }\n}\n"

    def _env(self) -> dict:
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(
            GIT_AUTHOR_NAME="t",
            GIT_AUTHOR_EMAIL="t@t",
            GIT_COMMITTER_NAME="t",
            GIT_COMMITTER_EMAIL="t@t",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_SYSTEM=os.devnull,
        )
        return env

    def _sh(self, repo: pathlib.Path, line: str) -> subprocess.CompletedProcess:
        return subprocess.run(["sh", "-c", line], cwd=repo, env=self._env(), capture_output=True, text=True, timeout=60)

    def _write(self, repo: pathlib.Path, rel: str, text: str) -> None:
        f = repo / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text, encoding="utf-8")

    def _touch(self, repo: pathlib.Path, *rels: str) -> None:
        for rel in rels:
            with open(repo / rel, "a", encoding="utf-8") as fh:
                fh.write("\n# changed\n" if not rel.endswith(".rs") else "\n// changed\n")

    def _subject(self, repo: pathlib.Path) -> str:
        return self._sh(repo, "git log -1 --format=%s").stdout.strip()

    def _repo(self, td: str) -> pathlib.Path:
        repo = pathlib.Path(td).resolve()
        files = {
            "skills/doc-kit/scripts/dockit": "#!/usr/bin/env node\n",
            "packages/cli/assets/enhance.js": "// enhance\n",
            "packages/cli/studio/js/app.js": "// app\n",
            "packages/cli/studio/index.html": "<!doctype html>\n",
            "packages/cli/studio/styles/studio.css": "body {}\n",
            "packages/cli/cli/main.js": "// main\n",
            "packages/cli/bin/dockit.js": "// bin\n",
            "tests/node/cli.test.js": "// node tests\n",
            "tests/node/fixture.json": "{}\n",
            "scripts/release.py": "# release\n",
            "tests/test.py": "# tests\n",
            "tests/fixtures/golden/x.json": "{}\n",
            "tests/spec/01-x.md": "# x\n",
            "docs/syntax.md": "# syntax\n",
            self.RUST: self.RUST_SRC,
        }
        for rel, text in files.items():
            self._write(repo, rel, text)
        self.assertEqual(self._sh(repo, "git init -q -b main && git add -A && git commit -q -m start").returncode, 0)
        hooks = repo / ".git" / "hooks"
        for hook, arg in (("pre-commit", "pre"), ("post-commit", "post")):
            (hooks / hook).write_text(f'#!/bin/sh\nexec "{sys.executable}" "{self.GATE}" {arg}\n', encoding="utf-8")
            (hooks / hook).chmod(0o755)
        return repo

    def test_implementation_without_its_test_is_stopped_and_with_it_committed(self):
        for impl in (
            "skills/doc-kit/scripts/dockit",
            "packages/cli/assets/enhance.js",
            "packages/cli/studio/js/app.js",
            "packages/cli/studio/index.html",
            "packages/cli/cli/main.js",
            "packages/cli/bin/dockit.js",
            "scripts/release.py",
        ):
            with self.subTest(impl), tempfile.TemporaryDirectory() as td:
                repo = self._repo(td)
                self._touch(repo, impl)
                r = self._sh(repo, f"git commit -q -m x -- {impl}")
                self.assertEqual(r.returncode, 1, r.stderr)
                self.assertIn(f"TDD: implementation staged without its test: {impl}", r.stderr)
                self.assertEqual(self._subject(repo), "start")
                self._touch(repo, "tests/test.py")
                r = self._sh(repo, f"git commit -q -m x -- {impl} tests/test.py")
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(self._subject(repo), "x")

    def test_any_test_suite_spec_or_fixture_counts_as_the_test_of_the_compilers(self):
        for test in ("tests/fixtures/golden/x.json", "tests/spec/01-x.md", "tests/node/cli.test.js"):
            with self.subTest(test), tempfile.TemporaryDirectory() as td:
                repo = self._repo(td)
                self._touch(repo, "packages/cli/studio/js/app.js", test)
                r = self._sh(repo, f"git commit -q -m x -- packages/cli/studio/js/app.js {test}")
                self.assertEqual(r.returncode, 0, r.stderr)

    def test_a_node_test_counts_for_the_node_cli_but_another_file_under_tests_node_does_not(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self._touch(repo, "packages/cli/cli/main.js", "tests/node/fixture.json")
            r = self._sh(repo, "git commit -q -m x -- packages/cli/cli/main.js tests/node/fixture.json")
            self.assertEqual(r.returncode, 1, r.stderr)
            self.assertIn("tests/node/*.test.js", r.stderr)
            self._touch(repo, "tests/node/cli.test.js")
            r = self._sh(repo, "git commit -q -m x -- packages/cli/cli/main.js tests/node/cli.test.js")
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_only_the_named_paths_are_judged(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self._touch(repo, "packages/cli/studio/js/app.js", "tests/test.py")
            r = self._sh(repo, "git add -- tests/test.py && git commit -q -m x -- packages/cli/studio/js/app.js")
            self.assertEqual(r.returncode, 1, "a test staged but left out of the commit is not the commit's test")
            self.assertEqual(self._subject(repo), "start")

    def test_the_gate_judges_everyone_whatever_the_environment(self):
        for var in ("CLAUDECODE", "DOCKIT_PANE", "ANTIGRAVITY_AGENT"):
            with self.subTest(unset=var), tempfile.TemporaryDirectory() as td:
                repo = self._repo(td)
                self._touch(repo, "packages/cli/studio/js/app.js")
                r = self._sh(repo, f"unset {var}; git commit -q -m x -- packages/cli/studio/js/app.js")
                self.assertEqual(r.returncode, 1, r.stderr)
                self.assertFalse(var in self.GATE.read_text(encoding="utf-8"), f"{var}: the gate knows nothing of one contributor's tools")

    def test_docs_styles_and_deletions_pass(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self._touch(repo, "docs/syntax.md", "packages/cli/studio/styles/studio.css")
            self.assertEqual(self._sh(repo, "git commit -q -m docs -- docs/syntax.md packages/cli/studio/styles/studio.css").returncode, 0)
            r = self._sh(repo, "git rm -q scripts/release.py && git commit -q -m gone -- scripts/release.py")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(self._subject(repo), "gone")

    def test_rust_change_needs_a_change_in_its_own_test_module(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self._write(repo, self.RUST, self.RUST_SRC.replace("    1\n}", "    1 + 0\n}", 1))
            r = self._sh(repo, f"git commit -q -m x -- {self.RUST}")
            self.assertEqual(r.returncode, 1, r.stderr)
            self.assertIn("#[cfg(test)]", r.stderr)
            self._write(repo, self.RUST, self.RUST_SRC.replace("    1\n}", "    1 + 0\n}", 1).replace("f_is_one", "f_is_still_one"))
            r = self._sh(repo, f"git commit -q -m x -- {self.RUST}")
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_refactor_mark_allows_no_test_forbids_test_changes_and_is_cleared_after_commit(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self.assertEqual(self._sh(repo, 'touch "$(git rev-parse --git-path tdd-refactor)"').returncode, 0)
            mark = repo / ".git" / "tdd-refactor"
            self.assertTrue(mark.exists(), "the mark lives in .git/, never in the work tree or a commit")
            self.assertEqual(self._sh(repo, "git status --porcelain").stdout, "")
            self._touch(repo, "packages/cli/studio/js/app.js", "tests/test.py")
            r = self._sh(repo, "git commit -q -m x -- packages/cli/studio/js/app.js tests/test.py")
            self.assertEqual(r.returncode, 1)
            self.assertIn("refactoring", r.stderr)
            self.assertIn("tests/test.py", r.stderr)
            r = self._sh(repo, "git commit -q -m refactor -- packages/cli/studio/js/app.js")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertFalse(mark.exists(), "post-commit must clear the mark so the next change starts with a test")
            self._touch(repo, "packages/cli/studio/js/app.js")
            self.assertEqual(self._sh(repo, "git commit -q -m x -- packages/cli/studio/js/app.js").returncode, 1)

    def test_concluding_a_merge_is_not_judged(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            steps = [
                "git checkout -q -b side",
                "printf 'side\\n' > packages/cli/studio/js/app.js && git commit -q --no-verify -am side",
                "git checkout -q main",
                "printf 'main\\n' > packages/cli/studio/js/app.js && git commit -q --no-verify -am main",
            ]
            for step in steps:
                self.assertEqual(self._sh(repo, step).returncode, 0, step)
            self.assertNotEqual(self._sh(repo, "git merge -q side").returncode, 0, "expected a conflict")
            r = self._sh(
                repo, "printf 'both\\n' > packages/cli/studio/js/app.js && git add packages/cli/studio/js/app.js && git commit -q --no-edit"
            )
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_repository_hooks_run_the_gate(self):
        self.assertTrue(os.access(self.GATE, os.X_OK), ".githooks/tdd-gate must be executable")
        pre = (REPO / ".githooks" / "pre-commit").read_text(encoding="utf-8")
        post = (REPO / ".githooks" / "post-commit").read_text(encoding="utf-8")
        self.assertRegex(pre, r"tdd-gate\"? pre\b")
        self.assertRegex(post, r"tdd-gate\"? post\b")
        self.assertTrue(os.access(REPO / ".githooks" / "post-commit", os.X_OK))


class TestLocalGates(unittest.TestCase):
    HOOKS = REPO / ".githooks"

    def _env(self, **extra: str) -> dict:
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and k != "CI"}
        env.update(
            GIT_AUTHOR_NAME="t",
            GIT_AUTHOR_EMAIL="t@t",
            GIT_COMMITTER_NAME="t",
            GIT_COMMITTER_EMAIL="t@t",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_SYSTEM=os.devnull,
        )
        env.update(extra)
        return env

    def _sh(self, cwd: pathlib.Path, line: str, **extra: str) -> subprocess.CompletedProcess:
        return subprocess.run(["sh", "-c", line], cwd=cwd, env=self._env(**extra), capture_output=True, text=True, timeout=120)

    def _pushing_repo(self, td: str, ci_exit: int = 0) -> pathlib.Path:
        root = pathlib.Path(td).resolve()
        self.assertEqual(self._sh(root, "git init -q --bare -b main remote.git").returncode, 0)
        repo = root / "work"
        repo.mkdir()
        (repo / "Makefile").write_text(f"ci:\n\t@echo ran >> ci.log\n\t@exit {ci_exit}\n", encoding="utf-8")
        self.assertEqual(self._sh(root, "ssh-keygen -q -t ed25519 -N '' -C t -f signing").returncode, 0)
        steps = (
            "git init -q -b main && git config gpg.format ssh && git config user.signingkey ../signing.pub"
            " && git config commit.gpgsign true && git add -A && git commit -q -m 'chore: start' && git remote add origin ../remote.git"
        )
        self.assertEqual(self._sh(repo, steps).returncode, 0)
        hook = repo / ".git" / "hooks" / "pre-push"
        hook.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{self.HOOKS / "pre-push"}" "$@"\n', encoding="utf-8")
        hook.chmod(0o755)
        return repo

    def _commit(self, repo: pathlib.Path, subject: str) -> None:
        r = self._sh(repo, f"echo x >> f.txt && git add f.txt && git commit -q --no-verify -m '{subject}'")
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_commit_msg_checks_every_commit_in_a_range_and_exempts_merges(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td)
            self._commit(repo, "feat: one")
            self._commit(repo, "Bad message")
            self._commit(repo, "fix: three")
            lint = f'"{sys.executable}" "{self.HOOKS / "commit-msg"}" --range'
            r = self._sh(repo, f"{lint} HEAD~3..HEAD")
            self.assertEqual(r.returncode, 1, r.stderr)
            self.assertIn("Bad message", r.stderr)
            self.assertEqual(self._sh(repo, f"{lint} HEAD~1..HEAD").returncode, 0)
            self.assertEqual(self._sh(repo, f"{lint} HEAD").returncode, 0, "a single revision checks that commit only")
            self.assertEqual(self._sh(repo, f"{lint} HEAD~1").returncode, 1)
            steps = "git checkout -q -b side HEAD~1 && echo y > g.txt && git add g.txt && git commit -q -m 'docs: side' && git checkout -q main && git merge -q --no-ff --no-edit side"
            self.assertEqual(self._sh(repo, steps).returncode, 0)
            self.assertEqual(self._sh(repo, f"{lint} HEAD~1..HEAD").returncode, 0, "the merge commit itself is exempt")

    def test_pre_push_checks_every_pushed_message_then_runs_make_ci(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td)
            self._commit(repo, "Bad message")
            self._commit(repo, "fix: fine")
            r = self._sh(repo, "git push -q origin main")
            self.assertNotEqual(r.returncode, 0, "a bad message below the tip still stops the push")
            self.assertIn("Bad message", r.stderr)
            self.assertFalse((repo / "ci.log").exists(), "make ci is not run for a push that is refused anyway")
            self.assertEqual(self._sh(repo, "git reset -q --soft HEAD~2 && git commit -q --no-verify -m 'feat: squashed'").returncode, 0)
            r = self._sh(repo, "git push -q origin main")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual((repo / "ci.log").read_text(encoding="utf-8"), "ran\n")
            self._commit(repo, "feat: second")
            self.assertEqual(self._sh(repo, "git push -q origin main").returncode, 0)
            self.assertEqual((repo / "ci.log").read_text(encoding="utf-8"), "ran\nran\n", "only commits the remote lacks are judged")

    def test_pre_push_refuses_unsigned_commits(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td)
            r = self._sh(repo, "echo x >> f.txt && git add f.txt && git commit -q --no-verify --no-gpg-sign -m 'feat: unsigned'")
            self.assertEqual(r.returncode, 0, r.stderr)
            self._commit(repo, "fix: signed on top")
            r = self._sh(repo, "git push -q origin main")
            self.assertNotEqual(r.returncode, 0, "an unsigned commit below a signed tip still stops the push")
            self.assertIn("not signed", r.stderr)
            self.assertIn("feat: unsigned", r.stderr)
            self.assertFalse((repo / "ci.log").exists())
            self.assertEqual(self._sh(repo, "git rebase -q --exec 'git commit -q --amend --no-edit --no-verify' HEAD~2").returncode, 0)
            r = self._sh(repo, "git push -q origin main")
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_pre_push_refuses_when_make_ci_fails_and_deleting_a_ref_runs_nothing(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td, ci_exit=1)
            r = self._sh(repo, "git push -q origin main")
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("make ci", r.stderr)
            self.assertEqual(self._sh(repo, "git push -q --no-verify origin main HEAD:refs/heads/gone").returncode, 0)
            (repo / "ci.log").unlink()
            self.assertEqual(self._sh(repo, "git push -q origin :gone").returncode, 0, "a deletion carries no code")
            self.assertFalse((repo / "ci.log").exists())

    def test_setup_enables_every_hook_and_make_ci_refuses_without_them(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertTrue("chmod +x .githooks/*" in make, "make setup must enable every hook")
        self.assertTrue(re.search(r"(?m)^ci: check-hooks ", make), "make ci must start by checking the hooks")
        for hook in ("pre-commit", "commit-msg", "post-commit", "pre-push", "tdd-gate"):
            self.assertTrue(os.access(self.HOOKS / hook, os.X_OK), f".githooks/{hook} must be executable in git")
        off = {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": "elsewhere"}
        r = self._sh(REPO, "make -s check-hooks", **off)
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn("make setup", r.stderr)
        on = {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": ".githooks"}
        self.assertEqual(self._sh(REPO, "make -s check-hooks", **on).returncode, 0)
        self.assertEqual(self._sh(REPO, "make -s check-hooks", CI="true", **off).returncode, 0, "CI clones run no hooks")

    def test_lint_commit_checks_the_range_ci_was_given(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertTrue('.githooks/commit-msg --range "$(COMMIT_RANGE)"' in make, "lint-commit checks a range, not only the tip")
        wf = (REPO / ".github" / "workflows" / "test.yml").read_text(encoding="utf-8")
        step = wf[wf.index("- name: make lint-commit") :][:900]
        self.assertIn("github.event.pull_request.base.sha", step)
        self.assertIn("github.event.pull_request.head.sha", step, "a PR checks its own commits, not GitHub's merge commit")
        self.assertIn("github.event.before", step)
        self.assertIn("make lint-commit", step)


RUST_TOKEN = re.compile(
    r"(?P<comment>//[^\n]*|/\*.*?\*/)"
    r'|(?P<raw>b?r(?P<hashes>#*)"(?P<raw_text>.*?)"(?P=hashes))'
    r'|(?P<str>b?"(?P<str_text>(?:[^"\\]|\\.)*)")'
    r"|(?P<char>b?'(?:[^'\\\n]|\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.))')"
    r"|(?P<lifetime>'[A-Za-z_]\w*)"
    r"|(?P<brace>[{}])",
    re.S,
)
RUST_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "0": "\0"}
RUST_TEST_MODULE = re.compile(r"#\[cfg\(test\)\]\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{")
JAPANESE_TEXT = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]")
ENGLISH_PROSE = re.compile(r"(?<![\w$.#-])[A-Za-z][a-z']+ [a-z']{2,}(?![\w-])")
PANIC_MESSAGE_CALLS = (".expect(", "panic!(", "unreachable!(")


def unescape_rust(text: str) -> str:
    def one(m: re.Match) -> str:
        if m.group(2):
            return chr(int(m.group(2), 16))
        if m.group(3):
            return chr(int(m.group(3), 16))
        return RUST_ESCAPES.get(m.group(1), m.group(1))

    return re.sub(r"\\(u\{([0-9a-fA-F]+)\}|x([0-9a-fA-F]{2})|.)", one, re.sub(r"\\\n\s*", "", text), flags=re.S)


def rust_brace_closing(braces: list, open_at: int) -> int:
    depth = 0
    for at, ch in (b for b in braces if b[0] >= open_at):
        depth += 1 if ch == "{" else -1
        if depth == 0:
            return at
    return braces[-1][0] if braces else open_at


def rust_string_literals(source: str) -> list:
    tokens = list(RUST_TOKEN.finditer(source))
    braces = [(m.start(), m.group()) for m in tokens if m.lastgroup == "brace"]
    tests = [(m.end() - 1, rust_brace_closing(braces, m.end() - 1)) for m in RUST_TEST_MODULE.finditer(source)]
    literals = []
    for m in tokens:
        text = m.group("raw_text") if m.lastgroup == "raw" else unescape_rust(m.group("str_text") or "")
        in_test = any(start <= m.start() <= end for start, end in tests)
        if m.lastgroup in ("raw", "str") and not in_test:
            literals.append((source.count("\n", 0, m.start()) + 1, text, source[: m.start()].rstrip()))
    return literals


def is_user_facing_text(text: str) -> bool:
    return bool(JAPANESE_TEXT.search(text) or ENGLISH_PROSE.search(text))


def user_facing_rust_literals(source: str) -> list:
    return [
        (line, text)
        for line, text, before in rust_string_literals(source)
        if is_user_facing_text(text) and not before.endswith(PANIC_MESSAGE_CALLS)
    ]


def i18n_catalogs() -> dict:
    return {path.stem: json.loads(path.read_text(encoding="utf-8")) for path in sorted((REPO / "packages" / "cli" / "i18n").glob("*.json"))}


BROWSER_LAUNCH_MARKERS = tuple("-" + "-" + flag for flag in ("headless", "remote-debugging")) + (
    "_find_browser" + "()",
    "findBrowser" + "()",
)


class TestArchitectureInvariants(unittest.TestCase):
    def test_no_test_starts_a_real_browser(self):
        self.assertEqual(os.environ["DOCKIT_BROWSER"], str(REPO / "tests" / "no-browser-in-tests"))
        self.assertFalse((REPO / "tests" / "no-browser-in-tests").exists())
        launching = [
            f"{path.relative_to(REPO)}:{number}"
            for path in sorted([*(REPO / "tests").glob("*.py"), *(REPO / "tests" / "node").glob("*.js")])
            for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
            if any(flag in line for flag in BROWSER_LAUNCH_MARKERS)
        ]
        self.assertEqual(launching, [], "a test would start a real browser, which reaches the macOS keychain")
        self.assertIn(
            "export const NO_BROWSER = `${REPO}/tests/no-browser-in-tests`;",
            (REPO / "tests" / "node" / "run.js").read_text(encoding="utf-8"),
        )
        self.assertIn("DOCKIT_BROWSER: FAKE_BROWSER", (REPO / "tests" / "node" / "harness.js").read_text(encoding="utf-8"))

    @staticmethod
    def _parse_cargo_tables(cargo_toml: pathlib.Path) -> dict:
        tables = {}
        current = None
        for line in cargo_toml.read_text(encoding="utf-8").splitlines():
            st = line.strip()
            if not st or st.startswith("#"):
                continue
            if st.startswith("["):
                current = st
                tables.setdefault(current, set())
                continue
            if current is not None and "=" in st:
                tables[current].add(st.split("=", 1)[0].strip())
        return tables

    @classmethod
    def _dep_tables(cls, cargo_toml: pathlib.Path) -> dict:
        tables = cls._parse_cargo_tables(cargo_toml)
        return {hdr: keys for hdr, keys in tables.items() if "dependencies" in hdr.lower() or hdr.lower().startswith("[target.")}

    def test_rust_direct_dependencies_capabilities_and_forbid_unsafe(self):
        root_toml_path = REPO / "Cargo.toml"
        root_toml = root_toml_path.read_text(encoding="utf-8")
        self.assertRegex(root_toml, r'(?ms)^\[workspace\.lints\.rust\].*?^unsafe_code\s*=\s*"forbid"')
        self.assertEqual(self._dep_tables(root_toml_path), {})

        core_toml = REPO / "crates" / "dockit-core" / "Cargo.toml"
        self.assertRegex(core_toml.read_text(encoding="utf-8"), r"(?ms)^\[lints\]\s*\nworkspace\s*=\s*true\b")
        self.assertEqual(
            self._dep_tables(core_toml),
            {"[dependencies]": {"serde", "serde_json", "url"}},
            "url is already in the desktop tree through tauri and parses external links strictly (#109)",
        )

        studio_toml = REPO / "apps" / "desktop" / "src-tauri" / "Cargo.toml"
        studio_text = studio_toml.read_text(encoding="utf-8")
        self.assertRegex(studio_text, r"(?ms)^\[lints\]\s*\nworkspace\s*=\s*true\b")
        self.assertEqual(
            self._dep_tables(studio_toml),
            {
                "[build-dependencies]": {"tauri-build"},
                "[dependencies]": {"dockit-core", "tauri", "tauri-plugin-dialog", "tauri-plugin-opener"},
                "[target.'cfg(target_os = \"macos\")'.dependencies]": {"objc2-foundation"},
            },
            "tauri-plugin-opener hands a checked http(s) URL to the OS browser after a native confirm (#109); "
            "objc2-foundation, already in the tree through tauri, reads the macOS preferred languages safely (#114)",
        )
        self.assertRegex(
            studio_text,
            r'(?m)^objc2-foundation = \{ version = "0\.3", default-features = false, features = \["std", "NSArray", "NSLocale", "NSString"\] \}$',
        )
        self.assertRegex(studio_text, r'(?m)^tauri\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[\]\s*\}')
        self.assertRegex(
            studio_text,
            r'(?m)^tauri-plugin-dialog = "2"$',
            "default features keep the GTK backend on Linux: rfd's zenity backend (`xdg-portal`) reports a dialog "
            "closed with Escape as the second custom button, which in the external-link confirm is 「開く」",
        )
        self.assertRegex(studio_text, r'(?m)^tauri-plugin-opener = "2"$')
        self.assertRegex(studio_text, r'(?m)^tauri-build\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[\]\s*\}')

        cap = json.loads((REPO / "apps" / "desktop" / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8"))
        self.assertEqual(
            cap.get("permissions"),
            [],
            "Studio invokes only the app's own commands and Rust drives the dialog and opener plugins: the WebView gets no permission",
        )
        lib_rs = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        self.assertNotIn("tauri_plugin_opener", lib_rs, "the opener is not registered as a plugin: Rust calls its free function")
        rust_src = "\n".join(p.read_text(encoding="utf-8") for p in sorted((REPO / "apps" / "desktop" / "src-tauri" / "src").glob("*.rs")))
        self.assertEqual(re.findall(r"tauri_plugin_opener::\w+", rust_src), ["tauri_plugin_opener::open_url"])

        tauri_conf = json.loads((REPO / "apps" / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        self.assertFalse(tauri_conf.get("app", {}).get("withGlobalTauri", False))

    def test_external_links_open_only_after_the_rust_check_and_a_native_confirm(self):
        cmd_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        lib_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        start = cmd_src.index("pub async fn open_external_url(")
        body = cmd_src[start : cmd_src.index("\n}\n", start)]
        steps = [
            "check_external_url(&url)",
            ".try_begin()",
            "spawn_blocking(",
            ".message(url.prompt_message(lang))",
            '.title(lang.text("desktop.dialog.external.title"))',
            'OkCancelCustom(\n                lang.text("desktop.dialog.cancel"),\n                open_label.clone(),',
            ".blocking_show_with_result()",
            "if label == open_label",
            "open_in_browser(&url, lang)",
        ]
        at = [body.find(step) for step in steps]
        self.assertNotIn(-1, at, dict(zip(steps, at)))
        self.assertEqual(at, sorted(at), "check, then one dialog at a time, then ask, then open only on the open button")
        self.assertIn('let open_label = lang.text("desktop.dialog.external.open");', body)
        self.assertEqual(body.count("open_in_browser("), 1)
        opener = cmd_src[cmd_src.index("fn open_in_browser(") :]
        self.assertIn("tauri_plugin_opener::open_url(url.as_str(), None::<&str>)", opener[: opener.index("\n}\n")])
        self.assertEqual(cmd_src.count("open_url("), 1)
        self.assertRegex(lib_src, r"\.manage\(ExternalLinkState::default\(\)\)")
        cap = json.loads((REPO / "apps" / "desktop" / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8"))
        self.assertEqual(
            cap.get("permissions"), [], "the untrusted WebView gets no permission, so it cannot reach the opener plugin itself"
        )

    def test_studio_js_airgap_network_and_storage_static_contract(self):
        allowed_storage_keys = {"dk-ed-size", "dk-side-w", "dk-split-ratio", "dk-studio-draft", "dk-studio-lang"}
        studio_sources = [
            REPO / "packages" / "cli" / "studio" / "index.html",
            *sorted((REPO / "packages" / "cli" / "studio" / "js").glob("*.js")),
        ]
        for src_file in studio_sources:
            text = src_file.read_text(encoding="utf-8")
            rel = src_file.relative_to(REPO).as_posix()
            for forbidden in ("XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon"):
                self.assertNotIn(forbidden, text, f"forbidden network API {forbidden} in {rel}")
            for m in re.finditer(r"\bfetch\s*\(\s*([^,\n)]+)", text):
                arg = m.group(1).strip()
                self.assertTrue(
                    arg.startswith("'/__api/") or arg.startswith('"/__api/'),
                    f"non-loopback fetch() in {rel}: {arg}",
                )
            self.assertIsNone(
                re.search(r"\.src\s*=\s*[^;\n]*(?:https?:|//)", text, flags=re.I),
                f"external .src assignment in {rel}",
            )
            for m in re.finditer(r"localStorage\.setItem\s*\(\s*([^,\n)]+)", text):
                raw_key = m.group(1).strip()
                km = re.fullmatch(r"['\"]([^'\"]+)['\"]", raw_key)
                self.assertIsNotNone(km, f"non-literal localStorage.setItem key {raw_key!r} in {rel}")
                key = km.group(1)
                self.assertIn(key, allowed_storage_keys, f"unexpected localStorage key {key!r} in {rel}")

    def test_airgap_dep_checker_script_and_clippy_env_guard(self):
        script_path = REPO / "scripts" / "check-airgap-deps.py"
        loader = importlib.machinery.SourceFileLoader("check_airgap_deps", str(script_path))
        spec = importlib.util.spec_from_loader("check_airgap_deps", loader)
        mod = importlib.util.module_from_spec(spec)
        loader.exec_module(mod)

        clean_tree = "doc-kit-studio v0.9.0\ntokio v1.54.1 bytes,default,fs,io-util,rt,rt-multi-thread,sync\ntauri v2.13.0 default\n"
        self.assertEqual(mod.find_forbidden_deps(clean_tree, "aarch64-apple-darwin"), [])

        bad_tree = "doc-kit-studio v0.9.0\nsocket2 v0.5.7 all\ntokio v1.54.1 bytes,net,rt\nreqwest v0.12.0 default\n"
        self.assertEqual(
            mod.find_forbidden_deps(bad_tree, "x86_64-pc-windows-msvc"),
            [
                "x86_64-pc-windows-msvc:reqwest",
                "x86_64-pc-windows-msvc:socket2",
                "x86_64-pc-windows-msvc:tokio[net]",
            ],
        )

        makefile_text = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(
            makefile_text,
            r"(?m)^lint-rust:[^\n]*\n(?:\t[^\n]*\n)*?\t[^\n]*scripts/check-airgap-deps\.py",
            "Makefile lint-rust target must invoke scripts/check-airgap-deps.py",
        )

        clippy_toml = (REPO / "clippy.toml").read_text(encoding="utf-8")
        self.assertIn("std::env::set_var", clippy_toml)
        self.assertIn("std::env::remove_var", clippy_toml)


class TestDesktopIpcContracts(unittest.TestCase):
    @staticmethod
    def _extract_balanced(text: str, open_idx: int, open_ch: str, close_ch: str, quotes: str = "'\"`") -> str:
        assert text[open_idx] == open_ch
        depth = 0
        i = open_idx
        while i < len(text):
            ch = text[i]
            if ch in quotes:
                i = end_of_quoted_string(text, i)
                continue
            comment_end = end_of_js_comment(text, i)
            if comment_end is not None:
                i = comment_end
                continue
            if ch == open_ch:
                depth += 1
            if ch == close_ch:
                depth -= 1
            if ch == close_ch and depth == 0:
                return text[open_idx + 1 : i]
            i += 1
        raise AssertionError(f"unbalanced {open_ch}{close_ch} starting at {open_idx}")

    @staticmethod
    def _split_top_level(text: str, quotes: str = "'\"`") -> list:
        parts = []
        segment_start = 0
        depth = 0
        i = 0
        while i < len(text):
            ch = text[i]
            if ch in quotes:
                i = end_of_quoted_string(text, i)
                continue
            if ch in "({[<":
                depth += 1
            elif ch in ")}]>":
                depth = max(0, depth - 1)
            elif ch == "," and depth == 0:
                parts.append(text[segment_start:i].strip())
                segment_start = i + 1
            i += 1
        parts.append(text[segment_start:].strip())
        return [part for part in parts if part]

    @staticmethod
    def _snake_to_camel(name: str) -> str:
        parts = name.split("_")
        return parts[0] + "".join(p.capitalize() for p in parts[1:])

    def _parse_js_object_keys(self, obj_literal: str) -> set:
        s = obj_literal.strip()
        self.assertTrue(s.startswith("{") and s.endswith("}"), f"expected JS object literal, got {s!r}")
        inner = self._extract_balanced(s, 0, "{", "}")
        keys = set()
        for entry in self._split_top_level(inner):
            colon_idx = index_of_the_top_level_colon(entry)
            key_or_es6_shorthand_identifier = entry[:colon_idx].strip() if colon_idx != -1 else entry.strip()
            raw_key = key_or_es6_shorthand_identifier.strip("'\"")
            self.assertRegex(raw_key, r"^[A-Za-z_$][\w$]*$", f"unexpected JS object key {raw_key!r} in {entry!r}")
            keys.add(raw_key)
        return keys

    def _parse_js_object_top_level_members(self, obj_body: str) -> set:
        members = set()
        depth = 0
        i = 0
        while i < len(obj_body):
            ch = obj_body[i]
            if ch in ("'", '"', "`"):
                i = end_of_quoted_string(obj_body, i)
                continue
            comment_end = end_of_js_comment(obj_body, i)
            if comment_end is not None:
                i = comment_end
                continue
            member = re.match(r"(?:async\s+)?([A-Za-z_$][\w$]*)\s*(?:\(|:)", obj_body[i:]) if depth == 0 else None
            if member:
                members.add(member.group(1))
                i += member.end() - 1
                continue
            if ch in "({[":
                depth += 1
            elif ch in ")}]":
                depth = max(0, depth - 1)
            i += 1
        return members

    def _ipc_argument_keys(self, fn_name: str, param_text: str) -> set:
        keys = set()
        for param in self._split_top_level(param_text, quotes='"'):
            self.assertIn(":", param, f"unexpected Rust param syntax {param!r} in {fn_name}")
            pname, ptype = [s.strip() for s in param.split(":", 1)]
            if any(tok in ptype for tok in ("tauri::State", "tauri::AppHandle", "tauri::Window", "tauri::WebviewWindow")):
                continue
            keys.add(self._snake_to_camel(pname))
        return keys

    def _tauri_commands_with_webview_params_and_body(self, cmd_src: str) -> dict:
        commands = {}
        for m in re.finditer(r"#\[tauri::command\]\s*pub\s+(?:async\s+)?fn\s+([a-z_][a-z0-9_]*)\s*\(", cmd_src):
            param_text = self._extract_balanced(cmd_src, m.end() - 1, "(", ")", quotes='"')
            body_open = cmd_src.index("{", m.end() + len(param_text))
            body = self._extract_balanced(cmd_src, body_open, "{", "}", quotes='"')
            params = [p.split(":", 1)[0].strip() for p in self._split_top_level(param_text, quotes='"')]
            webview = [p for p in params if self._snake_to_camel(p) in self._ipc_argument_keys(m.group(1), param_text)]
            commands[m.group(1)] = (webview, body)
        return commands

    @staticmethod
    def _names_a_path(param: str, body: str) -> bool:
        if re.fullmatch(r"path|root|dir|folder|file|\w+_(?:path|root|dir|folder|file)", param):
            return True
        return re.search(rf"\b(?:PathBuf::from|Path::new)\(&?{re.escape(param)}\b", body) is not None

    def test_every_desktop_command_that_takes_a_webview_path_authorizes_it_through_authorized_scope(self):
        cmd_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        commands = self._tauri_commands_with_webview_params_and_body(cmd_src)
        self.assertGreater(len(commands), 5)
        file_io = r"\b(?:read_verified|write_verified|write_explicit_atomic|list_markdown|search_files)\("
        with_a_path = {name: body for name, (webview, body) in commands.items() if any(self._names_a_path(p, body) for p in webview)}
        self.assertGreaterEqual(len(with_a_path), 3, sorted(commands))
        for name, (_webview, body) in commands.items():
            self.assertNotRegex(body, r"\b(?:std::)?fs::", f"{name}: file I/O goes through dockit_core, not std::fs")
        for name, body in with_a_path.items():
            grant = re.search(r"\.authorize_(?:read|write|dir)\(", body)
            self.assertIsNotNone(grant, f"{name} takes a path from the WebView: authorize it through AuthorizedScope")
            first_io = re.search(file_io, body)
            self.assertTrue(first_io is None or grant.start() < first_io.start(), f"{name}: authorize the path before any file I/O")
            self.assertNotIn("write_explicit_atomic(", body, f"{name}: a WebView path is never written without a grant")

    def _tauri_invoke_calls_with_a_literal_command_name(self, src: str) -> list:
        calls = []
        for m in re.finditer(r"\btauriInvoke\s*\(", src):
            args = self._split_top_level(self._extract_balanced(src, m.end() - 1, "(", ")"))
            literal_command_name = re.fullmatch(r"['\"]([a-z_][a-z0-9_]*)['\"]", args[0]) if args else None
            if not literal_command_name:
                continue
            arg_keys = self._parse_js_object_keys(args[1]) if len(args) >= 2 else set()
            calls.append((literal_command_name.group(1), arg_keys))
        return calls

    def test_tauri_commands_and_camelcase_arguments_match_studio_js(self):
        lib_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")

        hm = re.search(r"tauri::generate_handler!\s*\[", lib_src)
        self.assertIsNotNone(hm, "missing tauri::generate_handler![] in apps/desktop/src-tauri/src/lib.rs")
        handler_body = self._extract_balanced(lib_src, hm.end() - 1, "[", "]", quotes='"')
        registered = set(re.findall(r"commands::([a-z_][a-z0-9_]*)", handler_body))
        self.assertTrue(registered, "expected at least one registered Tauri command")

        camel_case_ipc_keys_by_command: dict = {}
        for m in re.finditer(r"#\[tauri::command\]\s*pub\s+(?:async\s+)?fn\s+([a-z_][a-z0-9_]*)\s*\(", cmd_src):
            param_text = self._extract_balanced(cmd_src, m.end() - 1, "(", ")", quotes='"')
            camel_case_ipc_keys_by_command[m.group(1)] = self._ipc_argument_keys(m.group(1), param_text)
        rust_params = camel_case_ipc_keys_by_command

        self.assertEqual(
            set(rust_params.keys()),
            registered,
            "#[tauri::command] definitions in commands.rs must match generate_handler![] in lib.rs",
        )

        js_calls: dict = {}
        for js_file in sorted((REPO / "packages" / "cli" / "studio" / "js").glob("*.js")):
            for cmd_name, arg_keys in self._tauri_invoke_calls_with_a_literal_command_name(js_file.read_text(encoding="utf-8")):
                js_calls.setdefault(cmd_name, []).append((js_file.name, arg_keys))
        self.assertEqual(
            set(js_calls.keys()),
            registered,
            f"Studio JS tauriInvoke commands {sorted(js_calls)} != Rust handlers {sorted(registered)}",
        )
        for cmd_name, calls in sorted(js_calls.items()):
            expected = rust_params[cmd_name]
            for fname, actual in calls:
                self.assertEqual(
                    actual,
                    expected,
                    f"IPC arg mismatch for {cmd_name!r} in {fname}: JS passed {sorted(actual)}, Rust expects {sorted(expected)}",
                )

    def test_studio_speaks_one_language_in_its_page_and_native_menus_issue_90(self):
        page = (REPO / "packages" / "cli" / "studio" / "index.html").read_text(encoding="utf-8")
        commands_js = (REPO / "packages" / "cli" / "studio" / "js" / "commands.js").read_text(encoding="utf-8")
        self.assertRegex(page, r'<html lang="en"', "the page starts in the base language; Studio sets <html lang> to the catalog it shows")
        self.assertIn("const commandLabel = c => ui(`command.${c.id}`);", commands_js, "Studio labels each command from the catalog")
        native = self._native_menu()["items"]
        self.assertIn("app-quit", native)
        catalogs = i18n_catalogs()
        for cid in sorted(set(native) - {"app-quit"}):
            for lang, catalog in catalogs.items():
                studio_text = catalog.get(f"studio.command.{cid}")
                self.assertEqual(
                    catalogs[lang][f"desktop.menu.{cid}"],
                    studio_text,
                    f"{lang}: native menu item {cid!r} reads differently from Studio's own menu and palette",
                )
        self.assertNotRegex(self._native_menu()["flat"], r"PredefinedMenuItem::\w+\(app,None", "OS-provided items need catalog text")

    def test_native_menu_ids_and_dk_native_bridge_match_studio_js(self):
        lib_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        app_js = (REPO / "packages" / "cli" / "studio" / "js" / "app.js").read_text(encoding="utf-8")
        commands_js = (REPO / "packages" / "cli" / "studio" / "js" / "commands.js").read_text(encoding="utf-8")

        accels = self._native_menu()["items"]
        menu_ids = set(accels)
        self.assertIn("app-quit", menu_ids)
        self.assertIsNotNone(re.search(r'id\s*==\s*"app-quit"', lib_src), "lib.rs must handle app-quit natively")
        expected_js_menu_ids = menu_ids - {"app-quit"}
        self.assertTrue(expected_js_menu_ids, "expected at least one JS-handled menu ID")

        table_start = commands_js.index("const COMMANDS = [")
        table = commands_js[table_start : commands_js.index("\n];", table_start)]
        rows = re.findall(r"^\s*\{\s*id:\s*'([^']+)'(.*)$", table, flags=re.M)
        all_ids = [cid for cid, _ in rows]
        self.assertEqual(len(all_ids), len(set(all_ids)), f"duplicate command ids: {sorted(all_ids)}")
        js_menu_ids = {cid for cid, rest in rows if re.search(r"\bmenu:\s*true\b", rest)}
        self.assertEqual(
            js_menu_ids,
            expected_js_menu_ids,
            f"menu IDs but app-quit must be the COMMANDS marked menu: true; JS-only={sorted(js_menu_ids - expected_js_menu_ids)}, Rust-only={sorted(expected_js_menu_ids - js_menu_ids)}",
        )

        nm = re.search(r"window\.__dkNative\s*=\s*\{", app_js)
        self.assertIsNotNone(nm, "missing window.__dkNative definition in packages/cli/studio/js/app.js")
        bridge_body = self._extract_balanced(app_js, nm.end() - 1, "{", "}")

        am = re.search(r"\baction\s*\(([^)]*)\)\s*\{", bridge_body)
        self.assertIsNotNone(am, "missing action(id) handler in window.__dkNative")
        action_body = self._extract_balanced(bridge_body, am.end() - 1, "{", "}")
        self.assertRegex(
            action_body, r"\brunCommand\(\s*" + re.escape(am.group(1).strip()) + r"\s*\)", "action(id) must dispatch through runCommand"
        )

        def to_spec(acc: str) -> str:
            if acc == "None":
                return ""
            parts = re.fullmatch(r'Some\("(.*)"\)', acc).group(1).replace("\\\\", "\\").split("+")
            names = {"CmdOrCtrl": "mod", "Shift": "shift", "Alt": "alt"}
            return "+".join([names[m] for m in parts[:-1]] + [parts[-1].lower()])

        self.assertEqual(set(accels), menu_ids, "could not read every menu item's accelerator from menu.rs")
        for cid, rest in rows:
            if cid not in js_menu_ids:
                continue
            km = re.search(r"keys:\s*\[\s*'((?:[^'\\]|\\.)*)'", rest)
            first = km.group(1).replace("\\\\", "\\") if km else ""
            self.assertEqual(
                first,
                to_spec(accels[cid]),
                f"{cid}: first key {first!r} != native accelerator {accels[cid]} (the menu owns that key; JS runs any other listed key)",
            )

        rust_bridge_calls = set(re.findall(r"window\.__dkNative\.([A-Za-z_$][\w$]*)\s*\(", lib_src))
        self.assertTrue(rust_bridge_calls, "expected at least one Rust->JS __dkNative call")
        js_bridge_methods = self._parse_js_object_top_level_members(bridge_body)
        self.assertEqual(
            rust_bridge_calls,
            js_bridge_methods,
            f"__dkNative bridge mismatch: Rust calls {sorted(rust_bridge_calls)}, JS defines {sorted(js_bridge_methods)}",
        )

    def test_non_unicode_launch_arguments_and_os_open_requests_reach_studio_once_and_report_extra_paths_issue_104(self):
        lib_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        app_js = (REPO / "packages" / "cli" / "studio" / "js" / "app.js").read_text(encoding="utf-8")
        desktop_src = lib_src + cmd_src
        self.assertNotRegex(desktop_src, r"\benv::args\(\)", "std::env::args() panics on a non-UTF-8 argument; use args_os()")
        self.assertIn("launch_request_from_args(std::env::args_os())", cmd_src)
        self.assertIn(".take_on_ready()", cmd_src, "an open request is held until the frontend asks")
        self.assertNotIn("PendingOpen", desktop_src, "the pending slot is replaced by dockit_core::OpenQueue")
        self.assertIn(".offer(", lib_src)
        self.assertNotRegex(lib_src, r"paths\.first\(\)|\bbreak;", "extra dropped/opened paths must be counted, not skipped")
        self.assertIn("OpenRequest::from_paths(", lib_src)
        self.assertRegex(lib_src, r"__dkNative\.open(?:Folder|File)\(\{json\}, \{opts\}\)", "Rust passes the count of unopened paths along")
        nm = re.search(r"window\.__dkNative\s*=\s*\{", app_js)
        bridge_body = self._extract_balanced(app_js, nm.end() - 1, "{", "}")
        self.assertRegex(bridge_body, r"openFolder\(payload, opts = \{\}\)")
        self.assertIn("noteIgnoredPaths(opts.ignored)", bridge_body)
        self.assertRegex(app_js, r"function noteIgnoredPaths\(n\)\s*\{[^}]*showToast\(")
        boot = app_js[app_js.index("get_initial_target") :]
        self.assertIn("noteIgnoredPaths(init.ignored)", boot[:600], "an initial target's extra paths are reported too")

    def test_file_work_runs_off_the_main_thread_and_studio_shows_limits_issue_98(self):
        lib_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        workspace_js = (REPO / "packages" / "cli" / "studio" / "js" / "workspace.js").read_text(encoding="utf-8")
        app_js = (REPO / "packages" / "cli" / "studio" / "js" / "app.js").read_text(encoding="utf-8")
        commands = re.findall(r"#\[tauri::command\]\s*pub\s+(async\s+)?fn\s+([a-z_][a-z0-9_]*)", cmd_src)
        self.assertTrue(commands)
        commands_that_only_store_a_bool = {"set_dirty_state"}
        for is_async, name in commands:
            if name not in commands_that_only_store_a_bool:
                self.assertTrue(is_async, f"{name} must be an async command (plain fn commands run on the main thread)")
        for blocking_call in (
            "read_verified(",
            "write_verified(",
            "open_target(",
            "list_markdown(",
            "search_files(",
            "build_folder_payload(",
        ):
            for m in re.finditer(re.escape(blocking_call), cmd_src):
                line = cmd_src[cmd_src.rfind("\n", 0, m.start()) + 1 : cmd_src.find("\n", m.start())]
                window = cmd_src[max(0, m.start() - 400) : m.start()]
                self.assertTrue(
                    "blocking(" in window or "spawn_blocking" in window or line.lstrip().startswith("pub fn open_request_target"),
                    f"{blocking_call} outside a blocking task in commands.rs: {line.strip()!r}",
                )
        self.assertRegex(
            lib_src,
            r"fn dispatch_request\([^)]*\) \{\s*tauri::async_runtime::spawn_blocking\(move \|\|",
            "OS opens (drop, Finder) are dispatched from a blocking task, not the event loop",
        )
        self.assertNotIn("build_folder_payload(", lib_src)
        self.assertNotIn("read_verified(", lib_src)
        self.assertIn("window.__dkNative.notice(", lib_src, "a failed OS open reaches the user")
        self.assertIn(
            'format!("{}: {}", request.path.display(), e.message(lang))', cmd_src, "a drive root or / has no file name: name the whole path"
        )
        self.assertRegex(app_js, r"notice\(message\)\s*\{\s*showToast\(")
        self.assertRegex(
            app_js,
            r"catch \(e\) \{ showToast\(ui\('toast\.openFailed', \{ error: errorText\(e\) \}\)\); \}",
            "Studio's own failed calls show a toast",
        )
        self.assertIn("const seq = ++projSeq;", workspace_js)
        self.assertIn("if (seq !== projSeq", workspace_js, "an answer to an older project search never overwrites a newer one")
        self.assertIn("res.truncated", workspace_js, "a capped project search listing says so")

    def test_project_search_outside_the_grant_is_an_error_toast_not_an_empty_no_matches_result_issue_87(self):
        cmd_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        workspace_js = (REPO / "packages" / "cli" / "studio" / "js" / "workspace.js").read_text(encoding="utf-8")
        m = re.search(r"pub async fn search_in_folder\([^)]*\) -> Result<Vec<SearchHit>, String> \{", cmd_src)
        self.assertIsNotNone(m)
        body = self._extract_balanced(cmd_src, m.end() - 1, "{", "}")
        grant = body.index(".authorize_dir(&p)")
        self.assertNotIn("return Ok(Vec::new())", body[: body.index("query.trim().is_empty()")])
        self.assertRegex(
            body[grant:], r"^\.authorize_dir\(&p\)\)\s*\.ok_or_else\(\|\| ScopeError::AccessDenied\.message\(setting\.get\(\)\)\)\?;"
        )
        self.assertRegex(workspace_js, r"catch \(e\) \{\s*hits = \[\];\s*if \(seq === projSeq\) showToast\(")

    def test_os_opens_ask_about_unsaved_edits_in_rust_once_before_replacing_the_workspace_grant_issue_96(self):
        lib_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        m = re.search(r"fn open_after_confirm\([^)]*\) \{", lib_src)
        self.assertIsNotNone(m, "lib.rs must route OS opens through open_after_confirm")
        body = self._extract_balanced(lib_src, m.end() - 1, "{", "}")
        self.assertIn(".is_dirty()", body)
        self.assertIn("discard_prompt(", body)
        self.assertLess(body.index(".is_dirty()"), body.index("dispatch_request("))
        self.assertEqual(lib_src.count("dispatch_request("), 1 + body.count("dispatch_request("), "only open_after_confirm dispatches")
        self.assertIn('\\"skipConfirm\\":{}', lib_src, "Studio does not ask a second time")
        self.assertIn("fn discard_prompt(", cmd_src)
        self.assertIn("discard_prompt(language(&app), kind.as_deref())", cmd_src)
        self.assertIn("ScopeError::RefusedRoot", cmd_src, "a refused drive, volume or home folder is reported as such")
        self.assertIn("is_refused_root(", cmd_src)
        workspace_js = (REPO / "packages" / "cli" / "studio" / "js" / "workspace.js").read_text(encoding="utf-8")
        fm = re.search(r"async function applyOpenedFolder\([^)]*\) \{", workspace_js)
        folder_body = self._extract_balanced(workspace_js, fm.end() - 1, "{", "}")
        self.assertRegex(folder_body, r"if \(pick && \(await openByPath\(")
        self.assertRegex(
            folder_body,
            r"setDocument\(\{ name: 'untitled\.md', text: presetText\('blank'\) \}\)",
            "a new folder that opens no document starts a blank one, not the replaced workspace's unsaveable path",
        )

    def test_the_rust_literal_scan_finds_japanese_and_english_prose_outside_test_modules_issue_114(self):
        source = (
            "fn a() -> &'static str { let q = '\"'; let c = '{'; \"ファイル\" }\n"
            'fn b() { let _ = r#"Raw text with "quotes" inside"#; let _ = "CmdOrCtrl+Shift+O"; }\n'
            'fn c() { let _ = "Line one \\\n    and more"; let _ = "{}: {e}"; let _ = "doc-kit"; }\n'
            'fn d() { x.expect("error while building"); let _ = "desktop.menu.file-new"; }\n'
            '#[cfg(test)]\nmod tests {\n    fn t() { let _ = "未保存"; if x { let _ = "no such key"; } }\n}\n'
            'fn e() { let _ = "Access denied: outside"; }\n'
        )
        self.assertEqual(
            user_facing_rust_literals(source),
            [(1, "ファイル"), (2, 'Raw text with "quotes" inside'), (3, "Line one and more"), (10, "Access denied: outside")],
        )

    def test_desktop_rust_ui_has_no_hard_coded_user_facing_text_issue_114(self):
        sources = [
            *sorted((REPO / "apps" / "desktop" / "src-tauri" / "src").glob("*.rs")),
            *sorted((REPO / "crates" / "dockit-core" / "src").glob("*.rs")),
        ]
        found = [
            f"{path.relative_to(REPO)}:{line}: {text!r}"
            for path in sources
            for line, text in user_facing_rust_literals(path.read_text(encoding="utf-8"))
        ]
        self.assertEqual(found, [], "menus, dialogs and errors take their text from packages/cli/i18n/*.json")

    def test_every_desktop_catalog_key_the_rust_code_names_exists_in_every_catalog_issue_114(self):
        catalogs = i18n_catalogs()
        rust = "\n".join(
            path.read_text(encoding="utf-8")
            for path in [
                *(REPO / "apps" / "desktop" / "src-tauri" / "src").glob("*.rs"),
                *(REPO / "crates" / "dockit-core" / "src").glob("*.rs"),
            ]
        )
        named = set(re.findall(r'"(desktop\.[a-z0-9.-]+)"', rust))
        self.assertGreater(len(named), 20)
        named |= set(self._native_menu()["keys"])
        for lang, catalog in catalogs.items():
            self.assertEqual(sorted(named - set(catalog)), [], f"{lang}.json lacks keys the desktop names")
        unused = sorted(k for k in catalogs["en"] if k.startswith("desktop.") and k not in named)
        self.assertEqual(unused, [], "a desktop.* key nobody reads")

    @staticmethod
    def _native_menu() -> dict:
        menu_src = (REPO / "apps" / "desktop" / "src-tauri" / "src" / "menu.rs").read_text(encoding="utf-8")
        flat = re.sub(r"\s+", "", menu_src)
        items = dict(re.findall(r'\bitem\(app,lang,"([^"]+)",(None|Some\("[^"]*"\)),?\)', flat))
        predefined = re.findall(r'PredefinedMenuItem::(\w+)\(app,Some\(&predefined\(app,lang,"([\w-]+)"\)\)', flat)
        titles = re.findall(r'SubmenuBuilder::new\(app,title\(lang,"([\w-]+)"\)\)', flat)
        keys = (
            [f"desktop.menu.{cid}" for cid in items]
            + [f"desktop.menu.predefined.{key}" for _, key in predefined]
            + [f"desktop.menu.title.{key}" for key in titles]
        )
        return {"flat": flat, "items": items, "predefined": predefined, "titles": titles, "keys": keys}

    def test_every_native_menu_item_title_and_os_item_reads_from_the_catalogs_in_every_language_issue_114(self):
        menu = self._native_menu()
        src = menu["flat"]
        self.assertGreaterEqual(len(menu["items"]), 25)
        self.assertEqual(len(menu["predefined"]), src.count("PredefinedMenuItem::"), "every OS-provided item gets catalog text")
        self.assertGreaterEqual(len(menu["predefined"]), 13)
        self.assertEqual(sorted(menu["titles"]), ["edit", "file", "help", "view", "window"])
        self.assertEqual(src.count("SubmenuBuilder::new("), len(menu["titles"]) + 1, "the app menu alone carries the app's own name")
        self.assertIn("SubmenuBuilder::new(app,app_name(app))", src)
        for function, key in menu["predefined"]:
            self.assertEqual(key, function.replace("_", "-"), f"PredefinedMenuItem::{function} reads its own key")
        keys = menu["keys"]
        catalogs = i18n_catalogs()
        self.assertEqual(sorted(catalogs), ["en", "ja"])
        for lang, catalog in catalogs.items():
            self.assertEqual([k for k in keys if not catalog.get(k, "").strip()], [], f"{lang}.json lacks native menu text")
        for key in keys:
            self.assertRegex(catalogs["ja"][key], JAPANESE_TEXT, f"ja.json {key} is Japanese")
            self.assertIsNone(JAPANESE_TEXT.search(catalogs["en"][key]), f"en.json {key} is English")
        self.assertIn(
            'letlabel=lang.fill(&format!("desktop.menu.{id}"),&[("app",&app_name(app))]);letmutb=MenuItemBuilder::with_id(id,label);', src
        )
        self.assertIn('lang.fill(&format!("desktop.menu.predefined.{name}"),&[("app",&app_name(app))],)', src)
        self.assertIn('lang.text(&format!("desktop.menu.title.{name}"))', src)

    def test_the_desktop_language_follows_the_os_locale_and_studio_set_language_rebuilds_the_menus_issue_114(self):
        src_dir = REPO / "apps" / "desktop" / "src-tauri" / "src"
        lib_src = (src_dir / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (src_dir / "commands.rs").read_text(encoding="utf-8")
        locale_src = re.sub(r"\s+", " ", (src_dir / "locale.rs").read_text(encoding="utf-8"))
        self.assertIn(".manage(LanguageSetting::new(locale::os_language()))", lib_src)
        self.assertIn("menu::build_app_menu(app.handle(),app.state::<LanguageSetting>().get())?", re.sub(r"\s+", "", lib_src))
        self.assertIn(
            '#[cfg(target_os = "macos")] fn os_locale_tags() -> Vec<String> { objc2_foundation::NSLocale::preferredLanguages() .iter()',
            locale_src,
        )
        self.assertIn('#[cfg(not(target_os = "macos"))] fn os_locale_tags() -> Vec<String> { Vec::new() }', locale_src)
        self.assertIn(
            "Language::negotiate( os_locale_tags() .into_iter() .chain(locale_tags_from_env(|name| std::env::var(name).ok())), )",
            locale_src,
        )
        m = re.search(r"pub async fn set_language\(([^)]*)\) -> Result<\(\), String> \{", cmd_src)
        self.assertIsNotNone(m, "Studio tells Rust its language through set_language")
        self.assertEqual(self._ipc_argument_keys("set_language", m.group(1)), {"lang"})
        body = self._extract_balanced(cmd_src, m.end() - 1, "{", "}")
        steps = ["Language::named(&lang)", ".set(language)", "build_app_menu(&app, language)", ".set_menu("]
        at = [body.find(step) for step in steps]
        self.assertNotIn(-1, at, dict(zip(steps, at)))
        self.assertEqual(at, sorted(at))
        for call in ("discard_prompt(", "handle_quit_request", "handle_close_request"):
            self.assertIn(call, lib_src + cmd_src)
        self.assertNotIn('"doc-kit Studio"', lib_src + cmd_src, "dialog titles read the product name from tauri.conf.json")
        with (REPO / "apps" / "desktop" / "src-tauri" / "Info.plist").open("rb") as f:
            plist = plistlib.load(f)
        self.assertIs(
            plist.get("CFBundleAllowMixedLocalizations"),
            True,
            "AppKit's own menu items (Close All, Start Dictation, Emoji & Symbols) and panels follow the OS language",
        )
        self.assertNotIn("CFBundleLocalizations", plist, "a new catalog in packages/cli/i18n needs no Info.plist edit")

    def test_desktop_crate_builds_no_mobile_scaffolding_no_library_and_only_the_icons_it_uses_issue_103(self):
        src_tauri = REPO / "apps" / "desktop" / "src-tauri"
        cargo = (src_tauri / "Cargo.toml").read_text(encoding="utf-8")
        self.assertRegex(cargo, r'(?m)^crate-type\s*=\s*\["rlib"\]\s*$')
        rust_src = "".join(p.read_text(encoding="utf-8") for p in sorted((src_tauri / "src").glob("*.rs")))
        for leftover in ("mobile_entry_point", 'target_os = "ios"', "cfg(mobile)"):
            self.assertNotIn(leftover, rust_src)
        conf = json.loads((src_tauri / "tauri.conf.json").read_text(encoding="utf-8"))
        listed = conf["bundle"]["icon"]
        on_disk = sorted("icons/" + p.name for p in (src_tauri / "icons").iterdir())
        self.assertEqual(sorted(listed), on_disk, "an icon file nobody references, or a referenced one that is missing")
        pngs = [p for p in listed if p.endswith(".png")]

        def png_width(rel: str) -> int:
            return int.from_bytes((src_tauri / rel).read_bytes()[16:20], "big")

        self.assertEqual(png_width(pngs[0]), max(png_width(p) for p in pngs), "Linux takes the window icon from the first PNG listed")


if __name__ == "__main__":
    unittest.main(verbosity=2)
