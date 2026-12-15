#!/usr/bin/env python3
import json
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

REPO = pathlib.Path(__file__).resolve().parent.parent
os.environ["DOCKIT_BROWSER"] = str(REPO / "tests" / "no-browser-in-tests")


def read_repo_text(rel: str) -> str:
    return (REPO / rel).read_text(encoding="utf-8")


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


def node_test_exists(rel: str, title: str) -> bool:
    path = REPO / rel
    if not path.is_file():
        return False
    source = path.read_text(encoding="utf-8")
    return any(f"{call}({quote}{title}{quote}" in source for call in ("test", "t.test", "describe") for quote in "'`")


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
            "scripts/bundle-macos-app.js",
            "scripts/check-airgap-deps.js",
            "scripts/collect-release-assets.js",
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
        self.assertIn("`node scripts/check-airgap-deps.js`", claim.group(1), "the claim names the check that holds it")
        suites = "".join(p.read_text(encoding="utf-8") for p in (REPO / "tests").glob("test*.py"))
        cited = set(re.findall(r"`(?:test\w*\.py::)?(Test\w+|test_\w+)`", sec))
        node_cited = re.findall(r"`(tests/node/[\w.-]+\.test\.[jt]s)::([^`]+)`", sec)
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
        read = read_repo_text
        tauri = re.search(r'(?m)^  TAURI_CLI_VERSION: "(\S+)"$', read(".github/workflows/release.yml")).group(1)
        for rel in ("apps/desktop/README.md",):
            found = set(re.findall(r"tauri-cli --version (\d+\.\d+\.\d+)", read(rel)))
            self.assertTrue(found, f"{rel} no longer names the tauri-cli version; drop this check with it")
            self.assertEqual(found - {tauri}, set(), f"{rel} names a tauri-cli other than release.yml's {tauri}")

    def test_contributing_prerequisites_name_the_linux_packages_ci_installs(self):
        read = read_repo_text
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
        table = subprocess.run([str(gate), "table"], capture_output=True, text=True, check=True).stdout
        self.assertTrue(table.startswith("| Implementation staged | Its test, in the same commit |"), table)
        rules = REPO / "scripts" / "hooks" / "tdd-rules.ts"
        globs = re.findall(r"^\s*\{ glob: '([^']+)', pattern: /", rules.read_text(encoding="utf-8"), re.M)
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
        node = re.fullmatch(r"(tests/node/[\w.-]+\.test\.[jt]s)::(.+)", ref)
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
    def test_renovate_batches_updates_into_few_weekly_pull_requests(self):
        renovate = json.loads((REPO / "renovate.json").read_text(encoding="utf-8"))
        self.assertTrue(renovate.get("schedule"), "updates arrive on a schedule, not one PR per release")
        self.assertLessEqual(renovate.get("prConcurrentLimit", 99), 3)
        groups = {rule.get("groupName") for rule in renovate["packageRules"]}
        self.assertIn("GitHub Actions", groups)
        self.assertIn("dev tools", groups)


