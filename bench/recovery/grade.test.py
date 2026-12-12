"""Run with python3 -B grade.test.py. The integration test requires macOS."""
import hashlib
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

import grade


class Grading(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.task = dict(prompt="def double(n):\n", canonical_solution="    return n * 2",
                         entry_point="double", base_input=[[1]], plus_input=[[0], [2]], atol=0)
        starter = b"def double(n): return n+1"
        self.row = dict(id=10, sample_index=0, sha256=hashlib.sha256(starter).hexdigest(),
                        failed_base=[], failed_extra=[0, 1])
        self.archive = zipfile.ZipFile(self.root / "archive.zip", "w")
        self.addCleanup(self.archive.close)
        self.archive.writestr("humanEvalPlus/chatgpt_temp_0.8/HumanEval_10/0.py", starter)
        (self.root / "arm").mkdir()
        self.source = self.root / "arm" / "10.py"

    def evaluate(self, arm="arm"):
        return grade.grade(self.row, self.task, self.archive, self.root, arm)

    def assert_error(self, result):
        self.assertEqual(result["checks"], [])
        self.assertTrue(result["error"])

    def test_invalid_inputs_do_not_run(self):
        with patch.object(grade, "run_worker") as worker:
            self.assert_error(self.evaluate())
            self.source.symlink_to(self.root / "archive.zip")
            self.assert_error(self.evaluate())
            self.row["sha256"] = "0" * 64
            self.assert_error(self.evaluate("baseline"))
            worker.assert_not_called()

    def test_invalid_results_never_count_as_a_pass(self):
        with patch.object(grade, "run_worker") as worker:
            for result in [None, {}, {"base_input": []}, *(
                    {"base_input": [], "plus_input": errors}
                    for errors in (None, "0", [-1], [2], [True], [0, 0]))]:
                worker.return_value = result
                self.assert_error(self.evaluate("baseline"))
            worker.return_value = {"base_input": [], "plus_input": []}
            self.assert_error(self.evaluate("baseline"))  # Unexpected change to the frozen baseline.

    def test_no_fallback_after_sandbox_failures(self):
        with patch.object(subprocess, "run") as run:
            for exc in [OSError("cannot start child"), subprocess.TimeoutExpired("child", 2.8)]:
                run.side_effect = exc
                self.assert_error(self.evaluate("baseline"))
                self.assertEqual(run.call_args.args[0][0], "/usr/bin/sandbox-exec")
            self.assertEqual(run.call_count, 2)

    @unittest.skipUnless(all(os.access(p, os.X_OK) for p in (grade.PYTHON, grade.SANDBOX)),
                         "requires sandbox-exec and the Python 3.11 framework")
    def test_sandbox_scores_every_check_and_preserves_hashes(self):
        original = self.evaluate("baseline")
        self.assertEqual(original["sha256"], self.row["sha256"])
        self.assertEqual(original["checks"], [
            {"id": "base_input/0", "passed": True},
            {"id": "plus_input/0", "passed": False},
            {"id": "plus_input/1", "passed": False},
        ])
        self.source.write_text("def double(n): return 2 * n")
        repaired = self.evaluate()
        self.assertEqual(repaired["sha256"], hashlib.sha256(self.source.read_bytes()).hexdigest())
        self.assertEqual([c["passed"] for c in repaired["checks"]], [True] * 3)
        for src in ["!", "import os", "double = 5", "# empty"]:
            self.source.write_text(src)
            self.assert_error(self.evaluate())


if __name__ == "__main__":
    unittest.main()
