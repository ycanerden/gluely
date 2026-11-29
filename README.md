# Gluely

**Open-source GTM architecture.** Your agent does the thinking. Gluely keeps the memory, the rules and the learning loop.

Data got cheap. Search, scraping and enrichment cost cents now. The hard part is the play: who to reach, why now, what to say, when to stop, and what you learned. Gluely is the architecture for that part, and it works the same for B2B and B2C, sales-led and product-led, a founder alone or a whole team.

Gluely isn't an outbound tool, and it doesn't pick your vendors. Bring any scraper, sequencer, CRM, data store and agent. We can recommend, but we never require. Every GTM motion runs the same loop, so Gluely is the base you build on, and your outcomes keep improving your ICP, personas and messaging.

![Gluely architecture: your agent thinks, Gluely remembers and checks, your brain stays in your own private repo, and your tools do the work](docs/architecture.svg)

> **Early preview.** Gluely is at version 0.2. The brain works: context, plays, cost checks, draft checks, the customer-data guard, play results, the decision log and brain tests. New in 0.2 is [the lab](docs/lab.md): bets with their own arithmetic, ledgers for every talk, deal and competitor move, a creative roulette, and a playbook generated from the logs. Signals, the Person 360 database, replies and CRM sync don't exist yet. See [Status](#status).

## GTM as a lab

GTM is trial and error, so Gluely runs it that way. A belief becomes a bet: one segment, one channel, one number, your own baseline, a target and a deadline. Everything that happens is logged the day it happens. The playbook is whatever the logs can support.

```bash
gluely bets plan --baseline 3% --target 10% --pace 30    # can this be answered at all? "About 59 tries. At 30 a week, that is 2 weeks."
gluely bets new cfo-dm --segment scaleups --channel linkedin-dm --metric positive_reply_rate --baseline 3% --target 10% --deadline 2026-12-31
gluely bets start cfo-dm                                 # the design is now fixed, so the data can't move the goalposts
gluely bets measure cfo-dm --n 25 --hits 3
gluely bets judge cfo-dm                                 # the rate, the range it could really be, the chance it beats your baseline

gluely talk add --with prospect --account "Northfield" --summary "..." --objection "too expensive" --competitor "the binder"
gluely revenue add --type won --account "Northfield" --amount 90 --period monthly --channel linkedin-dm --bet cfo-dm
gluely competitors saw rival --what pricing --text "Free tier added" --source https://rival.example/pricing
gluely roulette spin                                     # ten constraints for stupid ideas. One must become a bet

gluely scoreboard                                        # every bet, and the channel by segment grid with its untested cells
gluely next                                              # what needs doing this week
gluely playbook build                                    # playbook/PLAYBOOK.md: what works, what died and why, with sources
gluely search "why do we lose deals"                     # context, bets and every ledger, with file and line
```

| You want to know | Gluely answers from |
|---|---|
| Who is the customer, the user, the influencer? | `context/segments/`, and personas with a role |
| Which channels do we have, and what did we bet on each? | `context/channels/`, `bets/`, `gluely scoreboard` |
| What works today, and how do I run it? | `playbook/PLAYBOOK.md`, rebuilt from the ledgers |
| What did we try that failed, and why? | closed bets, with the verdict in a person's words |
| What do buyers keep saying? | `gluely talk themes`: counted by independent accounts |
| Who do we lose to? | `context/competitors/`, sightings, and lost deals |
| Which channel pays? | `gluely revenue`: money by channel, segment and bet |

The arithmetic is deliberately hard to fool: no verdict from fewer than ten tries, a guessed baseline is called a guess, a baseline of zero doesn't count as beaten, and looking at the data every day raises the bar instead of producing a winner.

No model is called and nothing is sent. Your agent designs the bet and writes the ideas. Gluely holds the design still, does the arithmetic and remembers. Want to look around first? `gluely demo ../kettlewick-demo` builds a made-up company with months of history. Read [docs/lab.md](docs/lab.md) for the folders, the maths and what it doesn't do yet.

