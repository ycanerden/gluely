// Bring history in from a spreadsheet. Each CSV column is a flag of the matching add
// command (talks: with, summary, account, pain...; revenue: type, account, amount...;
// measurements: bet, n, hits, on...). Every row goes through the same checks as the CLI,
// and the import is all or nothing: one bad row and the ledger is left as it was.
import fs from 'node:fs';
import path from 'node:path';
import { measureBet } from './bets.js';
import { LEDGERS } from './ledger.js';
import { fail, GluelyError } from './output.js';
import { addRevenue } from './revenue.js';
import { addTalk } from './talks.js';
import { parseCsv } from './workspace.js';

const KINDS = {
  talks: (ws, row) => addTalk(ws, row),
  revenue: (ws, row) => addRevenue(ws, row),
  measurements: (ws, row, { bet }) => {
    const id = row.bet || bet;
    if (!id) fail('usage', 'A measurements file needs a bet column, or pass --bet <id>.');
    const { bet: _drop, ...flags } = row;
    return measureBet(ws, id, flags);
  },
};

export function importRows(ws, kind, file, { bet, by } = {}) {
  if (!KINDS[kind] || !file) fail('usage', `Usage: gluely import <${Object.keys(KINDS).join('|')}> <file.csv> [--bet <id>]. Columns are the flags of the matching add command, without the dashes.`);
  const full = path.resolve(file);
  if (!fs.existsSync(full)) fail('missing_file', `No file at ${file}.`);
  const { header, rows } = parseCsv(fs.readFileSync(full, 'utf8'));
  if (!rows.length) fail('empty_list', `${file} has no rows.`);
  const ledger = path.join(ws, LEDGERS[kind].file);
  const before = fs.existsSync(ledger) ? fs.readFileSync(ledger) : null;
  const warnings = [];
  let done = 0;
  try {
    for (const raw of rows) {
      const row = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== '').map(([k, v]) => [k.replace(/_/g, '-'), v]));
      const result = KINDS[kind](ws, { ...row, by: row.by || by }, { bet });
      for (const w of result.warnings || []) warnings.push(`line ${done + 2}: ${w}`);
      done += 1;
    }
  } catch (error) {
    // Put the ledger back exactly as it was, so a half import never has to be untangled.
    if (before === null) fs.rmSync(ledger, { force: true }); else fs.writeFileSync(ledger, before);
    if (error instanceof GluelyError) fail('bad_row', `Line ${done + 2} of ${file}: ${error.message}`, `Nothing was imported. ${error.hint || 'Fix that row and run it again.'}`);
    throw error;
  }
  return { ledger: LEDGERS[kind].file, file, columns: header, imported: done, warnings };
}
