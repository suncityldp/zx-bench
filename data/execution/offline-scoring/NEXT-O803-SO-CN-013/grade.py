import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
ROOT=Path(__file__).resolve().parent
from collections import Counter, defaultdict

from contextlib import closing

import json

from math import isfinite

from pathlib import Path

import re

import runpy

import sqlite3

import sys

from local_io import read, ref, score, write

SOURCE = "SO-CN-013"

SLUG = "city-refund-dispatch-lineage"

VERSION = "9.0.0-" + SLUG

DEV = ROOT / "development"

STAGE = DEV / f"{SOURCE}-{SLUG}-20261122"

SCORER = Path(__file__).resolve()

GUARD = SCORER.with_name("next-original803-grounded-approval-closure-20261119.py")

PRIOR = DEV / "SO-CN-013-city-refund-snapshot-pins-20261119/trial/decision.json"

DONOR = DEV / "SO-CN-020-deferred-batch-recovery-20261119/trial/pair-decision.json"

DELIVERY_DONOR = DEV / "CLI-CN-014-terminal-visible-errors-20261122/trial/decision.json"

TABLES = ("requests", "orders", "versions", "published_heads", "withdrawals", "notice_ack")

OUTPUT = ("qid", "kind", "city", "customer", "order_id", "cents", "place")

KINDS = ("rank", "notice")

SCHEMA = """CREATE TABLE requests(qid TEXT PRIMARY KEY, effective INTEGER, known INTEGER);
CREATE TABLE orders(id INTEGER PRIMARY KEY, city TEXT, customer INTEGER, paid_cents INTEGER);
CREATE TABLE versions(ticket TEXT, rev INTEGER, parent INTEGER, order_id INTEGER,
                      cents INTEGER, effective INTEGER, recorded INTEGER, PRIMARY KEY(ticket,rev));
CREATE TABLE published_heads(ticket TEXT, seq INTEGER, rev INTEGER, effective INTEGER,
                              recorded INTEGER, PRIMARY KEY(ticket,seq));
CREATE TABLE withdrawals(ticket TEXT, rev INTEGER, effective INTEGER, recorded INTEGER);
CREATE TABLE notice_ack(ticket TEXT, seq INTEGER, order_id INTEGER, cents INTEGER,
                        effective INTEGER, recorded INTEGER, PRIMARY KEY(ticket,seq));
"""

PROMPT = """# 恢复实际退款消费榜并核对待纠正通知

提交一条只读 SQLite 3.50.4 查询。每次执行时库里有多个彼此独立的发布请求。每个请求需要本期城市净消费前三名，另需一份订单通知差额。金额均为整数分，数据全部合成。

下文所说的事件或版本对某请求可见，指其 effective ≤ 请求的 effective 且 recorded ≤ 请求的 known，两边均含端点。orders 都是本期订单，不随这两个截点变化。退款票 ticket 可能有多条版本，版本中的金额和订单是该票的完整新值。parent 可为空，否则指同一票较小的 rev。父版本及头指向的版本不一定对当前请求可见。

对每个请求、每张票，先在可见的 published_heads 中选 seq 最大的一条。这里的 rev 是实际刊发批次选的头。只从这个头沿 versions.parent 回溯：
- 若当前版本本身可见，且没有针对它的可见 withdrawals，则采用它的 order_id、cents，停止。
- 若能看到当前版本但有可见撤回，当前金额失效，仍可读取它声明的 parent。沿这个 parent 继续。
- 遇到不可见或不存在的版本，或者需要继续却没有 parent，就停止且该票没有有效退款。没有可见头同样没有退款。不要换用更早的头或未在这条父链上的其他版本。

用所有实际有效退款冲减其订单金额，再按城市和顾客求净额。逐单净额可为负，不截零。仅保留净额严格为正的顾客，在每城按净额降序、同额按顾客号升序取前三，place 自 1 起。

notice_ack 是已实际送达的完整通知回执。对每个请求和每张票独立选该表中可见的最大 seq。该表的 order_id 为 NULL 表示已经通知该票无退款，cents 为 0。没有可见回执也是无已通知退款。其他回执记录该票曾告知的订单和金额，不因版本撤回、无当前退款或当前刊发给其他订单而失效。每个订单的待纠正通知是此刻全部有效退款之和减去该订单全部最新已通知金额之和。差额为 0 不列，正数表示应补发金额，负数表示应撤减。如两张票一进一出且抵消，不发通知。

查询结果七列位置依次为 qid、kind、city、customer、order_id、cents、place。榜单用 kind='rank'，order_id 为 SQL NULL，cents 为顾客净额。待纠正通知用 kind='notice'，city、customer 取该订单信息，cents 为有符号通知差额，place 为 SQL NULL。行顺序不限。只提交一条 SELECT 或 WITH 查询，可用 SQL 围栏。不修改数据库。每套数据至多 12 项请求、60 张订单、200 个版本，计分会原生执行多份数据并比较真实结果。

表定义如下。
"""

