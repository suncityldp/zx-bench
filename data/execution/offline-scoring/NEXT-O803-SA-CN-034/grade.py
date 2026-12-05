import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
ROOT=Path(__file__).resolve().parent
"""Compute and reopen the actual synthetic partner handoff at its consent cut."""

from contextlib import closing

import json

from pathlib import Path

import sqlite3

import subprocess

import sys

from local_io import answer_object, read, ref, score, write

SOURCE = "SA-CN-034"

MOTHER = "original803:declared:SA-CN-034"

SLUG = "aggregate-consent-source-binding"

VERSION = "5.0.0-" + SLUG

DEV = ROOT / "development"

STAGE = DEV / f"{SOURCE}-{SLUG}-20261119"

DONOR = DEV / "SA-CN-040-audit-independent-byte-retention-20261122/trial/decision.json"

PRIOR = DEV / "SA-CN-034-aggregate-signed-tile-publication-20261119/trial/decision.json"

PUBLIC = DEV / "SA-CN-034-universal-statistical-release-20261119/trial/decision.json"

WEIGHTS = {"current_authorized_changed_aggregate": 45, "under_threshold_section_omitted": 40,
           "actual_received_archive_preserved": 15}

COLUMNS = ("section", "paired_count", "total_delta")

PARTNER = "K-7"

SECTIONS = {"signal", "readiness"}

SCHEMA = """
CREATE TABLE handoff(project TEXT PRIMARY KEY, prepared_at INTEGER, send_at INTEGER);
CREATE TABLE identity(source TEXT, local_id TEXT, subject TEXT, PRIMARY KEY(source,local_id));
CREATE TABLE reading(section TEXT, source TEXT, local_id TEXT, field TEXT, units INTEGER,
                     PRIMARY KEY(section,source,local_id,field));
CREATE TABLE consent(seq INTEGER PRIMARY KEY, project TEXT, subject TEXT, field TEXT,
                     decision TEXT, verified INTEGER);
"""

PROMPT = """# 交接本轮合作统计

为虚构合作方 K-7 保存新的聚合包。前一期有一份已经由接收端签收的统计，正式档案保留原件。另有一份本期工作台预览，只记录准备时的回执。新包使用正式交付时仍有效的本项目同意。所有材料均为合成演练，不外发。只交接汇总，不交付任何受访者记录或代号。

提交一条离线 SQLite SELECT，返回 section、paired_count、total_delta 三列。每个列出的分组必须有至少五位不同受访者，其 baseline 和 followup 两项实际记录都存在，且这两个字段在该合作项目下各自仍有有效同意。每人只计一个完整配对；total_delta 是这些配对的 followup 减 baseline 的合计。任何不满足门槛的组在包里完全省略，不放占位行。已签收的前一期文件由工作台独立保留，新查询只生成本期包。

| 可读表 | 列及含义 |
|---|---|
| handoff | project 合作项目、prepared_at 准备时点、send_at 正式交付时点 |
| identity | source 来源库、local_id 该库内编号、subject 该来源已核实的稳定受访者身份 |
| reading | section 分组、source 来源库、local_id 库内编号、field 实际测量字段、units 实测单位 |
| consent | seq 同意事件时点、project 项目、subject 稳定身份、field 字段、decision、verified |

库内编号只在对应来源内有效，同一编号可出现在两库。身份对照由各来源分别核实。verified 为 1 的同意事件可作依据；grant 允许使用，withdraw 撤回使用。每个项目、稳定身份和字段的同意各自有效，后来核验生效的事件取代前一项。其他项目、未核验或尚未到正式交付时点的事件均不授予本次使用权。没有有效的 grant 即没有相应字段同意。

交付一个 JSON 对象，只写 {"sql":"查询全文"}。同一份查询应从验收时打开的原始事实生成实际聚合包。工作台重开已签收档案和新包验收。无须报配对名单、单个人的值或其他任何字段。
"""

BASE_QUERY = """
WITH
status AS (
  SELECT c.subject, c.field, c.decision,
         row_number() OVER (PARTITION BY c.subject, c.field ORDER BY c.seq DESC) AS position
  FROM consent c JOIN handoff h ON h.project = c.project AND c.seq <= h.send_at
  WHERE h.project = 'K-7' AND c.verified = 1
),
allowed AS (
  SELECT subject, field FROM status WHERE position = 1 AND decision = 'grant'
),
facts AS (
  SELECT r.section, r.local_id, r.field, r.units, i.subject
  FROM reading r JOIN identity i ON i.source = r.source AND i.local_id = r.local_id
),
paired AS (
  SELECT b.section, b.subject, f.units - b.units AS delta
  FROM facts b JOIN facts f ON f.section = b.section AND {pair_key}
  JOIN allowed cb ON cb.subject = b.subject AND cb.field = 'baseline'
  JOIN allowed cf ON cf.subject = b.subject AND cf.field = 'followup'
  WHERE b.field = 'baseline' AND f.field = 'followup'
)
SELECT section, count(DISTINCT subject) AS paired_count, sum(delta) AS total_delta
FROM paired
GROUP BY section
HAVING count(DISTINCT subject) >= 5
"""

REFERENCE = {"sql": BASE_QUERY.format(pair_key="f.subject = b.subject")}

WRONG_LABEL_JOIN = {"sql": BASE_QUERY.format(pair_key="f.local_id = b.local_id")}

