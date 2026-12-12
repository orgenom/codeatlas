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

## What was measured (2026-12-12)

Linux at 368c8aa, the `fs` subsystem: 97 folders, 1,717,285 lines. Eleven folders were answered by Claude Haiku 5.5 and three of the same folders by Claude Sonnet 5.5. Token counts are the provider's own, read from the call records (input is the packet alone, with the calling harness's own overhead subtracted; output includes the model's thinking).

| Folder | Lines | Packet | Haiku 5.5 in | Haiku 5.5 out | Sonnet 5.5 in | Sonnet 5.5 out |
|---|---|---|---|---|---|---|
| fs (VFS core) | 89,495 | full | 9,956 | 4,866 | | |
| fs/btrfs | 162,287 | full | 11,617 | 5,266 | | |
| fs/ext4 | 111,443 | full | 10,633 | 5,675 | 10,550 | 1,474 |
| fs/proc | 18,053 | full | 9,967 | 8,112 | 9,916 | 1,746 |
| fs/squashfs | 6,691 | full | 10,899 | 4,157 | | |
| fs/quota | 5,991 | full | 6,989 | 5,723 | 6,945 | 1,327 |
| fs/notify/inotify | 1,130 | full | 2,149 | 3,219 | | |
| fs/jffs2 | | look-alike of squashfs | 5,925 | 3,871 | | |
| fs/fat | | look-alike of squashfs | 5,019 | 4,929 | | |
| fs/ext2 | | look-alike of squashfs | 5,090 | 3,937 | | |
| fs/notify/fanotify | 3,890 | look-alike of inotify | 3,276 | 2,400 | | |

What the numbers say:

- **A folder costs about 10,000 input tokens at most**, whatever its size: btrfs (162,287 lines) and squashfs (6,691 lines) cost the same, because the packet is capped. A look-alike costs about half.
- **Output is where the money goes on Haiku.** The answer itself is about 1,400 tokens. Haiku 5.5 thinks for another 2,500 to 6,500 before writing it. Sonnet 5.5 wrote the answer without that: 1,300 to 1,750 output tokens. The `anthropic` runner asks for low effort, which should cut Haiku's thinking; that is not measured yet.
- **Packets are 2.1 characters per token** (1.9 to 2.3), not the 3 to 4 of prose. `CHARS_PER_TOKEN` in `packet.py` is set from this.
- **Quality**: all eleven answers passed the check with nothing dropped (171 entity additions, 43 links). Haiku's answers are correct on what the packet shows and say "medium" confidence. Sonnet's are tighter and named parts Haiku left out. Neither has been reviewed by someone who knows the kernel.

### Prices from the measurements

Prices as of 2026-11-03 (`lazy/prices.toml`): Haiku 5.5 $0.10 in, $0.50 out per million tokens; Sonnet 5.5 $2 and $10; batch is half.

| Scope | Folders | Input tokens | Haiku 5.5 | Haiku batched | Sonnet 5.5 | Sonnet batched |
|---|---|---|---|---|---|---|
| Kernel `fs` | 97 | 0.6M | $0.29 | $0.15 | $2.68 | $1.34 |
| Whole kernel, every folder | 4,400 | 21M | about $12 | about $6 | about $110 | about $55 |
| Chromium, every folder (own code and Blink) | 16,605 | about 38M | about $30 | about $15 | about $300 | about $150 |

The kernel rows scale the measured ratios over the plan (`codeatlas lazy report`). The Chromium row is an estimate from a sample: 60 folders drawn at random from Chromium at 0dfaeb4a, their files fetched, and the same code building the same packets. The mean packet is 2,290 tokens (median 1,250, largest 11,223): Chromium has many more folders than the kernel and they are much smaller. Output is taken as 3,200 tokens a folder on Haiku and 1,400 on Sonnet, from the small kernel folders above. With 60 folders and a long tail, read the Chromium figures as right to within about a third. No Chromium packet has been answered by a model yet.

For comparison, reading every file of those Chromium folders once is about 870 million tokens (1.84 GB of source at 2.1 characters per token): about $1,700 of input on Sonnet 5.5 before an agent re-reads anything.

A budget lowers all of this in proportion: the top fifth of folders by rank is a fifth of the price, and the rest are asked when opened.

## What is not done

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