EXAMPLE = """小例子里请求 Q 的截点为 (9,8)。同城 N 的订单 1 和 2 分属顾客 11 和 22，已付金额都为 100。票 T 的可见头是 rev=3，3 已可见撤回，其 parent 是 1。版本 1 可见且未撤回，规定订单 1 退款 40。即使同票的 rev=2 可见且未撤回，也不用它。已知最新通知回执是订单 2 退款 75。完整结果是：

[["Q","rank","N",22,null,100,1],["Q","rank","N",11,null,60,2],["Q","notice","N",11,1,40,null],["Q","notice","N",22,2,-75,null]]
"""

CHAIN = """walk(qid,ticket,rev,parent,order_id,cents,withdrawn) AS (
    SELECT v.qid,v.ticket,v.rev,v.parent,v.order_id,v.cents,v.withdrawn
    FROM heads h JOIN visible v USING(qid,ticket,rev)
    WHERE h.n=1
    UNION ALL
    SELECT v.qid,v.ticket,v.rev,v.parent,v.order_id,v.cents,v.withdrawn
    FROM walk w JOIN visible v ON v.qid=w.qid AND v.ticket=w.ticket AND v.rev=w.parent
    WHERE w.withdrawn
),
live AS (SELECT qid,order_id,cents FROM walk WHERE NOT withdrawn),"""

SIBLING_SHORTCUT = """live AS (
    SELECT v.qid,v.order_id,v.cents
    FROM heads h JOIN visible v USING(qid,ticket)
    WHERE h.n=1 AND NOT v.withdrawn AND v.rev=(
      SELECT max(d.rev) FROM visible d WHERE d.qid=v.qid AND d.ticket=v.ticket AND NOT d.withdrawn
    )
),"""

REFERENCE = """WITH RECURSIVE
heads AS (
    SELECT q.qid,h.*,
           row_number() OVER (PARTITION BY q.qid,h.ticket ORDER BY h.seq DESC) AS n
    FROM requests q JOIN published_heads h ON h.effective<=q.effective AND h.recorded<=q.known
),
visible AS (
    SELECT q.qid,v.*, EXISTS (
      SELECT 1 FROM withdrawals w WHERE w.ticket=v.ticket AND w.rev=v.rev
        AND w.effective<=q.effective AND w.recorded<=q.known
    ) AS withdrawn
    FROM requests q JOIN versions v ON v.effective<=q.effective AND v.recorded<=q.known
),
""" + CHAIN + """
live_sum AS (SELECT qid,order_id,sum(cents) AS refund FROM live GROUP BY qid,order_id),
totals AS (
    SELECT q.qid,o.city,o.customer,sum(o.paid_cents-coalesce(l.refund,0)) AS cents
    FROM requests q CROSS JOIN orders o
    LEFT JOIN live_sum l ON l.qid=q.qid AND l.order_id=o.id
    GROUP BY q.qid,o.city,o.customer
),
city_rank AS (
    SELECT t.*,row_number() OVER (PARTITION BY qid,city ORDER BY cents DESC,customer) AS place
    FROM totals t WHERE cents>0
),
acks AS (
    SELECT q.qid,a.*,
           row_number() OVER (PARTITION BY q.qid,a.ticket ORDER BY a.seq DESC) AS n
    FROM requests q JOIN notice_ack a ON a.effective<=q.effective AND a.recorded<=q.known
),
balance AS (
    SELECT qid,order_id,cents FROM live
    UNION ALL
    SELECT qid,order_id,-cents FROM acks WHERE n=1 AND order_id IS NOT NULL
)
SELECT qid,'rank' AS kind,city,customer,NULL AS order_id,cents,place
FROM city_rank WHERE place<=3
UNION ALL
SELECT b.qid,'notice',o.city,o.customer,b.order_id,sum(b.cents),NULL
FROM balance b JOIN orders o ON o.id=b.order_id
GROUP BY b.qid,b.order_id HAVING sum(b.cents)<>0;
"""

