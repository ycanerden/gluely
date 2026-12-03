// Agents are the main users. The MCP server has to offer everything the CLI does, over
// stdio for a local agent and over HTTP for a hosted one, with one company per token.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { commands } from '../src/cli.js';
import { serveHttp, tenantDir, toolList } from '../src/mcp.js';
import { ACME, BIN, call, flow, rpc, stdio, tmp } from './helpers.js';

const read = (name) => fs.readFileSync(path.join(ACME, name), 'utf8');
const body = (reply) => reply.result.structuredContent;

test('every command a person has, an agent has too', () => {
  const tools = toolList().map((t) => t.name.replace('gluely_', '').replace('rule_set', 'rules'));
  for (const name of Object.keys(commands)) assert.ok(tools.includes(name), `no MCP tool for "${name}"`);
  for (const t of toolList()) {
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(t.description.length > 20);
  }
});

test('stdio: an agent maps, audits and records a verdict', async () => {
  const dir = tmp();
  const replies = await stdio(dir, [
    rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-agent', version: '1' } }),
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    rpc(2, 'tools/list'),
    call(3, 'gluely_map', { path: ACME }),
    call(4, 'gluely_audit'),
    call(5, 'gluely_dismiss', { id: 'f-02b3e8ab' }),
    call(6, 'gluely_accept', { id: 'f-829bb0e6', note: 'confirmed by Sam' }),
    call(7, 'gluely_nope'),
    rpc(8, 'nope/nope'),
  ]);
  const by = (id) => replies.find((r) => r.id === id);
  assert.equal(replies.length, 8, 'a notification gets no reply');
  assert.equal(by(1).result.protocolVersion, '2025-06-18');
  assert.match(by(1).result.instructions, /Never record a verdict the person did not give/);
  assert.equal(by(2).result.tools.length, toolList().length);
  assert.equal(body(by(3)).mapped.length, 6);
  assert.ok(body(by(4)).findings.length >= 15);
  // A dismissal with no reason is refused for an agent exactly as it is for a person.
  assert.equal(by(5).result.isError, true);
  assert.equal(body(by(5)).error.code, 'usage');
  assert.equal(body(by(6)).by, 'test-agent');
  assert.equal(by(7).result.isError, true);
  assert.equal(by(8).error.code, -32601);
});

test('http: one private stack per token, and nothing without one', async (t) => {
  const data = tmp();
  const { server, url } = await serveHttp(commands, { port: 0, data, tokens: ['token-acme', 'token-other'], version: 'test' });
  t.after(() => server.close());
  const post = (token, message) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(message) });
  const ask = async (token, message) => (await post(token, message)).json();

  assert.equal((await post(null, rpc(1, 'tools/list'))).status, 401);
  assert.equal((await post('wrong', rpc(1, 'tools/list'))).status, 401);
  assert.equal((await fetch(url.replace('/mcp', '/healthz'))).status, 200);
  assert.equal((await post('token-acme', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);

  // A hosted Gluely takes content, never a path on its own disk.
  const refused = await ask('token-acme', call(2, 'gluely_map', { path: '/etc' }));
  assert.equal(body(refused).error.code, 'needs_content');

  for (const name of ['enrich-new-signups.json', 'executions.json', 'campaign-stats.csv']) {
    const mapped = await ask('token-acme', call(3, 'gluely_map', { name, content: read(name) }));
    assert.equal(body(mapped).mapped.length, 1, name);
  }
  const audit = body(await ask('token-acme', call(4, 'gluely_audit')));
  assert.ok(audit.findings.some((f) => f.rule === 'runs-empty'));

  // With no file on the server to patch, a fix comes back as exact edits.
  const swallowed = audit.findings.find((f) => f.rule === 'errors-swallowed');
  const fix = body(await ask('token-acme', call(5, 'gluely_fix', { id: swallowed.id })));
  assert.equal(fix.patched, false);
  assert.deepEqual(fix.edits, [{ node: 'Find email', set: { onError: 'stopWorkflow' }, remove: ['continueOnFail'] }]);

  // The other token sees none of it.
  const other = body(await ask('token-other', call(6, 'gluely_stack')));
  assert.deepEqual(other.totals, { workflows: 0, tables: 0, campaigns: 0, runs: 0 });
  assert.ok(fs.existsSync(path.join(tenantDir(data, 'token-acme'), 'stack.json')));
  assert.equal(fs.existsSync(path.join(tenantDir(data, 'token-other'), 'stack.json')), false);
  assert.doesNotMatch(fs.readdirSync(data).join(' '), /token/);

  // A batch gets a batch back.
  const batch = await ask('token-acme', [rpc(7, 'ping'), rpc(8, 'tools/list')]);
  assert.deepEqual(batch.map((r) => r.id), [7, 8]);
});

test('gluely serve refuses to start open to the network without a token', async () => {
  const run = (args, env = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, 'serve', ...args], { env: { ...process.env, GLUELY_TOKENS: '', NO_COLOR: '1', ...env } });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (status) => resolve({ status, err }));
  });
  const none = await run([]);
  assert.equal(none.status, 1);
  assert.match(none.err, /No tokens set/);
  const exposed = await run(['--open', '--host', '0.0.0.0']);
  assert.equal(exposed.status, 1);
  assert.match(exposed.err, /only binds to this machine/);
});

test('the Gluely format from an agent maps over MCP as content', async () => {
  const dir = tmp();
  const replies = await stdio(dir, [
    call(1, 'gluely_formats'),
    call(2, 'gluely_map', { name: 'zapier.json', content: JSON.stringify(flow('Zap', [{ name: 'Draft', kind: 'ai' }, { name: 'Send', kind: 'send' }])) }),
    call(3, 'gluely_audit'),
  ]);
  assert.equal(body(replies[0]).gluely_format.gluely, 1);
  assert.equal(body(replies[1]).mapped[0].read_as, 'gluely format');
  assert.deepEqual(body(replies[2]).findings.map((f) => f.rule).sort(), ['ai-send-unapproved', 'send-without-suppression']);
});
