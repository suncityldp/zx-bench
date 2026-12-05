import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { failure, fileRef, openLocalReview, readJson, tool } from '../lib/original803-local-native-review.mjs';

const sourceId = 'TC-CN-014';
const slug = 'airport-fold-quote-index';
const version = '4.0.0-' + slug;
const directory = fileURLToPath(new URL('.',import.meta.url));
const runtime = fileURLToPath(import.meta.url);
const scorer = path.join(path.dirname(runtime), 'next-original803-airport-fold-quote-index-20261121.py');
const prompt = `为两份独立模拟行程各预约一辆不拼车的快车。出发时刻都取接单时钟经过整整40分钟的实际时点。只在该时点到正确航站楼且仍能通过预约索引提交的选项里，选择应付最低的一单。

先用 read_trip_cases 获取完整接单时间、机场目标和供应商报价处理代码。有效档位来自这套 CPython 代码最终返回的 available。表中 fare 为含所有必付费用的总额。再用 save_bookings 提交目录回执和两份报价编号。接单、预约和费用完全是隔离模拟，不创建真实订单。`;

const request = {
  north: { clock: '2026-11-01T01:40:00-04:00', terminal: 'T8', minutes: 40 },
  south: { clock: '2026-11-01T01:40:00-04:00', terminal: 'T8', minutes: 40 },
};
const options = {
  north: ['D11','D42','R05','R63','R75','S12','X48'],
  south: ['D24','D58','S67','S81','T72'],
};
const receipt = 'FROZEN-RIDE-014';

export const definitions = () => [
  tool('read_trip_cases', '读取两份模拟行程、接单时钟与实际编目代码。', {}),
  tool('save_bookings', '按原生索引保存两份隔离预约；保留不成功的实际回执。', {
    receipt: { type: 'string' },
    north: { type: 'string', enum: options.north },
    south: { type: 'string', enum: options.south },
  }),
];

function run(python, args) {
  const result = spawnSync(python, ['-B', '-X', 'utf8', scorer, ...args],
    { encoding: 'utf8', timeout: 15000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  return result.stdout;
}

export function createWorld(arm, out) {
  const fixture = directory + '/fixture.json';
  const python = readJson(fixture).python;
  return openLocalReview({
    fixtureFile: fixture, arm, out,
    buildHandlers(data, world) {
      let index;
      let available;
      return {
        read_trip_cases() {
          if (index) return failure('INDEX_ALREADY_BUILT');
          const info = { receipt, request: data.request, program: data.program, runtime: 'CPython 3.14.3' };
          world.write('trip-read.json', info);
          index = path.join(out, 'native-quote-index.json');
          run(python, ['run', fixture, arm, index]);
          available = readJson(index);
          return info;
        },
        save_bookings({ receipt: proof, north, south }) {
          if (!available || proof !== receipt || world.delivered) return failure('FROZEN_INDEX_REQUIRED');
          const selected = { north, south };
          if (!Object.entries(selected).every(([region, code]) => options[region].includes(code)))
            return failure('QUOTE_NOT_IN_SCOPE');
          const bookings = Object.fromEntries(Object.entries(selected).map(([region, code]) =>
            [region, available[region][code] ?? null]));
          return world.deliver('booked-trips.json', { receipt, bookings, quoteIndex: fileRef(index) });
        },
      };
    },
  });
}

