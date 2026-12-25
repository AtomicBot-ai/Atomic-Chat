"""Small offline regression cases for the candidate policy."""

import hashlib
import json
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

policy = runpy.run_path(str(Path(__file__).with_name("check_candidate.py")))
findings = policy["findings"]
check_versions = policy["check_versions"]


class CandidateTest(unittest.TestCase):
    def test_find_renamed_adapter_with_whitespace_changes(self):
        for body in [
            b"normalize_function_schema (" + b"Some(&child))",
            b"normalizeFunctionSchema" + b"(\n child )",
            b"GGML_UNSUPPORTED_OP_MARKERS" + b".every(test)",
            b"const guidance: Record<string, unknown> =" + b"{txt_cfg: request.cfgScale}",
            b"if (policy === 'group')" + b" return ['--offload-to-cpu']",
            b"for (const flag of ['--lora-model-dir'," + b"'--hires-upscalers-dir'])",
            b"You are operating inside " + b"Atomic Chat. Follow the user",
            b"for(const flag of flags){if(skip){" + b"skip=false; continue}}",
        ]:
            with self.subTest(body=body):
                self.assertTrue(list(findings("new/path.ts", body)))

    def test_content_and_paths_have_different_roles(self):
        publisher = b"Unsloth"
        self.assertEqual(list(findings("docs/decisions/new.md", publisher + b" Studio")), [])
        self.assertEqual(list(findings("history.md", b"studio/" + b"backend/core/inference/old.py")), [])
        self.assertEqual(list(findings("models.json", publisher + b"/example-GGUF")), [])
        self.assertEqual(list(findings("schema.rs", b"pub fn normalize_function_schema() {}")), [])
        self.assertEqual(list(findings("history.md", b"[Issue #523](../report)")), [])

    def test_license_notices_require_source_review(self):
        for notice in (
            b"// SPDX-License-Identifier: AGPL-3.0-only",
            b"# SPDX-License-Identifier: (MIT OR AGPL-3.0-or-later)",
            b"/* License: agpl-3.0 */",
            b"// This file is licensed under AGPL-3.0-only",
            b"// GNU Affero General Public License",
        ):
            with self.subTest(notice=notice):
                self.assertTrue(list(findings("vendor/new.TSX", notice)))
                self.assertEqual(list(findings("docs/licenses.md", notice)), [])
        self.assertEqual(list(findings("new.rs", b"// SPDX-License-Identifier: MIT")), [])

    def test_fingerprints_are_local_and_ignore_formatting(self):
        sample = b"example(" + b"z" * (policy["WINDOW"] - 8)
        entry = (b"example(", hashlib.sha256(sample).hexdigest(), "example")
        with patch.dict(findings.__globals__, RETIRED=[entry]):
            self.assertEqual(list(findings("lib/a.ts", b"Example(other)")), [])
            renamed = b"example(other)\n" + sample.upper().replace(b"(", b" (\n") + b");"
            self.assertEqual(list(findings("lib/b.ts", renamed)), ["retired example"])

    def test_review_new_package_terms_without_relicensing_existing_packages(self):
        changed = policy["new_agpl_package"]
        agpl = json.dumps({"license": "AGPL-3.0-only"}).encode()
        mit = b'{"license":"MIT"}'
        self.assertTrue(changed(agpl, None))
        self.assertTrue(changed(agpl, mit))
        self.assertFalse(changed(agpl, agpl))
        self.assertFalse(changed(mit, None))

    def test_conflict_markers(self):
        self.assertTrue(list(findings("README.md", b"<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n")))

    def fixture(self):
        return {
            "package.json": b'{"atomicCore":{"repo":"AtomicBot-ai/atomic-chat-core","version":"0.26.6"}}',
            "src-tauri/tauri.conf.json": b'{"version":"2.7.2"}',
            "web-app/package.json": b'{"version":"2.7.2","dependencies":{"@atomic-chat/core":"0.26.6"}}',
            "yarn.lock": b'resolution: "@atomic-chat/core@npm:0.26.6"\n"@atomic-chat/core": "npm:0.26.6"',
            "README.md": b"\n".join(
                f'href="https://github.com/AtomicBot-ai/Atomic-Chat/releases/download/v2.7.2/Atomic.Chat_2.7.2_{suffix}"'.encode()
                for suffix in policy["INSTALLERS"]
            ),
        }

    def test_pins_and_badges(self):
        files = self.fixture()
        self.assertEqual(list(check_versions(files, files)), [])
        for key in files:
            changed = files.copy()
            changed[key] = files[key].replace(b"0.26.6", b"0.26.4").replace(b"2.7.2", b"2.6.6")
            with self.subTest(key=key):
                self.assertTrue(list(check_versions(changed, {})))
        with self.assertRaises(ValueError):
            list(check_versions({**files, "README.md": b""}, {}))

    def test_newer_base_and_alternate_binary_source(self):
        files = self.fixture()
        newer = {
            k: v.replace(b"0.26.6", b"0.27.0").replace(b"2.7.2", b"2.7.3") for k, v in files.items()
        }
        self.assertEqual(len(list(check_versions(files, newer))), 3)
        package = json.loads(files["package.json"])
        package["atomicCore"]["baseUrl"] = "https://example.invalid"
        files["package.json"] = json.dumps(package).encode()
        self.assertTrue(list(check_versions(files, {})))


if __name__ == "__main__":
    unittest.main()
