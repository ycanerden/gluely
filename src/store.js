// What Gluely remembers lives in one folder: the stack as it understands it, and an
// append-only ledger of everything it found and everything a person said about it.
import fs from 'node:fs';
import path from 'node:path';
import { emptyStack } from './model.js';
import { fail } from './output.js';
import { read } from './readers/index.js';

const MAX_RUNS = 2000;
const SKIP = new Set(['node_modules', '.git', '.gluely']);

export const dataDir = (flag) => path.resolve(flag || process.env.GLUELY_DIR || '.gluely');
const stackFile = (dir) => path.join(dir, 'stack.json');
const ledgerFile = (dir) => path.join(dir, 'ledger.jsonl');
const configFile = (dir) => path.join(dir, 'config.json');

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { fail('bad_state', `${file} is not valid JSON.`, 'Fix or delete it. The ledger is kept separately.'); }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 1)}\n`);
  fs.renameSync(tmp, file);
}

export const loadStack = (dir) => ({ ...emptyStack(), ...readJson(stackFile(dir), {}) });
export const loadConfig = (dir) => ({ rules: {}, ...readJson(configFile(dir), {}) });
export const saveConfig = (dir, config) => writeJson(configFile(dir), config);

export function appendLedger(dir, events) {
  if (!events.length) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(ledgerFile(dir), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
}

export function readLedger(dir) {
  if (!fs.existsSync(ledgerFile(dir))) return [];
  return fs.readFileSync(ledgerFile(dir), 'utf8').split('\n').filter(Boolean).map((line, i) => {
    try { return JSON.parse(line); } catch { fail('bad_ledger', `ledger.jsonl line ${i + 1} is not valid JSON.`); }
  });
}

function filesIn(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return [target];
  return fs.readdirSync(target, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) return [];
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) return filesIn(full);
    return /\.(json|csv)$/i.test(entry.name) ? [full] : [];
  });
}

// Fold one reader's output into the stack. A workflow or table mapped again replaces the
// old one. Runs and campaign days add up, and the same run never counts twice.
function merge(stack, fragment, now) {
  const counts = { workflows: 0, runs: 0, tables: 0, campaigns: 0 };
  for (const wf of fragment.workflows || []) { stack.workflows[wf.key] = wf; counts.workflows++; }
  for (const table of fragment.tables || []) { stack.tables[table.key] = table; counts.tables++; }
  for (const c of fragment.campaigns || []) {
    const kept = (stack.campaigns[c.key] ||= { key: c.key, name: c.name, tool: c.tool, days: {} });
    Object.assign(kept.days, c.days);
    counts.campaigns++;
  }
  for (const run of fragment.runs || []) {
    const { workflow, workflow_name: name, ...rest } = run;
    const bucket = (stack.runs[workflow] ||= {});
    if (!bucket[rest.id]) counts.runs++;
    bucket[rest.id] = { ...rest, ...(name ? { name } : {}) };
    stack.runs_as_of[workflow] = now;
  }
  for (const [key, bucket] of Object.entries(stack.runs)) {
    const ids = Object.keys(bucket);
    if (ids.length <= MAX_RUNS) continue;
    const keep = ids.sort((a, b) => new Date(bucket[b].at) - new Date(bucket[a].at)).slice(0, MAX_RUNS);
    stack.runs[key] = Object.fromEntries(keep.map((id) => [id, bucket[id]]));
  }
  return counts;
}

// items: [{ name, content, file? }]. One unreadable file never stops the others.
export function mapItems(dir, items, { now = new Date().toISOString() } = {}) {
  const stack = loadStack(dir);
  const mapped = [];
  const skipped = [];
  for (const item of items) {
    try {
      const fragment = read(item.name, item.content, { file: item.file });
      const counts = merge(stack, fragment, now);
      mapped.push({ name: item.name, read_as: fragment.reader, ...counts });
    } catch (error) {
      if (!error.code) throw error;
      skipped.push({ name: item.name, why: error.message });
    }
  }
  if (mapped.length) {
    stack.mapped = [...stack.mapped, ...mapped.map((m) => ({ at: now, name: m.name, read_as: m.read_as }))].slice(-200);
    writeJson(stackFile(dir), stack);
  }
  return { mapped, skipped, stack: describe(stack) };
}

export function mapPaths(dir, paths, options) {
  const items = [];
  for (const p of paths) {
    const full = path.resolve(p);
    if (!fs.existsSync(full)) fail('missing_file', `Nothing at ${p}.`);
    for (const file of filesIn(full)) items.push({ name: path.basename(file), content: fs.readFileSync(file, 'utf8'), file });
  }
  if (!items.length) fail('nothing_to_map', 'No .json or .csv files there.', 'Run gluely formats to see what Gluely reads.');
  return mapItems(dir, items, options);
}

// What Gluely understands, in a few numbers and names.
export function describe(stack) {
  const workflows = Object.values(stack.workflows).map((wf) => {
    const runs = Object.keys(stack.runs[wf.key] || {}).length;
    const kinds = {};
    for (const step of wf.steps) if (!step.disabled) kinds[step.kind] = (kinds[step.kind] || 0) + 1;
    return { key: wf.key, name: wf.name, tool: wf.tool, active: wf.active, triggers: wf.triggers, steps: wf.steps.length, kinds, tools: [...new Set(wf.steps.map((s) => s.tool).filter(Boolean))].sort(), runs };
  });
  const known = new Set(Object.keys(stack.workflows));
  return {
    workflows,
    runs_without_workflow: Object.entries(stack.runs).filter(([key]) => !known.has(key)).map(([key, bucket]) => ({ key, name: Object.values(bucket)[0]?.name || key, runs: Object.keys(bucket).length })),
    tables: Object.values(stack.tables).map((t) => ({ key: t.key, name: t.name, rows: t.rows, columns: t.columns.length + (t.date_column ? 1 : 0), ordered_by: t.date_column })),
    campaigns: Object.values(stack.campaigns).map((c) => ({ key: c.key, name: c.name, tool: c.tool, days: Object.keys(c.days).length, sent: Object.values(c.days).reduce((sum, d) => sum + d.sent, 0) })),
    totals: {
      workflows: workflows.length, tables: Object.keys(stack.tables).length, campaigns: Object.keys(stack.campaigns).length,
      runs: Object.values(stack.runs).reduce((sum, bucket) => sum + Object.keys(bucket).length, 0),
    },
  };
}

export function forget(dir, key) {
  const stack = loadStack(dir);
  const hit = ['workflows', 'tables', 'campaigns', 'runs'].filter((kind) => key in stack[kind]);
  if (!hit.length) fail('unknown_key', `Nothing mapped under "${key}".`, 'Run gluely stack to see the keys.');
  for (const kind of hit) delete stack[kind][key];
  delete stack.runs_as_of[key];
  writeJson(stackFile(dir), stack);
  return { forgot: key, from: hit };
}
