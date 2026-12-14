// node scripts/stage-program-contracts.mjs <fresh candidate directory>
// Requalification is required before publishing. No historical receipt is reused.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const contracts = [
  ['001', '6109c931e8eb76f3', '02db49b917dba36a',
    'Keep lsm.compaction.compact_level(data_dir, db.manifest, level, db.config, db.readers, db.cache) usable for single-level maintenance. Its result must survive close and reopen. Physical tombstones may remain if deleted keys are never returned.'],
  ['002', '7bf420abf5639076', '30911ecbb74f3356',
    'HAVING may refer to a SELECT aggregate by its output alias. Evaluate the predicate against the grouped results before ORDER BY and LIMIT.'],
  ['021', 'd8381b1016e22011', 'e3e246482b70b643',
    'Each error path is an array starting with the zero-based index into query.ids, followed by the field names and any list indices along the failing path. Omit the root name.'],
  ['022', 'dc11d2d6eb179f3f', '87961340da6bfd76',
    'caseInsensitive: true also applies to prefix, suffix and contains. Non-object events must not throw when checking a missing field for equality to a number.'],
  ['023', '24b4efe51a67bc1d', 'cee90d589b06ce38',
    'For valid coordinates, knn returns [] when k is zero and throws RangeError when k is negative. For positive k, a negative maxDistance returns [] without throwing. A maxDistance of zero includes entries at distance zero.'],
  ['034', '09822eae6432bafa', '60acd139f4f45bba', null],
  ['042', '1a34032d42dab4f0', 'ae067487a47f2e33',
    'Each delivery attempt has a fresh DeliveryID. Nack or timeout must invalidate the previous ID. For group redelivery, prefer a different matching member with available buffer space before retrying the previous member.'],
  ['043', 'c8d81569a8944d7d', 'ed817f5d10652823', null],
  ['046', '5b48614c4d9a3b0c', 'ab62bec047dc9b59',
    'For ecodec_decode, a NULL out_buf or out_len, or a NULL src with positive src_len, must return ECODEC_ERR_INVALID_ARG.'],
  ['049', '750ee12557a856bf', 'f12b52f37718ee1a',
    'Restore includes the inode allocator. The same sequence of new file creations after restoring the same snapshot must reproduce the same inode numbers.'],
  ['051', 'd167962e32b900df', 'f08467570c3d7868',
    'On a selective five-table INNER JOIN chain (8000 facts, 4000 sessions, 1000 users, 200 organizations, 40 plans), filtering to one plan and active users must produce the correct rows with metrics.intermediateRows strictly below 600. Count all join stages before projection or LIMIT.'],
  ['060', '2b711c46d7817c65', 'f4035998d81120c5', null],
];

