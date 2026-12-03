# Gluely

Gluely reads the go-to-market stack you already run, and tells you where it is broken.

You hand it exports: workflows, run histories, tables, campaign numbers. It builds one picture of the stack, checks that picture against a set of rules, and shows each finding with its evidence and the change to make. You say which findings are real. Gluely remembers what you said, and the next audit is better for it.

It never calls a model and it never changes your tools. It reads, checks and remembers.

## Try it

You need Node 22 or newer. There is nothing else to install.

```bash
git clone https://github.com/ycanerden/gluely.git && cd gluely && npm link
```

```bash
gluely audit examples/acme
```

`examples/acme` is the stack of a company that does not exist, with one of nearly everything wrong in it. Three of the 17 findings:

```
Gluely audit   3 workflows, 1 table, 3 campaigns, 257 runs

HIGH   f-fd01dc67  It runs without error and produces nothing
       Enrich new signups › Find email
       99 runs in a row since 2026-01-27 finished without error and produced nothing. Before
       that it produced about 1 per run. The first step to go empty is "Find email". "Find
       email" is set to continue when it fails, so it has most likely been failing the whole time.
       fix Open the last run and read the error on "Find email": it is there, the run just
       did not stop for it. An expired key or a used-up quota is the usual cause.

HIGH   f-631fb478  A model writes it and nobody reads it before it sends
       Enrich new signups › Add to sequence
       "Write opener" writes it and "Add to sequence" sends it, with no person in between.

HIGH   f-79a5478b  A column went empty
       new-signups-table › work_email
       "work_email" was filled in 82 of 96 rows up to 2026-01-24, and in 0 of the 24 most
       recent, since 2026-01-25.
```

Then run it on your own exports:

```bash
gluely audit ~/exports
```

## What it reads

| Bring | How |
| --- | --- |
| n8n workflows | Download from the workflow menu, or `GET /api/v1/workflows` |
| n8n executions | `GET /api/v1/executions?includeData=true` |
| A table, as CSV | Export a Clay table, a sheet or a CRM view |
| Campaign stats, as CSV | Columns `campaign, day, sent`, and any of `bounced, replies, positive, unsubscribed` |
| Run history, as CSV | Columns `workflow, at, status`, and optionally `items_out` |
| Anything else | Describe it in the Gluely format: `gluely formats --json` |

n8n is the only tool with its own reader today. Make, Zapier, Clay workflows and CRM automations come in through the Gluely format, which is a short JSON description of steps and how they connect. Your agent can write it from what it sees in the tool. The same rules then apply.

## What it checks

`gluely rules` lists every rule and its record. There are 18.

From the shape of a workflow:

- a model writes a message and nothing waits for a person before it sends
- nothing before a send checks opt-outs, bounces or customers
- a step is set to continue on error, so a failure looks like a clean run
- a workflow has no error handler
- a key is typed straight into a step
- a check in the path is switched off
- a lookup is paid for and its result goes nowhere
- two tools do the same lookup for every row
- every row is enriched before any is filtered out
- a webhook takes requests from anyone

From a run history:

- it still runs green and has produced nothing for days
- it fails more often than the sample size can excuse
- it stopped running

From the data:

- a column that used to be filled went empty
- a column has never held anything
- bounces, opt-outs, or a drop in replies beyond what the sample explains

Every rate is a range, not a percentage. Two bounces in twenty sends proves nothing, so it sets off nothing.

## The loop

```bash
gluely accept f-829bb0e6 --note "Hunter key expired on the 27th"
gluely dismiss f-02b3e8ab --why "Instantly holds our blocklist"
gluely fix f-829bb0e6
```

- **Accept** says a finding is real. Fix it, export again, audit again, and Gluely reports it fixed. If it ever returns, it is not listed as new: it is marked as having come back, at the top.
- **Dismiss** needs a reason. The finding stays hidden. After five verdicts on a rule, one that was wrong most of the time is muted, and `gluely rules` shows the reasons people gave. `gluely rules set <id> on` overrules that.
- **Fix** says what to change. For some n8n findings it writes a patched copy of your export into `.gluely/fixes/` for you to read and import. Your original file and your n8n are not touched.

Everything it found and everything you said is in `.gluely/ledger.jsonl`, one line per event, never rewritten.

## Use it from your agent

Every command is also an MCP tool, so Claude, ChatGPT, Cursor or any other agent can do the fetching and the explaining while Gluely does the checking.

On your machine:

```bash
claude mcp add gluely -- gluely mcp
```

Then say: *audit my go-to-market stack*. The agent asks for exports or fetches them with its own connectors, hands them to Gluely, and walks you through the findings. A verdict is only recorded when you give one.

Hosted, for a team or for agents that only speak HTTP:

```bash
GLUELY_TOKENS=one-long-random-token gluely serve --port 8787
```

```bash
claude mcp add --transport http gluely https://your-host/mcp --header "Authorization: Bearer one-long-random-token"
```

Each token gets its own private folder, so one company never sees another's stack. There is a `Dockerfile` for this. There is no public hosted Gluely yet: you run your own.

## What it keeps

Structure and counts. For a workflow: the steps, their kinds, how they connect. For a table: how full each column is over time. For runs: when, whether it failed, how many items each step produced.

It does not keep rows, pinned data, message text or keys. A key found in a workflow is reported as where it is and how long it is, never its value.

## What it does not do yet

- Read replies, or draft objection handling from them.
- Read Clay, Make, Zapier or a CRM directly. They come in as CSV or the Gluely format.
- Apply a fix for you. That stays with a person.
- Sign in to your tools. You, or your agent's own connectors, bring the exports.

## Commands

```
gluely audit [paths] [--all] [--strict]    gluely map <paths>       gluely mcp
gluely show <id>                           gluely stack             gluely serve
gluely accept | dismiss | reopen <id>      gluely forget <key>
gluely fix <id>                            gluely formats
gluely rules [set <id> on|off|auto]
```

Add `--json` to any of them. `--dir` says where the memory lives (default `.gluely`). `audit --strict` exits 1 while a high finding is open, for CI.

MIT licensed. Rules for contributors are in [AGENTS.md](AGENTS.md).
