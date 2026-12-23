import sqlite3
import tempfile
import unittest
from pathlib import Path

from history_sync import connect, export, ingest, read


class HistoryTest(unittest.TestCase):
    def test_upgrade(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            db = connect(home)
            source = home/'old.db'
            src = sqlite3.connect(source)
            try:
                src.executescript("""
                    CREATE TABLE ModelConfig(id,name,provider,apiKey);
                    INSERT INTO ModelConfig VALUES ('m','Model','p','secret');
                    CREATE TABLE EvalRun(id,name,modelConfigId,createdAt,updatedAt,status,summary,parentRunId);
                    INSERT INTO EvalRun VALUES ('r','Run','m',1,2,'running',NULL,NULL);
                    CREATE TABLE ScenarioResult(id,evalRunId,scenarioId,startedAt,modelOutput,dimension,totalScore,environmentError,humanReviewRequired);
                    INSERT INTO ScenarioResult VALUES ('a','r','q',1,'private','d',25,0,0);
                """)
                ingest(db,source,'old')
                export(db,home)
                src.execute("UPDATE EvalRun SET status='completed',updatedAt=3")
                src.execute("INSERT INTO ScenarioResult VALUES ('b','r','q',2,'retry','d',50,0,0)")
                src.commit()
                ingest(db,source,'upgrade')
                ingest(db,source,'upgrade')
                export(db,home)
                run, = read(home/'index.json')['runs']
                self.assertEqual(run['status'],'completed')
                self.assertEqual(run['summary']['completedScenarios'],1)
                self.assertEqual(len(read(home/run['detail'])['questions']),2)
                for file in home.glob('*.json'):
                    self.assertNotRegex(file.read_text(),'secret|private')
                src.execute("UPDATE ScenarioResult SET modelOutput='changed'")
                src.execute("UPDATE EvalRun SET updatedAt=4")
                src.commit()
                with self.assertRaises(ValueError):
                    ingest(db,source,'conflict')
                self.assertEqual(db.execute('SELECT updatedAt FROM EvalRun').fetchone()[0],3)
            finally:
                src.close()
                db.close()


if __name__ == '__main__':
    unittest.main()
