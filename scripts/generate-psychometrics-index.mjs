import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function readCsv(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, i) => { obj[h] = cols[i] ?? ''; });
    return obj;
  });
}

function normalizeTier(raw) {
  if (!raw) return 'unknown';
  if (raw.includes('双满分饱和')) return 'saturated';
  if (raw.includes('高区分')) return 'high';
  if (raw.includes('中区分')) return 'medium';
  if (raw.includes('低区分')) return 'low';
  return raw;
}

function parseStabilityFlags(raw) {
  const text = (raw || '').trim();
  if (!text || text === '稳定') return [];
  return text.split(/\s*[;；|/]\s*/).map((s) => s.trim()).filter(Boolean);
}

const defaultCsv = 'J:/AI/zxbench-runtime/upgrades/20261213-v038-closure/psychometrics-973.csv';
const defaultBacklog = 'J:/AI/zxbench-runtime/upgrades/20261213-v038-closure/saturated-renovation-backlog.csv';
const csvPath = process.argv[2] || defaultCsv;
const backlogPath = process.argv[3] || defaultBacklog;
const outPath = path.join(repoRoot, 'data/scenarios/psychometrics-index.json');

const psychRows = readCsv(csvPath);
const backlogRows = fs.existsSync(backlogPath) ? readCsv(backlogPath) : [];
const priorityById = new Map();
for (const row of backlogRows) {
  const id = row['题号'] || row['scenarioId'];
  const pri = row['改造优先级'] || row['priority'] || '';
  if (id && pri) priorityById.set(id, pri);
}

const byScenarioId = {};
for (const row of psychRows) {
  const id = row['题号'] || row['scenarioId'];
  if (!id) continue;
  const meanVal = Number(row['难度均值']);
  const gapVal = Number(row['区分度分差']);
  const rawStability = (row['稳定性状态'] || '').trim();
  const stabilityFlags = parseStabilityFlags(rawStability);
  const nearBoundary = stabilityFlags.some((f) => f.includes('临界')) || [40, 65, 85].some((b) => Number.isFinite(meanVal) && Math.abs(meanVal - b) <= 5);
  byScenarioId[id] = {
    sourceId: row['源题'] || id,
    dimension: row['维度'] || '',
    category: row['类目'] || '',
    grader: row['评分器'] || '',
    difficulty: row['难度档'] || '',
    mean: Number.isFinite(meanVal) ? meanVal : 0,
    gap: Number.isFinite(gapVal) ? gapVal : 0,
    discriminationTier: normalizeTier(row['区分度分级']),
    discriminationLabel: row['区分度分级'] || '',
    nearBoundary,
    stabilityState: rawStability || '稳定',
    stabilityFlags,
    historicalModelCount: Number(row['历史模型数']) || 0,
    historicalMean: Number.isFinite(Number(row['历史均分'])) ? Number(row['历史均分']) : null,
    saturatedBoth: row['双满分饱和'] === '是',
    ...(priorityById.has(id) ? { renovationPriority: priorityById.get(id) } : {}),
  };
}

const payload = {
  schemaVersion: 1,
  sourceFile: path.basename(csvPath),
  count: Object.keys(byScenarioId).length,
  byScenarioId,
};

fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log(`Generated ${outPath} with ${payload.count} scenario entries.`);
