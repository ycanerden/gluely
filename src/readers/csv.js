// Reads a CSV by what its header says it is: campaign stats, a run history, or a table
// such as a Clay or sheet export. A table keeps counts per column and never the rows.

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header = [], ...body] = rows.filter((r) => r.some((c) => c.trim()));
  const names = header.map((h) => h.trim().replace(/^﻿/, ''));
  return { header: names, rows: body.map((r) => names.map((_, i) => (r[i] ?? '').trim())) };
}

const norm = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const pick = (header, names) => header.findIndex((h) => names.includes(norm(h)));
const number = (value) => { const n = Number(String(value ?? '').replace(/[, ]/g, '')); return Number.isFinite(n) ? n : 0; };
const day = (value) => { const d = new Date(value); return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); };

const COLS = {
  campaign: ['campaign', 'campaign_name', 'sequence', 'sequence_name'],
  day: ['day', 'date', 'sent_date', 'sent_on'],
  sent: ['sent', 'emails_sent', 'contacted', 'leads_contacted', 'sends'],
  bounced: ['bounced', 'bounces', 'bounce'],
  replies: ['replies', 'replied', 'reply_count', 'total_replies'],
  positive: ['positive', 'positive_replies', 'interested'],
  unsubscribed: ['unsubscribed', 'unsubscribes', 'unsubs', 'opt_outs', 'optouts'],
  workflow: ['workflow', 'workflow_id', 'workflow_name', 'scenario', 'zap', 'automation'],
  at: ['at', 'started_at', 'startedat', 'started', 'time', 'timestamp', 'date'],
  status: ['status', 'result', 'state'],
  items: ['items_out', 'rows_out', 'items', 'rows', 'records', 'operations'],
};

// A cell a tool filled with its own error text is as empty as a blank one.
const EMPTY = /^(|null|undefined|none|n\/a|na|-|—|error|failed|no (data|results?|email|match)( found)?|not found|run condition not met|missing input)$/i;
const WINDOWS = 5;

function readCampaigns(header, rows, tool) {
  const at = Object.fromEntries(Object.entries(COLS).map(([key, names]) => [key, pick(header, names)]));
  const campaigns = {};
  for (const row of rows) {
    const name = row[at.campaign];
    const on = at.day >= 0 ? day(row[at.day]) : null;
    if (!name || !on) continue;
    const c = (campaigns[name] ||= { key: `${tool}:${name}`, name, tool, days: {} });
    const d = (c.days[on] ||= { sent: 0, bounced: 0, replies: 0, positive: 0, unsubscribed: 0 });
    for (const field of ['sent', 'bounced', 'replies', 'positive', 'unsubscribed']) if (at[field] >= 0) d[field] += number(row[at[field]]);
  }
  return Object.values(campaigns);
}

function readRuns(header, rows) {
  const at = Object.fromEntries(['workflow', 'at', 'status', 'items'].map((key) => [key, pick(header, COLS[key])]));
  return rows.map((row, i) => {
    const when = new Date(row[at.at]);
    if (!row[at.workflow] || Number.isNaN(when.getTime())) return null;
    const status = String(row[at.status] || '').toLowerCase();
    return {
      workflow: `runs:${row[at.workflow]}`, workflow_name: row[at.workflow], id: `${row[at.workflow]}-${when.toISOString()}-${i}`, at: when.toISOString(),
      status: /^(success|succeeded|ok|done|completed|finished)$/.test(status) ? 'success' : /^(error|errored|failed|failure|crashed)$/.test(status) ? 'error' : 'other',
      ...(at.items >= 0 && row[at.items] !== '' ? { items_out: number(row[at.items]) } : {}),
    };
  }).filter(Boolean);
}

function readTable(header, rows, name) {
  // The first column that is mostly dates puts the rows in order. Without one, file order stands.
  const dateColumn = header.findIndex((h, i) => {
    if (!/creat|added|date|time|updated|enriched|run|imported/i.test(h)) return false;
    const values = rows.map((r) => r[i]).filter(Boolean);
    return values.length >= rows.length * 0.8 && values.every((v) => !Number.isNaN(new Date(v).getTime()));
  });
  const ordered = dateColumn >= 0 ? [...rows].sort((a, b) => new Date(a[dateColumn]) - new Date(b[dateColumn])) : rows;
  const size = Math.ceil(ordered.length / WINDOWS) || 1;
  const columns = header.map((h, i) => {
    if (i === dateColumn) return null;
    const windows = [];
    for (let start = 0; start < ordered.length; start += size) {
      const slice = ordered.slice(start, start + size);
      windows.push({
        rows: slice.length,
        filled: slice.filter((r) => !EMPTY.test(r[i])).length,
        ...(dateColumn >= 0 ? { from: day(slice[0][dateColumn]), to: day(slice[slice.length - 1][dateColumn]) } : {}),
      });
    }
    return { name: h, filled: windows.reduce((sum, w) => sum + w.filled, 0), windows };
  }).filter(Boolean);
  return { key: `table:${name}`, name, rows: rows.length, date_column: dateColumn >= 0 ? header[dateColumn] : null, columns };
}

export function read(text, { name = 'table' } = {}) {
  const { header, rows } = parseCsv(text);
  if (!header.length || !rows.length) return null;
  const has = (key) => pick(header, COLS[key]) >= 0;
  if (has('campaign') && has('sent')) return { reader: 'campaign stats', campaigns: readCampaigns(header, rows, 'campaigns') };
  if (has('workflow') && has('status') && has('at')) return { reader: 'run history', runs: readRuns(header, rows) };
  return { reader: 'table', tables: [readTable(header, rows, name.replace(/\.csv$/i, ''))] };
}