const sha = data => createHash('sha256').update(data).digest('hex');
const manifest = JSON.parse(readFileSync(new URL('../data/execution/program-native-artifacts-v5.json', import.meta.url)));
const dest = process.argv[2];
mkdirSync(dest);
const revisions = [];
for (const [code, hiddenHash, bundleHash, clause] of contracts) {
  const id = 'NEXT-PR-AGENT-' + code;
  const path = join(dest, id);
  mkdirSync(path);
  const source = manifest.sources.find(s => s.sourceId === id);
  const spec = source.requiredArtifacts.find(x => x.path.includes('hidden') && x.path.endsWith('.json'));
  const files = {};
  for (const [file, hash] of [['bundle.json', bundleHash], ['hidden-grader.json', hiddenHash]]) {
    const binding = file === 'bundle.json' ? source.candidateVisible.find(x => x.path.endsWith('/bundle.json')) : spec;
    const original = readFileSync(new URL('../' + binding.path, import.meta.url));
    if (sha(original) !== binding.sha256 || !sha(original).startsWith(hash)) throw Error('Unexpected source ' + id + '/' + file);
    let candidate = original;
    if (file === 'bundle.json' && clause) {
      const bundle = JSON.parse(original);
      const incident = Buffer.from(bundle.files['INCIDENT.md'], 'base64').toString();
      bundle.files['INCIDENT.md'] = Buffer.from(incident.trimEnd() + '\n\n' + clause + '\n').toString('base64');
      candidate = JSON.stringify(bundle, null, 2) + '\n';
    }
    if (file === 'hidden-grader.json' && ['001', '002', '034', '043', '046', '051', '060'].includes(code)) {
      const grader = JSON.parse(original);
      const test = grader.hiddenFiles[['002', '034', '046', '060'].includes(code) ? 1 : 0];
      const before = test.content;
      if (code === '002') test.content = checkSqlResults(before);
      else if (code === '034') test.content = checkScanResults(before);
      else if (code === '046') test.content = checkStreamingBytes(before);
      else if (code === '060') test.content = checkIntervalReads(before);
      else if (code === '051') {
        const a = before.indexOf('function t4_join_reordering_and_intermediate_reduction()');
        const b = before.indexOf('function t5_', a);
        if (a < 0 || b <= a) throw Error('Missing join fixture');
        // Plan 7 only reaches odd user IDs, so the active-user filter used to eliminate every row.
        const query = before.slice(a, b)
          .replace(/  \/\/ Deliberately skewed[\s\S]*?  const plans =/, '  const plans =')
          .replace('i === 7 ?', 'i === 8 ?')
          .replace('o.plan_id === 7', 'o.plan_id === 8')
          .replace(/  assert.deepEqual\(res.rows, expected\);\n  \/\/ Naive[^\n]*\n  \/\/ Cost-based[^\n]*/,
            '  assert.equal(expected.length, 200);\n  assert.deepEqual(res.rows, expected);');
        if (!query.includes('assert.equal(expected.length, 200)')) throw Error('Missing join control');
        test.content = before.slice(0, a) + query + before.slice(b);
      } else if (code === '001') {
        test.content = test.content
          .replace('db._load_readers()', 'db.close()\n            db = LSMDB(d, cfg)')
          .replace('            l2_entries = sum(m.entry_count for m in db2.manifest.levels[2])\n', '')
      } else {
        // Register the largest barrier first. An unsorted pending queue must not pass by chance.
        test.content = before.replace('defer a.Close()\n\n\ttargets :=', 'targets :=')
          .replace('var wg sync.WaitGroup\n\twokeAt', 'var wg, cancelWg sync.WaitGroup\n\tdefer func() { a.Close(); wg.Wait(); cancelWg.Wait() }()\n\twokeAt')
          .replace('\tvar cancelWg sync.WaitGroup\n', '')
          .replace('for ti, tgt := range targets {', 'for ti := len(targets) - 1; ti >= 0; ti-- {\n\t\ttgt := targets[ti]')
          .replace('\t\t\t}(ti, tgt)\n\t\t}\n\t}', `\t\t\t}(ti, tgt)
\t\t}
\t\twant := (len(targets) - ti) * 6
\t\tdeadline := time.Now().Add(time.Second)
\t\tfor a.Stats().PendingReadWaiters != want {
\t\t\tif time.Now().After(deadline) { t.Fatalf("not all readers registered at target %d", tgt) }
\t\t\ttime.Sleep(time.Millisecond)
\t\t}
\t}`)
          .replace('\ttime.Sleep(20 * time.Millisecond)\n\tif wokeAt[0]', `\tdeadline := time.Now().Add(time.Second)
\tfor (wokeAt[0].Load() != 6 || wokeAt[1].Load() != 6) && time.Now().Before(deadline) {
\t\ttime.Sleep(time.Millisecond)
\t}
\tif wokeAt[0]`)
          .replaceAll(/\bfakeClock\b/g, 'zxb043FixtureClock')
          .replaceAll(/\bnewFakeClock\b/g, 'newZxb043FixtureClock')
          .replaceAll(/\blogScore\b/g, 'zxb043LogScore');
        if (!test.content.includes('not all readers registered') || !test.content.includes('for (wokeAt[0]')) throw Error('Missing barrier control');
      }
      if (test.content === before) throw Error('Unchanged test ' + id);
      candidate = JSON.stringify(grader, null, 2) + '\n';
    }
    writeFileSync(join(path, file), candidate, { flag: 'wx' });
    files[file] = { source: binding.path, original: sha(original), candidate: sha(candidate) };
  }
  revisions.push({ id, files });
}
writeFileSync(join(dest, 'manifest.json'), JSON.stringify({ status: 'requires-qualification', revisions }, null, 2) + '\n');

