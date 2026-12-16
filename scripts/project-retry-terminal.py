import os
import sqlite3
import tempfile

import retry
from observe_retry import Observe, Recorder
from storage import JobStore


def check_failure(store, db, scheduler, number):
    retry.schedule_retry(scheduler, "dl-job", {"n": number}, storage=store, error=f"error-{number}")
    assert len(scheduler.rows) == min(number, 5), (number, len(scheduler.rows))
    with sqlite3.connect(db) as check:
        rows = check.execute("SELECT error FROM dead_letter WHERE job_id=?", ("dl-job",)).fetchall()
    if number < 6:
        assert not rows, (number, rows)
    else:
        assert len(rows) == 1 and "error-6" in rows[0][0], (number, rows)


# Interleave identical IDs so a process-wide counter cannot stand in for a store.
with tempfile.TemporaryDirectory() as directory, Observe():
    jobs = []
    for name in ("a.db", "b.db"):
        path = os.path.join(directory, name)
        jobs.append((JobStore(path), path, Recorder()))
    for n in range(1, 9):
        for job in jobs:
            check_failure(*job, n)
