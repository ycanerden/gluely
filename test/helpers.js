import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BIN = path.join(ROOT, 'bin', 'gluely.js');
export const ACME = path.join(ROOT, 'examples', 'acme');
export const NOW = '2026-01-31T09:00:00Z';

export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gluely-test-'));

// Run the real CLI, the way a person or an agent would.
export function gluely(dir, ...args) {
  const out = spawnSync(process.execPath, [BIN, ...args, '--dir', dir, '--now', NOW], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  let json = null;
  try { json = JSON.parse(out.stdout); } catch { /* not every call asks for JSON */ }
  return { status: out.status, stdout: out.stdout, stderr: out.stderr, json };
}

export const write = (dir, name, value) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
};

// A workflow in the Gluely format, from a short list of steps wired in a line.
export const flow = (name, steps, extra = {}) => ({
  gluely: 1,
  workflows: [{ name, tool: 'Make', active: true, steps, edges: steps.slice(1).map((s, i) => [steps[i].name, s.name]), error_workflow: true, ...extra }],
});

export const rulesOf = (result) => result.json.findings.map((f) => f.rule).sort();

// Talk MCP to `gluely mcp` over stdio: send every message, collect every reply.
export function stdio(dir, messages) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, 'mcp', '--dir', dir], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', () => resolve(out.split('\n').filter(Boolean).map((line) => JSON.parse(line))));
    child.stdin.end(messages.map((m) => `${JSON.stringify(m)}\n`).join(''));
  });
}

export const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
export const call = (id, name, args = {}) => rpc(id, 'tools/call', { name, arguments: args });