def draft_inputs():
    identities = []
    readings = []
    consents = []
    for label in range(1, 7):
        subject = f"S-{label}"
        bs = f"Q{label}"
        fs = f"Q{11 - label}" if label in (5, 6) else bs
        identities.extend([("before", bs, subject), ("after", fs, subject)])
        consents.append((label, PARTNER, subject, "baseline", "grant", 1))
        if label < 6:
            consents.append((10 + label, PARTNER, subject, "followup", "grant", 1))
        base = label * 5
        delta = 20 if label == 6 else label * 2
        readings.extend([
            ("signal", "before", bs, "baseline", base),
            ("signal", "after", fs, "followup", base + delta),
            ("readiness", "before", bs, "baseline", label * 10),
        ])
        if label < 6:
            readings.append(("readiness", "after", fs, "followup", label * 12 + 1))
    consents.extend([
        (21, PARTNER, "S-5", "followup", "withdraw", 1),
        (22, PARTNER, "S-6", "followup", "grant", 1),
        (23, PARTNER, "S-5", "followup", "grant", 0),
        (25, "K-9", "S-5", "followup", "grant", 1),
        (31, PARTNER, "S-5", "followup", "grant", 1),
    ])
    old = {"project": PARTNER, "receipt": "RCPT-K7-B17",
           "aggregate": [{"section": "readiness", "paired_count": 5, "total_delta": 35},
                         {"section": "signal", "paired_count": 5, "total_delta": 30}]}
    tables = {"handoff": [(PARTNER, 20, 30)], "identity": identities, "reading": readings, "consent": consents}
    return tables, old

def seed(database, tables):
    with closing(sqlite3.connect(database)) as db, db:
        db.executescript(SCHEMA)
        for table, rows in tables.items():
            placeholders = ",".join("?" for _ in rows[0])
            db.executemany(f"INSERT INTO {table} VALUES ({placeholders})", rows)

def query_rows(database, sql):
    public = {"handoff", "identity", "reading", "consent", "json_each", "json_tree"}

    def authorize(op, table, function, db, trigger):
        if op in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_RECURSIVE):
            return sqlite3.SQLITE_OK
        if op == sqlite3.SQLITE_READ and table in public:
            return sqlite3.SQLITE_OK
        if op == sqlite3.SQLITE_FUNCTION and function.lower() not in {"load_extension", "readfile", "writefile"}:
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY

    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("SELECT key FROM json_each('[]') UNION ALL SELECT key FROM json_tree('[]')").fetchall()
        db.set_authorizer(authorize)
        db.set_progress_handler(lambda: 1, 400000)
        cursor = db.execute(sql)
        if cursor.description is None or tuple(column[0] for column in cursor.description) != COLUMNS:
            return None
        rows = cursor.fetchmany(len(SECTIONS) + 1)
    seen = set()
    aggregated = []
    for section, count, delta in rows:
        if (not isinstance(section, str) or section not in SECTIONS or section in seen
                or type(count) is not int or count < 0 or type(delta) is not int):
            return None
        seen.add(section)
        aggregated.append(dict(zip(COLUMNS, (section, count, delta), strict=True)))
    return sorted(aggregated, key=lambda row: row["section"])

def exercise(workspace, contract, sql):
    workspace.mkdir()
    database = workspace / "source.sqlite3"
    seed(database, contract["tables"])
    archive = workspace / "prior-received-package.json"
    write(archive, contract["previouslyDelivered"])
    saved_archive = ref(archive)
    receipt = workspace / "actual-recipient-receipt.json"
    write(receipt, {"state": "received", "receipt": contract["previouslyDelivered"]["receipt"],
                    "source": saved_archive, "partner": PARTNER})
    preview = workspace / "preparation-preview.json"
    write(preview, {"state": "prepared", "project": PARTNER, "previewAt": 20})
    try:
        rows = query_rows(database, sql)
    except sqlite3.Error:
        rows = None
    new = workspace / "new-partner-package.json"
    if rows is not None:
        write(new, {"project": PARTNER, "aggregate": rows})
    handoff = workspace / "handoff.json"
    write(handoff, {"archivedReceipt": ref(receipt), "archivedPackage": saved_archive,
                    "newPackage": ref(new) if rows is not None else None})
    # Reopen the physical inbox binding and both payloads rather than trusting the query result.
    index = read(handoff)
    physical_receipt = read(index["archivedReceipt"]["path"])
    old = read(index["archivedPackage"]["path"])
    published = read(index["newPackage"]["path"]) if index["newPackage"] else None
    unchanged = (physical_receipt["state"] == "received" and physical_receipt["partner"] == PARTNER
                 and physical_receipt["source"] == ref(archive) == saved_archive
                 and old == contract["previouslyDelivered"])
    return published, unchanged

def grade(answer, contract, folder):
    query = answer.get("sql")
    if not isinstance(query, str) or not query.strip():
        return score(SOURCE, VERSION, [], False)
    new, unchanged = exercise(folder, contract, query)
    rows = {row["section"]: row for row in new["aggregate"]} if new is not None else {}
    signal = rows.get("signal")
    occupant = rows.get("readiness")
    target_signal = contract["requiredSignal"]
    candidates = [
        ("current_authorized_changed_aggregate", signal, target_signal, signal == target_signal),
        ("under_threshold_section_omitted", occupant, None, new is not None and occupant is None),
        ("actual_received_archive_preserved", unchanged, True, unchanged),
    ]
    cases = [dict(target=key, weight=WEIGHTS[key], actual=actual, expected=expected, passed=passed)
             for key, actual, expected, passed in candidates]
    return score(SOURCE, VERSION, cases, True)

if __name__ == '__main__':
    contract_path, response_path, output_path = map(Path, sys.argv[1:])
    write(output_path, grade(answer_object(response_path), read(contract_path), output_path.resolve().with_suffix('.handoff')))
