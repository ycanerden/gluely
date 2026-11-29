// A retried command must not write its row twice. The caller names a write with --key, and
// a second write under the same key in the same ledger adds nothing and returns the first row.
// Every append-only file in the workspace is written through here.
import fs from 'node:fs';
import path from 'node:path';

export const request = { key: null, count: 0, duplicates: [] };

export function begin(key) {
  request.key = key === undefined || key === null || key === true || key === '' ? null : String(key);
  request.count = 0;
  request.duplicates = [];
}

// What a row says, without what changes on every write.
const content = ({ id, at, key, by, context_version, ...said }) => JSON.stringify(said);

export function appendRow(file, row) {
  let stored = row;
  if (request.key) {
    // One command may write several rows, such as an import. Each gets its own key.
    const key = request.count ? `${request.key}#${request.count + 1}` : request.key;
    request.count += 1;
    if (fs.existsSync(file)) {
      const needle = JSON.stringify(key);
      for (const text of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!text.includes(needle)) continue;
        let had;
        try { had = JSON.parse(text); } catch { continue; }
        if (had.key !== key) continue;
        request.duplicates.push({ key, ...(had.id ? { id: had.id } : {}), file: path.basename(file), differs: content(had) !== content(row) });
        return had;
      }
    }
    stored = { ...row, key };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(stored)}\n`);
  return stored;
}
