import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit, fix, rulesReport, setRule, show, verdict } from './audit.js';
import { serveHttp, serveStdio } from './mcp.js';
import { color, fail, GluelyError, plural } from './output.js';
import { FORMAT } from './readers/generic.js';
import { READS } from './readers/index.js';
import { pct } from './stats.js';
import { dataDir, describe, forget, loadStack, mapItems, mapPaths } from './store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const BOOLEAN_FLAGS = new Set(['json', 'help', 'version', 'all', 'strict', 'open']);

const HELP = `gluely ${VERSION}: reads the go-to-market stack you already run, and tells you where it is broken.

  gluely audit <file or folder>...     map exports, then audit everything
  gluely audit [--all] [--strict]      audit what is mapped. --strict exits 1 on a high finding
  gluely show <id>                     one finding: evidence, why it matters, the fix
  gluely accept <id> [--note "..."]    it is real. If it comes back after a fix, you hear about it
  gluely dismiss <id> --why "..."      not a problem here. The reason teaches the rule
  gluely reopen <id>                   take a verdict back
  gluely fix <id>                      the change to make. Writes a patched copy where it safely can

  gluely map <file or folder>...       hand over exports without auditing
  gluely stack                         what Gluely understands of your stack
  gluely forget <key>                  remove something that was mapped
  gluely formats                       what Gluely reads, and how to export it
  gluely rules                         every rule, and how often it was right
  gluely rules set <id> on|off|auto    overrule the automatic muting

  gluely mcp                           serve all of this to your agent, over stdio
  gluely serve [--port 8787]           serve it over HTTP, one private folder per token

Add --json to any command. --dir <folder> says where Gluely keeps its memory (default .gluely).
Gluely never calls a model and never changes your tools. It reads, checks and remembers.`;

export function parseArgs(argv) {
  const parsed = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { parsed._.push(arg); continue; }
    const body = arg.slice(2);
    const eq = body.indexOf('=');
    if (eq > -1) parsed.flags[body.slice(0, eq)] = body.slice(eq + 1);
    else if (BOOLEAN_FLAGS.has(body)) parsed.flags[body] = true;
    else if (i + 1 < argv.length) parsed.flags[body] = argv[++i];
    else fail('usage', `--${body} needs a value.`);
  }
  return parsed;
}

const dirOf = (args) => dataDir(args.flags.dir);
const nowOf = (args) => {
  if (!args.flags.now) return undefined;
  const t = Date.parse(args.flags.now);
  if (Number.isNaN(t)) fail('usage', '--now must be a date, for example 2026-01-31T09:00:00Z.');
  return t;
};
const ok = (text) => console.log(`${color.green('✔')} ${text}`);
const SEVERITY = { high: color.red, medium: color.yellow, low: color.dim };
const STATUS = { regressed: 'came back', confirmed: 'confirmed', dismissed: 'dismissed', open: '' };

function renderMapped(data) {
  for (const m of data.mapped) {
    const parts = ['workflows', 'runs', 'tables', 'campaigns'].filter((k) => m[k]).map((k) => plural(m[k], k.slice(0, -1)));
    ok(`${m.name}  ${color.dim(`${m.read_as}${parts.length ? `: ${parts.join(', ')}` : ''}`)}`);
  }
  for (const s of data.skipped) console.log(`${color.yellow('!')} ${s.name}  ${color.dim(`skipped: ${s.why}`)}`);
}

function renderAudit(data) {
  const s = data.stack;
  console.log(color.bold('Gluely audit') + color.dim(`   ${plural(s.workflows, 'workflow')}, ${plural(s.tables, 'table')}, ${plural(s.campaigns, 'campaign')}, ${plural(s.runs, 'run')}`));
  for (const f of data.fixed) console.log(`\n${color.green('FIXED ')} ${f.id}  ${f.title}\n       ${color.dim(f.where)}`);
  for (const f of data.findings) {
    const tag = [STATUS[f.status], f.muted ? 'muted rule' : '', f.rule_trust === 'unproven' ? '' : `rule ${f.rule_trust}`].filter(Boolean).join(', ');
    console.log(`\n${SEVERITY[f.severity](f.severity.toUpperCase().padEnd(6))} ${f.id}  ${color.bold(f.title)}${tag ? color.dim(`   ${tag}`) : ''}`);
    console.log(`       ${color.dim(f.where)}`);
    console.log(`       ${f.evidence}`);
    console.log(`       ${color.cyan('fix')} ${f.fix.text}${f.fix.patchable ? color.dim(`  (gluely fix ${f.id})`) : ''}`);
    if (f.same_step) console.log(color.dim(`       also on this step: ${f.same_step.join(', ')}`));
  }
  const c = data.counts;
  const tail = [plural(c.open, 'open finding'), c.regressed && `${c.regressed} came back`, c.confirmed && `${c.confirmed} confirmed`, c.fixed_since_last_audit && `${c.fixed_since_last_audit} fixed since last audit`, c.dismissed && `${c.dismissed} dismissed`, c.muted && `${c.muted} from muted rules`].filter(Boolean);
  console.log(`\n${tail.join(', ')}.`);
  console.log(`${color.cyan('→')} ${data.next}`);
}

