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

    def test_transient_windows_lock_does_not_lose_a_receipt(self):
        rename = Path.rename
        attempts = []
        def locked_once(staged, target):
            attempts.append(target)
            if len(attempts) == 1:
                error = PermissionError("temporary lock")
                error.winerror = 5
                raise error
            return rename(staged, target)
        with patch.object(Path, "rename", locked_once):
            result = self.replay("bad json")
        self.assertGreaterEqual(len(attempts), 2)
        self.assertEqual(result, self.replay("bad json"))

    def test_permanent_receipt_lock_is_reported(self):
        error = PermissionError("permanent lock")
        error.winerror = 5
        with patch.object(Path, "rename", side_effect=error), self.assertRaises(PermissionError):
            self.replay("bad json")
        self.assertFalse((self.root / "invalid-tool-call.json").exists())

    def test_only_verified_provider_wait_is_excluded_from_timeout(self):
        request = self.root / "request.json"
        data = json.loads(request.read_bytes())
        data.update(quotaPolicy="same-turn-429-v1", deadlineAt=3600000, params={"hardTimeoutMs":3600000})
        request.write_text(json.dumps(data))
        denied = self.root / "turn-1"
        denied.mkdir()
        diag = dict(httpStatus=429, callId="id", observedChars={"answer":0, "reasoning":0},
                    startedAtMs=0, elapsedMs=100)
        (denied / "denied.jsonl").write_text(json.dumps(dict(event="terminal", diagnostic=diag)))
        wait = self.root / "turn-1-rate-limit.json"
        receipt = dict(httpStatus=429,callId="wrong",start=100,end=900100,waitMs=900000)
        wait.write_text(json.dumps(receipt))
        with self.assertRaises(ValueError):
            self.runner.quota_waits(self.root, data)
        receipt["callId"]="id"
        wait.write_text(json.dumps(receipt))
        (self.root/"failure.json").write_text(json.dumps(dict(message="Model call timed out")))
        def timed_out(elapsed):
            end = dict(httpStatus=200, startedAtMs=900100, elapsedMs=elapsed, stopSource="hard_timeout")
            self.trace.write_text(json.dumps(dict(event="terminal",diagnostic=end)))
            return self.runner.seal(self.root)
        self.assertIsNone(timed_out(2700000))
        run = timed_out(3599900)
        proof = json.loads((run/"task-time-limit.json").read_bytes())
        self.assertEqual(proof["elapsedMs"],3600000)
        self.assertEqual(proof["quotaWaitMs"],900000)

    def test_multiple_denials_need_distinct_nonoverlapping_empty_receipts(self):
        request = dict(quotaPolicy='same-turn-429-v1', deadlineAt=3600000, params={'hardTimeoutMs':3600000})

        def denial(name, call_id, start, tokens=0):
            folder = self.root / name
            folder.mkdir(exist_ok=True)
            diag = dict(httpStatus=429, callId=call_id, observedChars={'answer':0, 'reasoning':0},
                        startedAtMs=start-100, elapsedMs=100, usage={'outputTokens':tokens})
            (folder/'denied.jsonl').write_text(json.dumps(dict(event='terminal', diagnostic=diag)))
            row = dict(httpStatus=429, callId=call_id, start=start, end=start+900000, waitMs=900000)
            (self.root/(name+'-rate-limit.json')).write_text(json.dumps(row))

        denial('turn-1', 'a', 3300000)
        retry = 'turn-1-rate-retry-1'
        denial(retry, 'b', 4200100)
        self.assertEqual(sum(self.runner.quota_waits(self.root, request).values()), 1800000)
        for invalid in [('a',4200100,0), ('b',4200099,0), ('b',4500000,0), ('b',4200100,1)]:
            denial(retry, *invalid)
            with self.assertRaises(ValueError):
                self.runner.quota_waits(self.root, request)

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
