---
name: roulette
description: Run the creative roulette. Ten constraints dealt from the company's own segments and channels, ten ideas however stupid, and at least one tried as a small bet. Use for /roulette, "we're out of ideas", "what else could we try", a brainstorm, or when every running bet looks like the last one.
---

# The creative roulette

Execution is cheap now, so the scarce thing is a bet nobody else would place. The wheel deals constraints. You write the ideas. The founder picks one to try this week.

## 1. Spin

```bash
gluely roulette spin --json
```

It returns ten slots. Each has a segment, a channel (every third slot leaves the known channels on purpose), a twist and a format.

## 2. Answer every slot

Write one idea per slot, and take the twist literally. Aim for ideas that are cheap, fast and a little embarrassing. Don't filter: a boring idea that fits the slot is worse than a stupid one.

Before you write, run `gluely search "<segment> <channel>" --json` and `gluely talk themes --json`, so the ideas use real pains and don't repeat a dead bet.

```bash
gluely ideas add --spin <spin> --slot <n> --text "<the idea, one sentence>" \
  --impact <1-10> --confidence <1-10> --effort <1-10> --by <agent/model> --json
```

Score honestly. Confidence is low for most of these, and that is the point. A founder's own idea goes in the same way, without `--spin`.

## 3. Pick one, and make it a bet

Show the founder `gluely ideas --json`, best ICE first, and ask which one they would be slightly nervous to try. A spin is finished only when at least one idea is a bet.

```bash
gluely ideas promote <idea> --as <bet-id> --metric <name> --baseline 10% --target 40% --deadline <YYYY-MM-DD> --json
```

A wild bet stays small: a week or two, almost no budget, ten or twenty tries done by hand. Then follow `/bet` from step 6: fill the gaps, a person starts it, measure it, judge it, close it.

## 4. Clear the rest

Drop the ideas nobody will try, with a reason: `gluely ideas drop <idea> --why "<reason>" --json`. Leave the good ones open in the backlog.

`gluely roulette --json` shows which spins are unfinished. `gluely scoreboard --json` shows `wild_share`: the part of running bets that are wild. If it is zero, every bet is a safe one.