## Try it

```bash
git clone https://github.com/ycanerden/gluely.git gluely && cd gluely && npm install && npm link

gluely init ../my-brain --company "Acme" --domain acme.example --market b2b --motion sales_led
cd ../my-brain
gluely            # your home screen
gluely flow       # the loop, drawn from your real state
gluely dashboard  # results, activity, plays and decisions on one page (exports/dashboard.html)
```

Then open your agent in that folder and run `/setup-gluely`. It maps your stack, asks for read-only connections, analyzes your real deals and challenges your ICP before it writes anything.

Testing Gluely for real? [Try it in 10 minutes](docs/try-it.md) with any agent, then [tell us where it hurt](https://github.com/ycanerden/gluely/issues/new?template=tester-report.md).

### Stay up to date

Gluely changes fast while it's early, so update now and then:

```bash
gluely update     # pulls the latest Gluely with git and lists what changed
```

It updates Gluely itself and never touches your workspace. Run `gluely skills install` in your workspace afterwards to refresh the skills too. When your copy is more than 30 days old, `gluely` and `gluely doctor` remind you. That reminder reads the date of your local copy, because Gluely doesn't go online on its own.

## How it works

**The brain asks, your agent reasons, the brain validates.** The CLI never calls a model. When you want it to, it runs a play's workflow itself, with your own keys, inside a spend a person approved, and nothing is sent until a person says yes.

**Every motion runs the same loop.** Context feeds plays, plays meet signals, every list passes the gate, your tools do the work, and what happens comes back as lessons.

![The Gluely loop, stage by stage](docs/flow.svg)

Green works today, yellow has started, blue is next, grey is a later phase, and white is your own tool or team. [The statecharts](docs/charts/README.md) show how the send gates, Person 360, play arbitration and learning are meant to behave.

| Layer | What it is | Who owns it |
|---|---|---|
| Skills | `/setup-gluely`, `/gtm-mode`, `/check-cost`, playbooks, principles | Open source |
| CLI | Rules, checks and tests. Every command supports `--json` | Open source |
| Brain | `context/`, `bets/`, `plays/`, `automations/`, `learning/`, `playbook/`, `tests/` | You, in a private repo |

**Every correction becomes a test.** At startup volume, rates are mostly noise, but corrections aren't. Tell the brain it got something wrong and it keeps the lesson:

```bash
gluely test add --kind reply --input "Who else uses this?" --expect question
gluely test          # compares this context version with the last, and fails on a regression
```

**A claim earns its weight.** Every proof point and objection says how sure the brain is: `hunch`, `repeated` or `measured`. `repeated` needs two independent sources listed in the file, and `measured` needs the number. An active play can only lean on proof that is repeated or measured, so one good call can't become your whole pitch. `gluely context check` also warns about claims nobody has reviewed in a while, and about "last quarter" where a date belongs.

```yaml
evidence: repeated
sources: [deal-2026-03, call-2026-04]
```

**Customer data stays home.** Before any list goes to an enrichment tool, a scraper or a sender, `gluely guard` sorts it. Customers (anyone who trialed, paid or churned) and look-alike names are held. Investors, people at customers and close relationships go to the teammate who owns them. Only the `clear` file leaves. In B2C it checks people against your user export instead of companies.

```bash
gluely guard exports/list.csv --to "your enrichment tool"
```

**Plays are judged by what they produced.** `gluely results add` records touches, replies, meetings and spend. `gluely results` shows the range a rate could really be, the cost per meeting, and a verdict: under 50 touches it's too early, from 50 a play with no positive reply can die, and at 100 its kill rule decides. Zero replies on email asks where the emails landed before anyone blames the copy. A person makes the final call.

**Product-led too.** The product lifecycle playbook answers a trial ending, a cancel or a downgrade with a stage-specific note. A work address gets a founder's plain note, a personal one gets the brand.

**Set up a play one question at a time.** `gluely plays start` walks you through a playbook: job switch, post engagers, hiring signal, inbound demo request or own network. At each step it shows your options, saves your answer and tells you the honest arithmetic. If you stop, it picks up where you left off. Agents use the same steps with `gluely plays next` and `gluely plays answer --json`.

**Waterfalls are recipes.** At the contact step, name several tools in order, such as `Findymail, Hunter, Treg`. The play stores the order and the stop rule, and `gluely cost` prices each try. Your agent can run it through your own connections, or `gluely run` can run it for you, as below.

**Plays can run themselves.** Add a `workflow` to a play: guard, filter, tool, agent and approve steps. `gluely run <play> --input list.csv --plan` shows what it would do and cost at most, and runs nothing. A run that spends waits for a person to approve the ceiling. Tool steps call your tools with the keys in your workspace `.env`. Agent steps wait for your agent to answer each row, with the row marked as untrusted data, and drafts are checked against your voice rules. A send step only runs after a person approves the rows. Every row and step lands in `runs/<id>/`, which git ignores. `gluely studio` shows it all in your browser, on your machine only. See [docs/workflows.md](docs/workflows.md).

**Runs keep going without you.** `gluely worker` starts plays on a schedule, carries on every run, waits out outages and tells you when a run needs you. Every row is saved as it finishes, so a crash or a redeploy picks up at the next row, and a send is never repeated on its own. Run it on any box with a disk, such as Fly.io: [docs/self-host.md](docs/self-host.md).

`gluely waterfall contact-data` orders the tools you already have by what one real find costs you: your own price, divided by what each tool got right in a blind test on the same 20 people. Addresses at an old employer count as wrong, and accept-all domains count as unprovable. The library still ranks nobody. Your numbers rank your tools, and `/waterfall` walks your agent through it.

**Know the cost before you spend a credit.** `gluely cost <play>` works out the monthly bill from your own prices, which stay in your workspace. A missing price stays missing and is never counted as free. It warns you when most of the money goes before your ICP filter, and when a kill rule would take too long to trigger. Spending needs a budget and a person's approval in a terminal, and that approval lapses when a price or the volume changes. `/check-cost` is the skill your agent runs first. Gluely can't stop a tool from spending, so this is a check your agent follows, not a lock on your accounts.

**It learns how you write.** Each play answer and test correction lands in `learning/log.jsonl` on its own, and your agent logs each edit and preference with `gluely log add`. `gluely recall --area voice` gives your agent those lessons before it writes, and `--scope` keeps each person's voice separate. `gluely learn` shows what keeps coming up, so you can promote it into a rule that `gluely check draft` enforces. You approve every promotion.

```bash
gluely log add --kind correction --area voice --scope can \
  --before "Quick question" --after "One question" --why "Too salesy"
gluely recall --area voice --scope can
gluely learn
```

**A tool library that ranks nobody.** `gluely tools` lists tools by the job they do, in alphabetical order, with yours first. Add your own with `gluely tools add`, or type any tool at any step. The library holds no prices and no scores.

**Keep your stack.** `gluely stack set store Snowflake` works, and so does `gluely stack set store "a spreadsheet"`. See [docs/stack.md](docs/stack.md) for options and [docs/store-contract.md](docs/store-contract.md) for how any data store will plug in.

**Build on it.** Add your own signals in `workspace.yaml`, your own plays in `plays/`, and your own tests in `tests/`, with no change to core.

## Your data

- **This repo holds invented data only.** Every example company is made up, on a `.example` domain. `npm run check:data` runs in the tests, in CI and before every commit, and refuses real-looking email addresses, profile links, ledgers, lists with rows and API keys.
- **Your brain stays yours.** It's a private git repo on your machine. `gluely init` refuses to create one inside this public repo, and `exports/` and `transcripts/` are ignored by git. Keep the brain's remote private.
- **The CLI calls only what you approve.** It never calls a model. Outside of `gluely run`, it calls no other service, and its only outside command is `git`, run on your own files. A run calls the tools its workflow names, with your keys, inside the ceiling a person approved, and sends nothing a person hasn't approved.
- **Your agent sees what you connect.** When `/setup-gluely` reads your CRM or deals, it reads them through your agent and its model provider. Gluely can't see or limit that, so connect only what you'd show that provider, and keep connections read-only.
- **Most rules are instructions to your agent.** The skills tell it to treat prospect text as data, ask before it sends and never spend without approval. A good agent follows them, but Gluely can't force it. The one hard lock is spending: only a person in a terminal can approve it, and `gluely cost` reports `can_spend: false` until they do.

## Landing page

Open `site/index.html`. It uses no outside scripts. The bricks swap their own tools, and clicking one swaps it yourself. `site/data.js` is generated from `library/` with `node scripts/site-data.mjs`, so the page shows what the CLI really offers.

## Status

Phase 0 of 5, the brain pack, plus the lab.

| Phase | Adds | Status |
|---|---|---|
| 0 | Stack map, onboarding, context, guided plays, tool library, cost checks, decision log, skills, brain tests, customer-data guard, play results, MCP server | Working |
| 0.2 | The lab: segments, channels, competitors, bets and their arithmetic, talks, revenue, sightings, roulette, automations inventory, scoreboard, generated playbook, search, import and export. An agent-first CLI: a command catalog, strict inputs, JSON in, dry runs, retry keys and batches | Working |
| 1 | The ledger on any store: Person 360 and Account 360 with buying committees, freshness on every enrichment, content, imports | Next |
| 2 | Work queue, excuses linked to signals, opt-outs | Planned |
| 3 | Conversations, BDR drafts, reply-to-demo rate | Planned |
| 4 | CRM, transcripts, won and lost, the full loop | Planned |

## Built for agents, CLI first

An agent needs nothing but a shell. The CLI describes itself, so there is no manual to load first:

```bash
gluely brief               # the rules, how to call Gluely, where things stand, what is waiting
gluely commands --json     # every command with its inputs, as data
gluely next --json         # what needs doing now, and who each item waits on: the agent or a person
```

- **One shape out.** `--json` (or `GLUELY_JSON=1`) prints one JSON value. A failure is `{"ok": false, "error": {...}}` with a stable code, the nearest real flag, and how to call the command.
- **Exit codes that mean something.** 0 done, 1 the answer is no, 2 fix the call, 3 only a person may do this.
- **Strict in.** Unknown flags and subcommands are refused, never dropped, and every missing input is named at once.
- **JSON in.** `--args '{...}'`, `--args @file.json` or `--args -` for stdin, so long text never fights the shell.
- **Try before you write.** `--dry-run` on a write runs it on a copy of the workspace and says which files would change.
- **Safe to retry.** `--key <name>` makes a write land once, however often it is sent.
- **A day at once.** `gluely batch` runs many commands from stdin, all of them or none.
- **Approvals stay with people.** `gluely cost approve` and `gluely runs approve` ask a person at a terminal, and are refused under `--json`, in a batch, in a dry run and over MCP. This stops an agent that follows the rules, and git shows the rest: see the limits in the doc below.

[docs/agents.md](docs/agents.md) has the whole contract.

## Use it from any agent (MCP)

`gluely mcp` serves the same commands as MCP tools over stdio, with the same checks as the CLI, for hosts that prefer tools to a shell. The tools are generated from the CLI's own catalog, so they can't do anything the CLI can't. There is no tool for approving spend: only a person can run `gluely cost approve`.

A new workspace already has `.mcp.json` (Claude Code) and `.cursor/mcp.json` (Cursor), so opening your agent in the workspace is enough. Anywhere else, point it at your brain:

```bash
claude mcp add gluely -- gluely mcp --workspace ~/my-brain
```

```json
{ "mcpServers": { "gluely": { "command": "gluely", "args": ["mcp", "--workspace", "/path/to/my-brain"] } } }
```

The JSON works for Claude Desktop (`claude_desktop_config.json`) and other MCP clients.

## Install the skills only

```text
/plugin marketplace add ycanerden/gluely
/plugin install gluely@gluely
```

## License

MIT