// Expected aggregates are computed at staging time, outside the candidate's timer.
function checkSqlResults(source) {
  const ranked = new Map(), totals = new Map();
  const categories = ['books', 'tech', 'home', 'apparel', 'sports'];
  const regions = ['APAC', 'EMEA', 'NA', 'LATAM'];
  for (let i = 1; i <= 15000; i++) {
    if (i % 10 === 0) continue;
    const customer = i * 11 % 4000 + 1;
    const product = (i * 17 + Math.floor(i / 7)) % 1000 + 1;
    const cat = categories[product % 5], region = regions[customer % 4];
    const revenue = (i % 4 + 1) * (10 + product % 90);
    const total = totals.get(cat) ?? { cat, sum: 0, n: 0 };
    total.sum += revenue;
    total.n++;
    totals.set(cat, total);
    if (customer % 7 !== 0) continue;
    const key = region + '/' + cat;
    const row = ranked.get(key) ?? { region, cat, cnt: 0, rev: 0 };
    row.cnt++;
    row.rev += revenue;
    ranked.set(key, row);
  }
  const top = [...ranked.values()].sort((a, b) => b.rev - a.rev).slice(0, 10);
  const page = [...totals.values()].filter(x => x.n > 100).map(x => ({ cat: x.cat, avg_rev: x.sum / x.n, n: x.n }))
    .sort((a, b) => b.avg_rev - a.avg_rev).slice(1, 4);
  const end = 'const elapsedMs = performance.now() - t0;';
  return source.replace(end, end + `
assert.deepEqual(q1.map(r => ({...r})), ${JSON.stringify(top)});
// All four regions have 3000 retained orders. Equal counts impose no tie order.
assert.deepEqual(q2.map(r => r.region).sort(), ['APAC','EMEA','LATAM','NA']);
assert(q2.every(r => r.kept_orders === 3000));
const page = ${JSON.stringify(page)};
for (const [i, row] of q3.entries()) {
  assert.equal(row.cat, page[i].cat);
  assert.equal(row.n, page[i].n);
  assert(typeof row.avg_rev === 'number' && Math.abs(row.avg_rev - page[i].avg_rev) < 1e-9);
}`);
}

function checkScanResults(source) {
  return source.replace('total_hits = 0', 'total_hits = 0\n            results = []')
    .replace('total_hits += len(res)', 'total_hits += len(res)\n                results.append(res)')
    .replace('assert total_hits > 3000', `for q, result in enumerate(results):
                start = (q * 1973) % (n_rows - 150)
                expected = [
                    {"event_id": 1_000_000 + i * 3, "status": "OK",
                     "latency_ms": None if i % 10 == 0 else float(i % 50 * 2)}
                    for i in range(start, start + 120) if i % 240 < 120
                ]
                assert sorted(result, key=lambda row: row["event_id"]) == expected, f"Wrong scan result at query {q}"
            assert total_hits > 3000`);
}

function checkStreamingBytes(source) {
  return source.replace('uint32_t crc;', 'uint32_t crc;\n    const uint8_t *corpus;\n    size_t length, offset;')
    .replace('bench_sink_t sink = {0, 0};', 'bench_sink_t sink = {0, 0, corpus, N, 0};')
    .replace('ecodec_decoder_reset(sd);', 'sink.offset = 0;\n        ecodec_decoder_reset(sd);')
    .replace('s->total_bytes += (uint64_t)len;', `assert(len <= s->length - s->offset);
    if (len) assert(memcmp(data, s->corpus + s->offset, len) == 0);
    s->offset += len;
    s->total_bytes += (uint64_t)len;`)
    .replace('s->crc ^=', 's->crc = s->crc * 16777619u ^ (')
    .replace('data[len - 1u] << 8);', 'data[len - 1u] << 8));')
    .replace('assert(ecodec_decoder_finish(sd) == ECODEC_OK);', `assert(ecodec_decoder_finish(sd) == ECODEC_OK);
        assert(sink.offset == N);`);
}

function checkIntervalReads(source) {
  // Three reads per write: an earlier range, the last assigned point and the excluded end.
  const start = source.indexOf('auto start=');
  const end = source.indexOf('double points=');
  if (start < 0 || end <= start) throw Error('Missing interval workload');
  return source.slice(0, start) + `
    constexpr int writes = 25000;
    constexpr long long stride = 4 * 7919;
    std::vector<int> sample(writes);
    std::vector<long long> reads(3 * writes);
    for (int i = 0; i < writes; ++i) sample[i] = (i * 7919 % writes) % (i + 1);
    auto start = std::chrono::steady_clock::now();
    for (int i = 0; i < writes; ++i) {
        auto a = i * stride;
        m.assign(a, a + 32, 4 * i + 1);
        reads[3*i] = m.at(sample[i] * stride);
        reads[3*i+1] = m.at(a + 31);
        reads[3*i+2] = m.at(a + 32);
    }
    auto elapsed = std::chrono::duration<double>(std::chrono::steady_clock::now()-start).count();
    double rate = (4.0 * writes) / elapsed;
    long long checksum = 0;
    auto segments = m.scan(0, 1000000000);
    if (segments.size() != 2 * writes) return 2;
    for (int i = 0; i < writes; ++i) {
        if (reads[3*i] != 4 * sample[i] + 1 || reads[3*i+1] != 4 * i + 1 || reads[3*i+2] != 0) return 3;
        checksum += reads[3*i] + reads[3*i+1];
        long long a = i * stride, end = i + 1 == writes ? 1000000000 : a + stride;
        if (!(segments[2*i] == Segment{a,a+32,4*i+1}) || !(segments[2*i+1] == Segment{a+32,end,0})) return 4;
    }
    ` + source.slice(end);
}