function renderStack(data) {
  if (!data.totals.workflows && !data.totals.tables && !data.totals.campaigns && !data.totals.runs) {
    console.log(color.dim('Nothing mapped yet. Try: gluely audit <file or folder>'));
    return;
  }
  for (const w of data.workflows) {
    const kinds = Object.entries(w.kinds).map(([k, n]) => (n > 1 ? `${n} ${k}` : k)).join(', ');
    console.log(`${color.bold(w.name)}  ${color.dim(`${w.tool}${w.active === false ? ', inactive' : ''}, ${plural(w.steps, 'step')}, ${plural(w.runs, 'run')}`)}`);
    console.log(`  ${color.dim(kinds)}`);
    console.log(`  ${color.dim(`key ${w.key}`)}`);
  }
  for (const r of data.runs_without_workflow) console.log(`${color.bold(r.name)}  ${color.dim(`${plural(r.runs, 'run')}, workflow not mapped. key ${r.key}`)}`);
  for (const t of data.tables) console.log(`${color.bold(t.name)}  ${color.dim(`table, ${t.rows} rows, ${t.columns} columns${t.ordered_by ? `, ordered by ${t.ordered_by}` : ''}. key ${t.key}`)}`);
  for (const c of data.campaigns) console.log(`${color.bold(c.name)}  ${color.dim(`campaign, ${c.sent} sent over ${plural(c.days, 'day')}. key ${c.key}`)}`);
}

// Each command returns { data, render, exit }. `render` is skipped under --json.
export const commands = {
  audit(args) {
    const dir = dirOf(args);
    const now = nowOf(args);
    const mapped = args._.length ? mapPaths(dir, args._, now ? { now: new Date(now).toISOString() } : {}) : null;
    const data = audit(dir, { now, all: Boolean(args.flags.all) && args.flags.all !== 'false' });
    if (mapped) Object.assign(data, { mapped: mapped.mapped, skipped: mapped.skipped });
    return {
      data,
      exit: args.flags.strict && data.counts.high ? 1 : 0,
      render() { if (mapped) { renderMapped(mapped); console.log(); } renderAudit(data); },
    };
  },

  map(args) {
    const dir = dirOf(args);
    const now = nowOf(args);
    const options = now ? { now: new Date(now).toISOString() } : {};
    const { content, name } = args.flags;
    const from = args.flags.path ? [args.flags.path] : args._;
    let data;
    if (content !== undefined) data = mapItems(dir, [{ name: name || 'export', content }], options);
    else if (args.remote) fail('needs_content', 'A hosted Gluely cannot read your disk.', 'Pass name and content.');
    else if (from.length) data = mapPaths(dir, from, options);
    else fail('usage', 'Usage: gluely map <file or folder>...');
    if (!data.mapped.length) fail('nothing_mapped', data.skipped.map((s) => `${s.name}: ${s.why}`).join(' '), 'Run gluely formats to see what Gluely reads.');
    return { data, render: () => renderMapped(data) };
  },

  stack(args) {
    const data = describe(loadStack(dirOf(args)));
    return { data, render: () => renderStack(data) };
  },

  show(args) {
    if (!args._[0]) fail('usage', 'Usage: gluely show <id>');
    const data = show(dirOf(args), args._[0], { now: nowOf(args) });
    return {
      data,
      render() {
        console.log(`${color.bold(data.title)}  ${color.dim(data.id)}\n${color.dim(data.where)}`);
        if (data.present === false) { console.log(color.dim(data.fixed_at ? `Fixed on ${data.fixed_at.slice(0, 10)}.` : 'No longer in the stack.')); return; }
        console.log(`\n${data.evidence}\n\n${color.dim('Why it matters')}  ${data.why}\n${color.dim('Fix')}  ${data.fix.text}`);
        console.log(color.dim(`\nRule ${data.rule}, ${data.basis === 'fact' ? 'read straight from the export' : 'inferred, so your verdict counts double'}.`));
      },
    };
  },

  accept: (args) => verdictCommand(args, 'accepted'),
  dismiss: (args) => verdictCommand(args, 'dismissed'),
  reopen: (args) => verdictCommand(args, 'reopened'),

  fix(args) {
    if (!args._[0]) fail('usage', 'Usage: gluely fix <id>');
    const data = fix(dirOf(args), args._[0], { now: nowOf(args), remote: args.remote });
    return {
      data,
      render() {
        console.log(`${color.bold(data.where)}\n${data.text}`);
        for (const c of data.changes || []) console.log(`  ${c.node}: ${c.field}  ${color.red(JSON.stringify(c.from))} ${color.dim('→')} ${color.green(JSON.stringify(c.to))}`);
        for (const e of data.edits || []) console.log(`  ${e.node}: ${[...Object.entries(e.set || {}).map(([k, v]) => `set ${k} to ${JSON.stringify(v)}`), ...(e.remove || []).map((k) => `remove ${k}`)].join(', ')}`);
        if (data.file) ok(`Patched copy written to ${data.file}`);
        console.log(color.dim(data.note));
      },
    };
  },

  rules(args) {
    const dir = dirOf(args);
    if (args._[0] === 'set') {
      const data = setRule(dir, args._[1], args._[2]);
      return { data, render: () => ok(`${data.id} is ${data.setting}`) };
    }
    if (args._[0]) fail('usage', 'Usage: gluely rules | gluely rules set <id> on|off|auto');
    const data = rulesReport(dir);
    return {
      data,
      render() {
        console.log(color.bold('Rules') + color.dim('   and how often each one was right'));
        for (const r of data.rules) {
          const total = r.verdicts.accepted + r.verdicts.dismissed;
          const record = total ? `${r.verdicts.accepted} of ${total} real${r.right ? `, so between ${pct(r.right.low)} and ${pct(r.right.high)}` : ''}` : 'no verdicts yet';
          const state = r.setting === 'off' ? color.red('off') : !r.speaking ? color.yellow('muted') : r.trust;
          console.log(`\n${r.id.padEnd(26)} ${String(state).padEnd(9)} ${color.dim(record)}`);
          console.log(`  ${r.title}  ${color.dim(`${r.severity}, ${r.basis}`)}`);
          for (const reason of r.dismissed_because) console.log(color.dim(`  dismissed: ${reason}`));
        }
        console.log(`\n${color.dim(data.note)}`);
      },
    };
  },

  forget(args) {
    if (!args._[0]) fail('usage', 'Usage: gluely forget <key>');
    const data = forget(dirOf(args), args._[0]);
    return { data, render: () => ok(`Forgot ${data.forgot}`) };
  },

  formats() {
    const data = { reads: READS, gluely_format: FORMAT, kept: 'Structure and counts. Rows, pinned data and keys are never stored.' };
    return {
      data,
      render() {
        console.log(color.bold('What Gluely reads'));
        for (const r of data.reads) console.log(`\n${r.what}\n  ${color.dim(r.how)}`);
        console.log(`\n${color.dim(data.kept)}`);
      },
    };
  },
};

