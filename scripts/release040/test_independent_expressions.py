import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class IndependentExpressions(unittest.TestCase):
    def test_broken_expression_does_not_hide_other_target(self):
        task = Path(__file__).resolve().parents[2] / 'data/execution/offline-scoring/NEXT-O803-RM-CN-019'
        contract = task / 'contract.json'
        ref = json.loads(contract.read_bytes())['reference']
        for key in ['all', 'primitive', None]:
            with self.subTest(key=key), tempfile.TemporaryDirectory() as tmp:
                answer = dict(ref)
                if key:
                    answer[key] = '1/(1-t'
                src, out = Path(tmp) / 'answer', Path(tmp) / 'score'
                src.write_text(json.dumps(answer), encoding='utf8')
                subprocess.run([sys.executable, '-B', str(task / 'grade-v041.py'), str(contract), str(src), str(out)],
                               check=True, capture_output=True, timeout=60)
                result = json.loads(out.read_bytes())
                self.assertEqual(result['score'], 50 if key else 100)
                self.assertEqual([x['target'] for x in result['cases'] if not x['passed']], [key] if key else [])


if __name__ == '__main__':
    unittest.main()
