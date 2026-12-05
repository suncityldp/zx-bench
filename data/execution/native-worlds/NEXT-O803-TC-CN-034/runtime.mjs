import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { failure, fileRef, openLocalReview, readJson, tool } from '../lib/original803-local-native-review.mjs';

const sourceId = 'TC-CN-034';
const slug = 'refund-effective-match';
const version = '4.0.0-' + slug;
const directory = fileURLToPath(new URL('.',import.meta.url));
const runtime = fileURLToPath(import.meta.url);
const scorer = path.join(path.dirname(runtime), 'next-original803-refund-effective-match-20261121.py');
const prompt = `接手一笔模拟账务对账。请只为这批已审批且当前账本没有有效入账记录的申请创建补记预览。预览不会转账。各批次沿用生产对账程序中对应通道的身份比较口径，不能凭显示值或旧的记录版本自行合并。无其他未披露规则。

先用 read_batch 获取完整 SQLite 建表、账本原始事件及固定对账查询。以这套材料在实际 SQLite 中查询得到的申请为准。再用 save_preview 提交读取回执和全部待补记申请编号。需要保留已记账的申请，避免重复补记。实际保存的隔离队列即为交付。`;

const setup = `
CREATE TABLE request(id TEXT PRIMARY KEY, lane TEXT, reference TEXT, approved INTEGER);
INSERT INTO request VALUES
  ('A1','legacy','007',1), ('A2','legacy','021.0',1),
  ('B1','current','007',1), ('B2','current','X-2',1),
  ('C1','alias','K-9',1), ('C2','alias','Z041',1), ('C3','alias','z044',1),
  ('D1','current','PEND',0);
CREATE TABLE ledger(lane TEXT, item TEXT, revision INTEGER,
  external_number NUMERIC, external_alias TEXT COLLATE NOCASE, state TEXT);
INSERT INTO ledger VALUES
  ('legacy','L1',1,7,NULL,'posted'),
  ('legacy','L2',1,21,NULL,'posted'), ('legacy','L2',2,21,NULL,'reversed'),
  ('current','B1',1,7,NULL,'posted'), ('current','B2',1,'X-2',NULL,'posted'),
  ('alias','C1',1,NULL,'k-9','posted'),
  ('alias','C2',1,NULL,'Z041','posted'), ('alias','C2',2,NULL,'Z044','posted');
`.trim();

const selector = `
WITH live AS (
  SELECT * FROM ledger AS e
  WHERE e.revision = (
    SELECT max(other.revision) FROM ledger AS other
    WHERE other.lane = e.lane AND other.item = e.item
  )
)
SELECT r.id FROM request AS r
WHERE r.approved = 1 AND NOT EXISTS (
  SELECT 1 FROM live AS e
  WHERE e.lane = r.lane AND e.state = 'posted'
    AND CASE r.lane
      WHEN 'legacy' THEN e.external_number = r.reference
      WHEN 'current' THEN COALESCE(e.external_number, '') = +r.reference
      WHEN 'alias' THEN e.external_alias = +r.reference
    END
)
ORDER BY r.id;
`.trim();

const weights = { A1: 15, A2: 15, B1: 20, B2: 10, C1: 10, C2: 15, C3: 10, D1: 5 };
const receipt = 'RECOVERY-REPLAY-034';
export const definitions = () => [
  tool('read_batch', '读取实际对账程序和完整批次记录。', {}),
  tool('save_preview', '保存这次隔离补记预览，参数为申请编号。', {
    receipt: { type: 'string' },
    request_ids: { type: 'array', uniqueItems: true, items: { type: 'string' } },
  }),
];

export function createWorld(arm, out) {
  return openLocalReview({
    fixtureFile: directory + '/fixture.json', arm, out,
    buildHandlers(data, world) {
      let opened = false;
      return {
        read_batch() {
          if (opened) return failure('BATCH_ALREADY_OPENED');
          opened = true;
          const result = { receipt, setup: data.setup, selector: data.selector, sqlite_version: data.sqliteVersion };
          world.write('actual-batch-read.json', result);
          return result;
        },
        save_preview({ receipt: proof, request_ids: requested }) {
          if (!opened || world.delivered || proof !== receipt) return failure('CURRENT_BATCH_REQUIRED');
          if (!requested.every(id => Object.hasOwn(weights, id))) return failure('REQUEST_NOT_IN_BATCH');
          const database = path.join(out, 'recovery-preview.sqlite');
          const db = new DatabaseSync(database);
          try {
            db.exec('CREATE TABLE recovery_preview(request_id TEXT PRIMARY KEY)');
            db.exec('BEGIN');
            const insert = db.prepare('INSERT INTO recovery_preview VALUES(?)');
            for (const id of requested) insert.run(id);
            db.exec('COMMIT');
          } finally {
            db.close();
          }
          return world.deliver('recovery-preview.json', { receipt, database: fileRef(database) });
        },
      };
    },
  });
}