function verdictCommand(args, kind) {
  const word = { accepted: 'accept', dismissed: 'dismiss', reopened: 'reopen' }[kind];
  if (!args._[0]) fail('usage', `Usage: gluely ${word} <id>${kind === 'dismissed' ? ' --why "..."' : ''}`);
  const data = verdict(dirOf(args), args._[0], kind, { by: args.flags.by, note: kind === 'dismissed' ? args.flags.why : args.flags.note });
  return {
    data,
    render() {
      ok(`${data.id} ${kind}  ${color.dim(data.where)}`);
      const r = data.rule_now;
      console.log(color.dim(`  Rule ${data.rule}: ${r.accepted} real, ${r.dismissed} dismissed, ${r.trust}.`));
    },
  };
}

export async function main(argv) {
  const wantsJson = argv.includes('--json');
  try {
    const args = parseArgs(argv);
    const [name, ...rest] = args._;
    args._ = rest;
    if (args.flags.version) { console.log(VERSION); return 0; }
    if (args.flags.help || !name) { console.log(HELP); return 0; }
    if (name === 'mcp') { await serveStdio(commands, { dir: dirOf(args), version: VERSION }); return 0; }
    if (name === 'serve') {
      const tokens = (process.env.GLUELY_TOKENS || '').split(',').map((t) => t.trim()).filter(Boolean);
      const open = Boolean(args.flags.open);
      if (!open && !tokens.length) fail('no_tokens', 'No tokens set.', 'Set GLUELY_TOKENS to a comma-separated list, or pass --open to serve one stack without a token on this machine only.');
      const host = args.flags.host || (open ? '127.0.0.1' : '0.0.0.0');
      if (open && host !== '127.0.0.1' && host !== 'localhost') fail('unsafe', '--open serves without a token, so it only binds to this machine.', 'Drop --host, or set GLUELY_TOKENS.');
      const { url } = await serveHttp(commands, { port: args.flags.port ? Number(args.flags.port) : 8787, host, data: path.resolve(args.flags.data || process.env.GLUELY_DATA || '.gluely-data'), tokens, open, version: VERSION });
      console.log(`${color.green('✔')} Gluely is serving MCP at ${color.cyan(url)}${open ? color.dim('   no token, this machine only') : color.dim(`   ${plural(tokens.length, 'token')}`)}`);
      await new Promise(() => {});
    }
    const command = commands[name];
    if (!command) fail('unknown_command', `Unknown command "${name}".`, 'Run gluely --help.');
    const { data, render, exit = 0 } = await command(args);
    if (args.flags.json) console.log(JSON.stringify(data, null, 2));
    else render();
    return exit;
  } catch (error) {
    if (!(error instanceof GluelyError)) throw error;
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: { code: error.code, message: error.message, hint: error.hint } }, null, 2));
    else {
      console.error(`${color.red('✘')} ${error.message}`);
      if (error.hint) console.error(`${color.cyan('→')} ${error.hint}`);
    }
    return 1;
  }
}