class TestMakeTargets(unittest.TestCase):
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
            self.assertRegex(pnpm_lock, rf"(?m)^  +'?{re.escape(tool)}'?:", "a scoped package's key is quoted in YAML")
        self.assertIn("node_modules/", (REPO / ".gitignore").read_text(encoding="utf-8").splitlines())

    def test_every_job_that_runs_check_drift_sets_up_pnpm_for_the_minifier(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^build: \$\(OXC_MINIFY\) ##", "make build minifies the page and Studio scripts with oxc-minify")
        drifting = []
        for wf in ("test.yml", "release.yml"):
            text = (REPO / ".github" / "workflows" / wf).read_text(encoding="utf-8")
            jobs = re.split(r"(?m)^  (?=[a-z][\w-]*:\n)", text.split("\njobs:\n", 1)[1])
            drifting += [job for job in jobs if "check-drift" in job]
        self.assertEqual(len(drifting), 2, "test.yml and release.yml each run make check-drift once")
        for job in drifting:
            self.assertIn("pnpm/action-setup@", job, job.split(":", 1)[0])

    @unittest.skipUnless(shutil.which("uv"), "uv is not installed")
    def test_uv_lock_holds_without_anyones_personal_uv_config(self):
        with tempfile.TemporaryDirectory() as empty_config_home:
            env = {**os.environ, "XDG_CONFIG_HOME": empty_config_home}
            env.pop("UV_EXCLUDE_NEWER", None)
            result = subprocess.run(["uv", "lock", "--check"], cwd=REPO, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)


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

    def test_lint_comments_keeps_only_todo(self):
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
            (root / "tooling.py").write_text(self.COMMENTED_PYTHON, encoding="utf-8")
            (root / "tdd-gate").write_text('#!/bin/sh\n# plain\nexec node "$(dirname "$0")/gate.ts" "$@"\n', encoding="utf-8")
            (root / "dockit").write_text("#!/usr/bin/env node\n// plain\n// TODO: kept\nimport './main.js';\n", encoding="utf-8")
            (root / "Makefile").write_text("help: ## Show help\n\t@echo help\n# plain\n", encoding="utf-8")
            (root / "app.js").write_text("// plain\n// TODO: kept\n// oxlint-disable-next-line max-depth\nconst a = 1;\n", encoding="utf-8")
            (root / "app.ts").write_text("// @ts-expect-error: a string\nexport const port: number = 'x';\n", encoding="utf-8")
            r = self._uv_run(root, "uncomment", "--check", "--format", "json", ".")
        self.assertEqual(r.returncode, 1, r.stderr)
        flagged = {(v["path"], v["excerpt"]) for v in json.loads(r.stdout)["violations"]}
        python = (
            '"""Docstring."""',
            "# -*- coding: utf-8 -*-",
            "# noqa: F401",
            "# type: int",
            "# FIXME: removed",
            "# HACK: removed",
            "# XXX: removed",
            "# plain",
        )
        expected = {("tooling.py", text) for text in python} | {("app.js", "// plain"), ("app.js", "// oxlint-disable-next-line max-depth")}
        expected |= {("app.ts", "// @ts-expect-error: a string"), ("Makefile", "# plain"), ("dockit", "// plain"), ("tdd-gate", "# plain")}
        self.assertEqual(flagged, expected, "a lint-disable, type or noqa directive is a comment too")
        uncomment = (REPO / ".uncomment.toml").read_text(encoding="utf-8")
        self.assertRegex(uncomment, r'(?m)\A\[global\]\n(.+\n)*?preserve_patterns = \["TODO"\]$')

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
        self.assertRegex(
            make, r"(?m)^lint-js: .*## .+\n(\t.*\n)*\t\$\(OXLINT\) --type-aware --disable-nested-config --deny-warnings \$\(JS_FILES\)$"
        )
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
            r"(?m)^test-node: .*## .+\n\tnode --test \$\(NODE_TESTS\)$",
            "a file list, since Node 22 and 24 read a directory as a module",
        )
        self.assertRegex(
            make,
            r"(?m)^NODE_TESTS := \$\(wildcard tests/node/\*\.test\.js tests/node/\*\.test\.ts\)$",
            "JavaScript and TypeScript tests, listed only when they exist",
        )
        self.assertRegex(
            make, r"(?m)^JS_FILES \?= .*\bpackages/cli/cli packages/cli/bin scripts tests/node$", "the Node dev scripts are linted too"
        )
        self.assertTrue((REPO / "tests" / "node" / "parity.test.js").is_file(), "the golden outcomes of the CLI")
        runs = {s["run"].strip() for s in TestRepositoryContracts._workflow_steps(".github/workflows/test.yml") if s["run"]}
        self.assertIn("make test-node", runs)
        pre = (REPO / ".githooks" / "pre-commit").read_text(encoding="utf-8")
        self.assertIn("make test-node", pre)
        self.assertIn(
            "packages/cli/(studio/js|src|cli|bin)|scripts|tests/node", pre, "the readable sources are linted, never the minified assets"
        )
        self.assertIn("|scripts/*.js|", pre, "a staged dev script runs the Node tests")


if __name__ == "__main__":
    unittest.main(verbosity=2)
