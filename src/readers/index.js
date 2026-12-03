// One door in. Whatever a person or an agent hands over, a reader either understands it
// or says plainly that it doesn't. Nothing is guessed.
import { fail } from '../output.js';
import * as csv from './csv.js';
import * as generic from './generic.js';
import * as n8n from './n8n.js';

export const READS = [
  { what: 'n8n workflow', how: 'In n8n, open the workflow menu and choose Download. Or GET /api/v1/workflows from your n8n.' },
  { what: 'n8n executions', how: 'GET /api/v1/executions?includeData=true from your n8n. Gluely keeps counts per step and drops the rows.' },
  { what: 'A table, as CSV', how: 'Export a Clay table, a sheet or a CRM view. Gluely keeps how full each column is over time, never the rows.' },
  { what: 'Campaign stats, as CSV', how: 'Columns: campaign, day, sent, and any of bounced, replies, positive, unsubscribed. One row per campaign per day.' },
  { what: 'Run history, as CSV', how: 'Columns: workflow, at, status, and optionally items_out. For any tool that runs things on a schedule.' },
  { what: 'Anything else', how: 'Describe it in the Gluely format (gluely formats --json shows it). This is how Make, Zapier, Clay and CRM workflows come in today.' },
];

export function read(name, content, { file } = {}) {
  const text = String(content ?? '').replace(/^﻿/, '');
  const trimmed = text.trimStart();
  if (!trimmed) fail('empty', `${name} is empty.`);
  if (trimmed[0] === '{' || trimmed[0] === '[') {
    let json;
    try { json = JSON.parse(text); } catch (error) { fail('bad_json', `${name} is not valid JSON: ${error.message}`); }
    if (generic.detect(json)) return generic.read(json);
    if (n8n.detect(json)) return n8n.read(json, { file });
    fail('unknown_format', `${name} is JSON, but not a shape Gluely reads yet.`, 'Run gluely formats to see what it reads, or describe the tool in the Gluely format.');
  }
  const fragment = csv.read(text, { name });
  if (!fragment) fail('unknown_format', `${name} is neither JSON nor a CSV with a header and rows.`, 'Run gluely formats to see what it reads.');
  return fragment;
}
