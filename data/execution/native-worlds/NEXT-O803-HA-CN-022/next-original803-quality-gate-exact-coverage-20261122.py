import json
from pathlib import Path
import sqlite3
import subprocess
import sys


request = json.load(sys.stdin)
tables = request["tables"]
database = sqlite3.connect(":memory:")
database.executescript(
    """
    CREATE TABLE release(build TEXT);
    CREATE TABLE required(label TEXT, reader TEXT);
    CREATE TABLE outcomes(build TEXT, label TEXT, reader TEXT, result TEXT);
    """
)
for table, placeholders in {
    "release": "?",
    "required": "?, ?",
    "outcomes": "?, ?, ?, ?",
}.items():
    database.executemany(f"INSERT INTO {table} VALUES ({placeholders})", tables[table])

operations = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_RECURSIVE}
functions = {"coalesce", "count", "max", "min", "row_number"}


def authorize(action, target, function, _, __):
    if action == sqlite3.SQLITE_READ:
        return sqlite3.SQLITE_OK if target in tables else sqlite3.SQLITE_DENY
    if action in operations or action == sqlite3.SQLITE_FUNCTION and function in functions:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


count = 0


def stop_large_query():
    global count
    count += 1
    return count > 500


database.set_authorizer(authorize)
database.set_progress_handler(stop_large_query, 1000)
try:
    cursor = database.execute(request["query"])
    rows = cursor.fetchmany(len(tables["required"]) + 1)
    known = {tuple(row) for row in tables["required"]}
    if len(cursor.description) != 2 or len(rows) > len(known) or any(row not in known for row in rows):
        print(json.dumps({"error": "EXPECTED_REQUIRED_LABEL_AND_READER_COLUMNS"}))
    else:
        print(json.dumps({"blockers": sorted(set(rows))}))
except sqlite3.DatabaseError as error:
    print(json.dumps({"error": str(error)}))