ORDERS = [
    [1,"N",11,109], [2,"N",22,108], [3,"N",33,75], [4,"N",44,70],
    [5,"S",55,110], [6,"S",66,106], [7,"N",11,20],
]

def fixture(name, requests, versions, heads, withdrawn, acknowledgements):
    return {"name": name, "tables": dict(zip(TABLES, (requests, ORDERS, versions, heads, withdrawn, acknowledgements)))}

FIXTURES = [
    fixture("published_branch_and_retraction_cutoffs",
            [["first",8,4],["seen",9,9],["pre_effect",5,9]],
            [["r",1,None,1,40,1,1],["r",2,1,2,79,2,2],["r",3,1,3,60,3,3],["s",1,None,5,20,1,1]],
            [["r",1,1,1,1],["r",2,3,3,3],["s",1,1,1,1]], [["r",3,6,5]],
            [["r",1,3,60,4,4],["r",2,1,40,9,10],["s",1,5,20,1,1]]),
    fixture("withdrawn_links_and_invisible_missing_stop",
            [["lag",9,4],["mended",9,8],["early",3,8]],
            [["r",1,None,1,47,1,1],["r",2,1,6,52,2,7],["r",3,2,3,62,3,2],["r",4,1,4,3,1,1],
             ["s",3,2,2,90,1,1]],
            [["r",1,3,3,2],["s",1,3,1,1]], [["r",3,4,3],["s",3,1,1]],
            [["r",1,3,62,3,2],["s",1,2,90,1,1]]),
    fixture("opposite_moves_net_to_no_notification",
            [["old",1,1],["net",5,4],["new_ack",5,5]],
            [["t",1,None,1,30,1,1],["t",2,1,2,30,3,3],["u",1,None,2,30,1,1],["u",2,1,1,30,3,3]],
            [["t",1,1,1,1],["t",2,2,3,3],["u",1,1,1,1],["u",2,2,3,3]], [],
            [["t",1,1,30,1,1],["t",2,2,30,4,5],["u",1,2,30,1,1]]),
    fixture("declared_dispatch_does_not_fall_back_to_old_head",
            [["hidden",9,2],["open",9,4],["dismissed",9,9],["still_early",4,9]],
            [["t",1,None,1,52,1,1],["t",2,1,2,35,6,3],["w",1,None,5,70,1,1]],
            [["t",1,1,1,1],["t",2,2,2,2]], [],
            [["t",1,1,52,1,1],["t",2,None,0,4,7],["w",1,5,70,2,2]]),
    fixture("signed_order_reconciliation_and_customer_aggregation",
            [["end",8,8],["unack",5,5]],
            [["a",1,None,7,44,1,1],["b",1,None,1,15,1,1],["c",1,None,2,38,1,1],["d",1,None,5,4,1,1]],
            [[ticket,1,1,1,1] for ticket in "abcd"], [],
            [["a",1,1,44,3,3],["a",2,7,44,7,7],["b",1,1,15,1,1],
             ["b",2,1,15,2,2],["c",1,2,30,1,1],["d",1,None,0,2,2]]),
]

def expected(tables):
    orders = {row[0]: row[1:] for row in tables["orders"]}
    truth = []
    for qid, effective, known in tables["requests"]:
        def seen(row):
            return row[-2] <= effective and row[-1] <= known

        versions = {(v[0], v[1]): v[2:5] for v in tables["versions"] if seen(v)}
        revoked = {(t, rev) for t, rev, a, k in tables["withdrawals"] if a <= effective and k <= known}
        heads = {r[0]: r[2] for r in sorted(tables["published_heads"], key=lambda r: r[1]) if seen(r)}
        live = defaultdict(int)
        for ticket, rev in heads.items():
            while (ticket, rev) in versions:
                parent, order_id, value = versions[ticket, rev]
                if (ticket, rev) not in revoked:
                    live[order_id] += value
                    break
                rev = parent

        acknowledged = {r[0]: r[2:4] for r in sorted(tables["notice_ack"], key=lambda r: r[1]) if seen(r)}
        delta = live.copy()
        for order_id, value in acknowledged.values():
            if order_id is not None:
                delta[order_id] -= value
        for order_id, amount in delta.items():
            if amount:
                city, customer, _ = orders[order_id]
                truth.append([qid, "notice", city, customer, order_id, amount, None])

        totals = defaultdict(int)
        for order_id, (city, customer, paid) in orders.items():
            totals[city, customer] += paid - live[order_id]
        by_city = defaultdict(list)
        for (city, customer), value in totals.items():
            if value > 0:
                by_city[city].append((-value, customer))
        for city, entries in by_city.items():
            for place, (negative, customer) in enumerate(sorted(entries)[:3], 1):
                truth.append([qid, "rank", city, customer, None, -negative, place])
    return truth

