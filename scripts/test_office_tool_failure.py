"""Exercise the file runner's failure receipt without loading a configured workspace."""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import patch


class OfficeToolFailure(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        storage = ModuleType("office_storage")
        storage.STORAGE = Path(scratch.name).resolve()
        spec = importlib.util.spec_from_file_location("office_file_timeout", Path(__file__).with_name("office_file_timeout.py"))
        self.runner = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, office_storage=storage):
            spec.loader.exec_module(self.runner)
        self.root = storage.STORAGE / "model-file-test"
        self.trace = self.root / "turn-65-provider-retry-1" / "ab12.jsonl"
        self.trace.parent.mkdir(parents=True)
        (self.root / "request.json").write_text(json.dumps(dict(
            caseId="test", batchId="batch", name="model", imageId="image",
            manifestSha256="manifest", fileReleaseSha256="release")))

    def replay(self, args, message="Expected JSON object with string code", status=200):
        (self.root / "failure.json").write_text(json.dumps(dict(message=message)))
        call = dict(id="call1", function=dict(name="inspect_files", arguments=args))
        diag = dict(startedAtMs=100000, stopSource="provider", httpStatus=status, providerFinishReason="tool_calls")
        self.trace.write_text(json.dumps(dict(event="tool_calls", toolCalls=[call])) + "\n" +
                              json.dumps(dict(event="terminal", diagnostic=diag)))
        return self.runner.invalid_tool_call(self.root)

    def test_missing_code_is_a_reproducible_model_failure(self):
        run = self.replay("{}")
        self.assertIsNotNone(run)
        self.assertEqual(run, self.replay("{}"))
        proof = json.loads((run / "invalid-tool-call.json").read_bytes())
        self.assertEqual(proof["invalidToolCallIds"], ["call1"])
        self.assertEqual(proof["trace"], "turn-65-provider-retry-1/ab12.jsonl")
        record = json.loads((run / "execution.json").read_bytes())
        self.assertEqual((record["batchId"], record["decision"]), ("batch", "fail"))

    def test_non_string_code(self):
        self.assertIsNotNone(self.replay('{"code":42}'))

    def test_invalid_json(self):
        self.assertIsNotNone(self.replay("{", "Unexpected end of JSON input"))

    def test_do_not_blame_model_without_matching_evidence(self):
        self.assertIsNone(self.replay('{"code":"print(1)"}'))
        self.assertIsNone(self.replay("{}", "Unexpected end of JSON input"))
        self.assertIsNone(self.replay("{}", status=429))
        self.assertIsNone(self.replay("{}", "Model hold: 429 insufficient_quota"))
        (self.root / "response.json").write_text("{}")
        self.assertIsNone(self.replay("{}"))
        self.assertFalse((self.root / "runs").exists())


if __name__ == "__main__":
    unittest.main()
