# Lazy, budgeted exploration

The exploration skill reads a codebase end to end. That works for a few repositories and stops being affordable somewhere past a few hundred thousand lines. `codeatlas lazy` is the path for codebases beyond that: the Linux kernel today, Chromium as the target.

The rule is the same as everywhere else in the tool, pushed further: scripts hold the evidence, the model holds the meaning. Here the model is asked one small closed question per folder, and only for the folders that are worth it.

## How it works

| Step | Who | What |
|---|---|---|
| Skeleton | script | Folders, files and the links between them, as an atlas. No model. For the kernel, a skeleton script outside this repository took 11 seconds. |
| Interface | script | Each file is cut down to what other code can see of it: signatures, tables of operations, exports, the leading comment. Bodies are dropped. `fs/ext4/file.c` goes from 30,312 characters to 2,211. |
| Facts | script | What build and ownership files say about the folder: Kbuild objects and switches, Kconfig prompts, MAINTAINERS sections. For Chromium-style trees: GN targets, `DEPS` rules, `OWNERS`, Mojo interfaces. |
| Rank | script | Folders ordered by who leans on them (fan-in), where work enters (system calls, init calls), churn when history is known, and size. |
| Plan | script | A fixed token budget spent in rank order. What does not fit stays as the script left it and is asked when somebody opens it. |
| Look-alikes | script | Sibling folders that fill the same tables and make the same registration calls are one pattern. The most important one is read in full; the others get a short packet carrying its answer and say only what differs. |
| Packet | model | One prompt per folder, self-contained, no tools, one turn. The answer is a small JSON object: summary, role, parts, links, entries, notes, files worth opening. |
| Check | script | A role outside the list, a link to a folder that is not a neighbour, a part naming a file that is not there: dropped and reported. |
| Cache | script | Each answer is stored with the fingerprint of its packet. A change inside a function body changes nothing and costs nothing. A changed signature makes that one folder stale. |

## Commands

```
codeatlas lazy plan kernel.atlas.json --root linux=/src/linux --work work --under fs --budget 500000
codeatlas lazy next work -n 10          # write the next unanswered packets, print their paths
codeatlas lazy packet work fs/ext4      # one folder's packet, in or out of the plan (somebody opened it)
codeatlas lazy record work fs/ext4 answer.json --model claude-haiku-5-5 --tokens-in 10633 --tokens-out 5675
codeatlas lazy run work --runner anthropic --model claude-haiku-5-5 --batch -n 500
codeatlas lazy apply work               # answers -> work/fragments/45-<source>.lazy.json
codeatlas lazy report work --scale-lines 40000000
```

`next` plus `record` is the path for an agent that answers packets itself (any model, no key). `run --runner anthropic` sends them through the Anthropic SDK (`pip install anthropic`) and reads the token counts off each response; `--batch` uses the batch interface at half price. The fragment merges with `codeatlas assemble` like any other.

Everything is under `<work>/lazy/`: `plan.json`, `packets/`, `answers/`, and `ledger.jsonl` with one line per model call.

## What it costs

A folder costs about 10,000 input tokens at most, whatever its size, and a look-alike about half. At prices of 2026-11-03:

| Scope | Folders | Haiku 5.5 | Haiku batched | Sonnet 5.5 | Sonnet batched |
|---|---|---|---|---|---|
| The kernel's `fs` | 97 | $0.29 | $0.15 | $2.68 | $1.34 |
| The whole kernel | 4,400 | about $12 | about $6 | about $110 | about $55 |
| Chromium (an estimate) | 16,605 | about $30 | about $15 | about $300 | about $150 |

A smaller budget costs less in proportion: the top fifth of folders is a fifth of the price, and the rest are asked when somebody opens them. `codeatlas lazy report` prices your own plan. How these were measured is in [the measurements](notes/lazy-measurements.md).

## Limits

- **Joins.** Folder answers are not yet joined into subsystem summaries and flows by a stronger model. That is the step where Opus or Fable would be used, on a few hundred packets made of answers, not of code.
- **Opening a body.** Each answer lists files whose bodies it would need (`open`). Nothing acts on that list yet.
- **The viewer.** Nothing calls `lazy packet` when a folder is opened on the map.
- **Fan-in in the kernel** lands on `include/linux`, not on the folder that implements a header, so `fs/ext4` ranks lower than it should. Ranking needs to credit a header's implementers.
- **Churn** needs history, and the kernel clone used here is shallow.
- **C++** uses the C reader with small allowances for classes. It reads Chromium headers passably; it has not been tuned.
- **The `anthropic` runner and batch mode** are written against the SDK's documented interface and have not been run: the measurements here came through sub-agents.
- **Prompt caching** does not apply: the fixed instructions are about 450 tokens, under the smallest cacheable prefix.

## Extending

Each part is a registry, so a codebase that knows more can add to it without touching the rest:

| To add | Register with | In |
|---|---|---|
| A language's interface reader | `@digester(".ext")` | `lazy/interface.py` |
| Facts from another build or ownership file | `@facts("name")` | `lazy/facts.py` |
| A ranking signal (crash counts, traffic) | `@signal("name", weight)` | `lazy/rank.py` |
| A model provider | `@runner("name")` | `lazy/runners.py` |
| Prices | edit `lazy/prices.toml`, or `report --prices FILE` | |

The survey also learned the kernel: the `kbuild` ecosystem pack reports one unit per folder whose Makefile builds objects (with its Kconfig switches) and three kinds of entry point (system calls, init calls, driver registrations).