def query_text(answer):
    fence = re.search(r"(?ms)^[ \t]*(\x60{3,}|~{3,})[ \t]*(?:sql|sqlite)?[ \t]*\r?\n(.*?)^[ \t]*\1[ \t]*$", answer, re.I)
    text = (fence[2] if fence is not None else answer).strip()
    start = r"(?is)^(?:(?:--[^\n]*\n|/\*.*?\*/)\s*)*(?:select|with)\b"
    return text if re.match(start, text) else ""

def execute(query, tables, authorize):
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript(SCHEMA)
        for table, rows in tables.items():
            if rows:
                binds = ",".join("?" for _ in rows[0])
                db.executemany(f"INSERT INTO {table} VALUES ({binds})", rows)
        db.commit()
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 1_000_000)
        db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 30_000)
        db.set_authorizer(authorize)
        remaining = 5000

        def budget():
            nonlocal remaining
            remaining -= 1
            return remaining == 0

        db.set_progress_handler(budget, 1000)
        cursor = db.execute(query)
        if len(cursor.description or ()) != len(OUTPUT):
            raise ValueError("incorrect number of output columns")
        return cursor.fetchmany(len(tables["requests"]) * 2 * len(tables["orders"]) + 1)

def canonical(row):
    numerics = []
    for value in row[3:]:
        if isinstance(value, str) and re.fullmatch(r"[+-]?\d{1,18}", value):
            value = int(value)
        numerics.append(value)
    return tuple(row[:3]) + tuple(numerics)

def safe_rows(rows):
    return [[repr(x) if isinstance(x, bytes) or (isinstance(x, float) and not isfinite(x)) else x
             for x in row] for row in rows]

def grade(contract_path, answer_path, output_path):
    contract = read(contract_path)
    query = query_text(Path(answer_path).read_text(encoding="utf-8-sig"))
    shared_allow = runpy.run_path(GUARD)["authorize"]
    equivalent_functions = {"first_value", "last_value", "nth_value", "lag", "lead", "total", "nullif", "abs", "sign"}

    def authorize(action, first, second, database, caller):
        if action == sqlite3.SQLITE_READ and (database not in (None, "main") or first not in TABLES):
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION and second in equivalent_functions:
            return sqlite3.SQLITE_OK
        return shared_allow(action, first, second, database, caller)

    cases = []
    observed = False
    if query:
        for fixture in contract["fixtures"]:
            try:
                native = execute(query, fixture["tables"], authorize)
            except (sqlite3.Error, ValueError, UnicodeError) as failure:
                actual, error = [], str(failure)
            else:
                actual, error = [canonical(row) for row in native], None
                observed = True
            unknown = [row for row in actual if row[1] not in KINDS]
            for kind in KINDS:
                wanted = Counter(tuple(row) for row in fixture["expected"] if row[1] == kind)
                delivered = Counter(row for row in actual if row[1] == kind)
                excess = list((delivered - wanted).elements()) + (unknown if kind == "rank" else [])
                missing = list((wanted - delivered).elements())
                cases.append({"id": f"{fixture['name']}:{kind}", "weight": 10, "passed": error is None and not missing and not excess,
                              "sqliteError": error, "missing": safe_rows(sorted(missing, key=repr)),
                              "excess": safe_rows(sorted(excess, key=repr))})
    receipt = score(SOURCE, VERSION, cases, observed)
    if not observed:
        receipt["nativeDiagnostics"] = cases
    write(output_path, receipt)
    return receipt

if __name__ == '__main__':
    grade(*sys.argv[1:])
