---
name: bet
description: Turn a GTM belief into a bet that can be won or lost. One segment, one channel, one number, the company's own baseline, a target, a minimum sample and a deadline. Use for /bet, "let's test", "I think X would work", a new campaign or channel idea, or when someone wants to know whether something is working.
---

# Place a bet

A bet is an experiment a person can lose. If no result could prove it wrong, it isn't a bet yet. You design it, `gluely` does the arithmetic, and the founder decides.

Read `../principle-your-own-baseline/SKILL.md` and `../principle-small-samples-lie/SKILL.md` first.

## 1. Look before you design

- `gluely search "<the idea in a few words>" --json`: has this been tried? A dead bet with its reason is the most useful thing you can find. Say so if it has.
- `gluely scoreboard --json`: what works, what died, and which channel and segment pairs are `untested`.
- `gluely segments --json` and `gluely channels --json`: the bet must sit on one of each. If the segment or channel is new, add it first with `gluely segments add` or `gluely channels add`.

## 2. Write the hypothesis

One sentence, in this shape: **We believe `<who>` will `<do what>` when we `<do what, where>`, because `<why>`.**

The "because" is the part that teaches something when the bet loses. If the founder can't give one, ask until they can.

## 3. Pick one number

| The bet is about | Metric type | A hit is | Measured per |
|---|---|---|---|
| Replies, demos, signups from an action | `rate` | a positive reply, a demo booked | message, visit, introduction |
| Traffic, inbound, signups over time | `count` | a visitor, a signup, a demo | week or day |
| Churn, cost, time to close | `rate` or `count` with `--direction down` | a churned account | account, month |

One bet moves one number. A second number is a second bet.

## 4. Get the baseline and the target

The baseline is the company's own number today. Look for it in `gluely scoreboard --json`, earlier bets and `gluely results`. If it was measured, pass `--baseline-hits` and `--baseline-n`. If nobody knows, use an honest guess and say so in `--baseline-source`. Never use an industry benchmark.

The target is the number that would make them double down. Ask: "what result would make you put real time into this?"

## 5. Check it can be answered

```bash
gluely bets plan --type rate --baseline 3% --target 8% --pace 40 --json
```

Read `needed`, `weeks` and `warnings` to the founder. If it takes more than a quarter, the bet is too small or the channel too quiet. Fix the design, don't hide the number: a bigger lever, a faster metric (replies before demos, demos before revenue), or more volume.

## 6. Place it, then let a person start it

```bash
gluely bets new <id> --segment <s> --channel <c> --stage <stage> \
  --hypothesis "We believe ..." --metric <name> --type rate --hit "<a hit>" --per "<a try>" \
  --baseline 3% --baseline-source "<where it came from>" --target 8% \
  --deadline <YYYY-MM-DD> --how "step one | step two | step three" --json
```

Fix every issue it returns with `gluely bets set <id> --<field> <value> --json` (run `gluely bets --help` for every flag). Show the founder the file. When they agree, run `gluely bets start <id> --json`. For a campaign that already ran, add `--started <YYYY-MM-DD>` and measure it with `--on` for each past day. Starting fixes the design: changing the baseline, target, sample or deadline afterwards is flagged on every verdict.

Do it by hand first (`--how`) unless a play or an automation already exists. Ten manual tries teach more than an automation built for a bet that dies.

## 7. While it runs

- Add what happened the day it happened: `gluely bets measure <id> --n <tries> --hits <n> --on <YYYY-MM-DD> --json`. One batch per day, and read `warnings`.
- If you can run the same audience without the change, measure it as `--arm control`. A measured control beats any guessed baseline.
- Log every conversation the bet causes with `gluely talk add --bet <id>`.
- If the bet uses a list, an enrichment tool or a sender, the rules in `/gtm-mode` still hold: guard the list, check the cost, and a person approves anything a prospect reads.

## 8. Judge and close

`gluely bets judge <id> --json` returns a verdict and a `recommend`: `wait`, `double_down`, `kill` or `decide`. Read the founder the rate, the range it could really be, the chance it beats the baseline, and every line in `warnings`. Never round "too early" up to a win.

Judge when the minimum sample is reached, and close then. Every later look raises the bar (`looks` and `win_at` say by how much), because checking daily until something wins is how teams fool themselves. `small_win` means it beats the baseline and misses the target: the founder decides whether that is worth the effort. A closed bet can come back with `gluely bets reopen <id> --why "<what changed>"`.

The founder closes it, in their words:

```bash
gluely bets close <id> --verdict <won|lost|inconclusive> --why "<what we learned>" \
  --surprise "<what nobody expected>" --next "<what we do now>" --json
```

If the founder wants to call it won while `gluely bets judge` does not say `winning` or `small_win`, the command exits 3. Don't work around it: give them the command to run in their own terminal, because overruling the numbers is theirs to do, and the playbook will say it was closed against the numbers.

Then run `gluely playbook build --json`. A won bet should become a play or an automation, and the claim it proved should be proposed as a context change. A lost bet stays in the playbook so nobody retries it blind.
