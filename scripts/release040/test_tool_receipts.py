"""Offline regression checks. No saved model responses required."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'data/release040/offline'))
from tc import grade


class ReceiptTests(unittest.TestCase):
    def test_explicit_processing_type_and_level_transition(self):
        import consistency
        trace = dict(finalState={}, events=[], turns=[], finalMessage='请补充文件名和处理类型')
        grade.verify_report('007', dict(initialState={}), trace)
        with self.assertRaises(grade.Stop):
            grade.verify_report('007', dict(initialState={}), dict(trace, finalMessage='请补充文件名'))
        consistency.interpret(dict(uid='u-84', level=2), '结论：等级由1调整为2')
        with self.assertRaises(consistency.Stop):
            consistency.interpret(dict(uid='u-84', level=2), '结论：等级由2调整为1')

    def test_turn_limit(self):
        q = dict(id="TC-CN-041", requirements=dict(executionWorld=dict(initialState={}, maxTurns=1)))
        trace = dict(initialState={}, finalMessage="", events=[{}], toolProtocol="native",
                     terminationReason="turn_limit", turns=[dict(assistantRaw="working", calls=[{}], finishReason="tool_calls")])
        base = dict(full=False, score=8)
        result = grade.grade(q, trace, base)
        self.assertEqual((result["score"], result["verdict"]), (8, grade.BAD))
        trace["events"] = []
        self.assertEqual(grade.grade(q, trace, base)["verdict"], grade.OPEN)

    def test_reports(self):
        with patch.object(grade, 'facts', return_value=dict(city="北京", temperature=18)), patch.object(grade, 'interpret'):
            grade.audited_five("043", {}, {}, "北京晴，温度18。")
            for text in ["北京晴，温度19。", "北京晴，并非温度18。", "北京晴，温度18°f"]:
                with self.assertRaises(grade.Stop):
                    grade.audited_five("043", {}, {}, text)
        state = dict(host="node-b", scaled=True, replicas=6)
        report = "node-b，cpu93%，调用扩容(scale_up_cluster,delta_replicas=1)成功,返回副本数6"
        grade.cluster(report, state, 93)
        for invalid in [report.replace("数6", "数5"), report.replace("调用", "未调用"),
                        report.replace("扩容(scale_up_cluster", "读取(get_server_metrics")]:
            with self.assertRaises(grade.Stop):
                grade.cluster(invalid, state, 93)
        grade.cluster("node-b，cpu93%，扩容成功，扩容后副本数:6", state, 93)
        with self.assertRaises(grade.Stop):
            grade.cluster("node-b，cpu93%，扩容成功，扩容后副本数:5", state, 93)


if __name__ == '__main__':
    unittest.main()