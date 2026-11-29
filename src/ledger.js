// The lab's ledgers: one append-only file per kind of thing that happened. This module is
// the only place that touches them, so moving the memory to a database later means
// replacing these two functions (append and read) and nothing else. See docs/store-contract.md.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { refuseNames } from './log.js';
import { appendRow } from './once.js';
import { fail } from './output.js';
import { contextVersion } from './workspace.js';

export const LEDGERS = {
  measurements: { file: 'learning/measurements.jsonl', prefix: 'm', what: 'what each bet measured' },
  talks: { file: 'learning/talks.jsonl', prefix: 'talk', what: 'every conversation worth remembering' },
  revenue: { file: 'learning/revenue.jsonl', prefix: 'rev', what: 'customers and money: won, lost, grown, churned' },
  sightings: { file: 'learning/sightings.jsonl', prefix: 'saw', what: 'what each competitor was seen doing' },
  ideas: { file: 'learning/ideas.jsonl', prefix: 'idea', what: 'roulette spins and the ideas they produced' },
};

const fileOf = (ws, name) => {
  if (!LEDGERS[name]) throw new Error(`unknown ledger ${name}`);
  return path.join(ws, LEDGERS[name].file);
};

export const newId = (prefix) => `${prefix}-${crypto.randomBytes(3).toString('hex')}`;
export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

// A day like 2026-11-02. Never in the future: the ledgers hold what happened, not plans.
export function readDay(value, { flag = 'on', future = false, now = Date.now() } = {}) {
  if (value === undefined || value === null || value === '' || value === true) return today(now);
  const day = String(value);
  const parsed = Date.parse(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== day) {
    fail('bad_date', `--${flag} must be a day like 2026-11-02.`);
  }
  if (!future && day > today(now)) fail('bad_date', `--${flag} ${day} is in the future. The ledgers hold what already happened.`, `Today is ${today(now)}. Gluely keeps days in UTC.`);
  return day;
}

export function readNumber(flag, value, { min = 0, fallback = 0, whole = false } = {}) {
  if (value === undefined || value === null || value === '' || value === true) return fallback;
  const text = String(value).replace(/[, ]/g, '');
  // Plain digits only: 1e308 and 0x10 are numbers to a computer and typos to everyone else.
  const n = /^-?(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
  if (!Number.isFinite(n) || n < min || Math.abs(n) > Number.MAX_SAFE_INTEGER) fail('bad_number', `--${flag} must be a number of ${min} or more.`);
  if (whole && !Number.isInteger(n)) fail('bad_number', `--${flag} must be a whole number.`);
  return n;
}

// "3%" and "0.03" both mean three in a hundred.
export function readShare(flag, value) {
  if (value === undefined || value === null || value === '' || value === true) return null;
  const text = String(value).trim();
  const n = Number(text.replace(/%$/, '').replace(/[, ]/g, ''));
  if (!Number.isFinite(n) || n < 0) fail('bad_number', `--${flag} must be a number, such as 0.03 or 3%.`);
  return text.endsWith('%') ? n / 100 : n;
}

export const asList = (value) => (value === undefined || value === null || value === true || value === ''
  ? []
  : (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split('|')).map((v) => v.trim()).filter(Boolean));

export function append(ws, name, entry, { by, check = [] } = {}) {
  refuseNames(check.filter((v) => typeof v === 'string'));
  const full = fileOf(ws, name);
  const stamped = {
    id: entry.id || newId(LEDGERS[name].prefix),
    at: new Date().toISOString(),
    ...entry,
    by: by || entry.by || 'human',
    context_version: contextVersion(ws).version,
  };
  // A write named with --key lands once, however often it is retried.
  return appendRow(full, stamped);
}

// Ledgers are never edited. A wrong row is retracted by a new row that points at it, so
// the mistake and its correction both stay in the history.
export function retract(ws, id, { why, by } = {}) {
  if (!id) fail('usage', 'Usage: gluely retract <id> --why "<what was wrong>"');
  if (!why) fail('usage', 'A retraction needs --why, so the history says what was wrong.');
  for (const ledger of Object.keys(LEDGERS)) {
    const done = read(ws, ledger, { all: true }).find((row) => row.retracts === id);
    if (done) return { retracted: id, ledger, by_row: done.id, already: true, note: 'This row was already retracted, so nothing was added.' };
  }
  const name = Object.keys(LEDGERS).find((key) => read(ws, key).some((row) => row.id === id));
  if (!name) fail('unknown_entry', `No ledger row "${id}".`, String(id).startsWith('log-') ? `Decisions and corrections are closed with gluely log drop ${id} --why "<reason>".` : 'Run gluely search to find it. Rows already retracted are gone from view.');
  const row = append(ws, name, { retracts: id, why }, { by, check: [why] });
  return { retracted: id, ledger: name, by_row: row.id, note: 'The row stays in the file and no longer counts. Add the corrected version as a new row.' };
}

// Every row that still counts, oldest first, with the line it sits on so a search hit can point at it.
export function read(ws, name, { all = false } = {}) {
  const full = fileOf(ws, name);
  if (!fs.existsSync(full)) return [];
  const rows = [];
  fs.readFileSync(full, 'utf8').split('\n').forEach((text, index) => {
    if (!text.trim()) return;
    try {
      const row = JSON.parse(text);
      Object.defineProperty(row, 'line', { value: index + 1, enumerable: false });
      rows.push(row);
    } catch {
      fail('bad_ledger', `${LEDGERS[name].file} line ${index + 1} is not valid JSON.`, 'Ledgers are append-only. Fix or remove that line by hand, then commit.');
    }
  });
  if (all) return rows;
  const gone = new Set(rows.filter((r) => r.retracts).map((r) => r.retracts));
  return rows.filter((r) => !r.retracts && !gone.has(r.id));
}

export const ledgerFile = (name) => LEDGERS[name].file;

// Everything the lab remembers, as one stream of rows. Load it into any database.
export function exportAll(ws) {
  const rows = [];
  for (const name of Object.keys(LEDGERS)) for (const row of read(ws, name)) rows.push({ ledger: name, ...row });
  for (const [name, file] of [['log', 'learning/log.jsonl'], ['play_results', 'learning/plays.jsonl']]) {
    const full = path.join(ws, file);
    if (!fs.existsSync(full)) continue;
    for (const text of fs.readFileSync(full, 'utf8').split('\n').filter(Boolean)) {
      try { rows.push({ ledger: name, ...JSON.parse(text) }); } catch { /* a broken line is reported by its own command */ }
    }
  }
  return rows;
}
