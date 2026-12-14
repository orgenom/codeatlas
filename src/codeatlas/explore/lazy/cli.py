"""``codeatlas lazy``: plan, hand out packets, record answers, apply them, report the cost."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .apply import apply_answers
from .cost import PriceTable, measure, plan_cost, spent
from .packet import Packet, build_packet
from .plan import FOLDER_CAP, Plan, Stop, make_plan
from .rank import git_churn
from .runners import runners
from .skeleton import Skeleton
from .store import Store, Usage, parse_answer

if TYPE_CHECKING:
    from ...commands import CliContext

CONFIG = "config.json"


def _open(work: Path) -> tuple[Skeleton, Store, Plan]:
    store = Store(work)
    file = store.dir / CONFIG
    if not file.is_file():
        raise SystemExit(f"No lazy plan in {work}. Run `codeatlas lazy plan` first.")
    config = json.loads(file.read_text(encoding="utf-8"))
    atlas = json.loads(Path(config["atlas"]).read_text(encoding="utf-8"))
    sk = Skeleton.from_atlas(atlas, config["source"], Path(config["root"]))
    plan = store.load_plan()
    assert plan is not None
    return sk, store, plan


def _packet(sk: Skeleton, store: Store, stop: Stop) -> Packet:
    """A stop's packet. A look-alike waits for its exemplar's answer and carries it."""
    alike = None
    if stop.exemplar and (saved := store.answer(stop.exemplar)):
        alike = (stop.exemplar, saved["answer"])
    return build_packet(sk, stop.folder, stop.allowance or FOLDER_CAP, alike=alike)


def _pending(sk: Skeleton, store: Store, plan: Plan, limit: int) -> list[tuple[Stop, Packet, str]]:
    """Stops that still need an answer, in plan order. Look-alikes whose exemplar has no
    answer yet are held back: they would cost the full price."""
    out = []
    for stop in plan.stops:
        if stop.mode == "skeleton":
            continue
        if stop.exemplar and store.answer(stop.exemplar) is None:
            continue
        packet = _packet(sk, store, stop)
        status = store.status(packet)
        if status != "fresh":
            out.append((stop, packet, status))
            if len(out) >= limit:
                break
    return out


def cmd_plan(args: argparse.Namespace) -> int:
    source, _, root = args.root.partition("=")
    if not root:
        raise SystemExit("--root takes ID=PATH, the source id in the atlas and its folder.")
    atlas = json.loads(args.atlas.read_text(encoding="utf-8"))
    sk = Skeleton.from_atlas(atlas, source, Path(root))
    if not sk.ids:
        raise SystemExit(f"The atlas has no entity with a path in source '{source}'.")
    churn = git_churn(sk, args.since) if args.churn else {}
    plan, _ = make_plan(sk, args.under, args.budget, args.folder_cap, churn=churn,
                        patterns=not args.no_patterns)  # fmt: skip
    store = Store(args.work)
    store.save_plan(plan)
    config = {"atlas": str(args.atlas.resolve()), "source": source, "root": str(Path(root))}
    (store.dir / CONFIG).write_text(json.dumps(config, indent=1), encoding="utf-8")
    full, alike, rest = plan.by_mode("full"), plan.by_mode("alike"), plan.by_mode("skeleton")
    print(f"{len(plan.stops)} folders under '{plan.under or '.'}', "
          f"{sum(s.loc for s in plan.stops):,} lines.")  # fmt: skip
    print(f"  full packets   {len(full):>5}  {sum(s.tokens for s in full):>10,} tokens")
    print(f"  look-alikes    {len(alike):>5}  {sum(s.tokens for s in alike):>10,} tokens")
    print(f"  script only    {len(rest):>5}  (over budget or nothing to read; asked when opened)")
    print(f"  budget {plan.budget:,}, planned {plan.spent:,} input tokens (estimate).")
    for stop in plan.stops[: args.show]:
        why = ", ".join(f"{k} {v:g}" for k, v in stop.why.items() if v)
        like = f" like {stop.exemplar}" if stop.exemplar else ""
        print(f"  {stop.score:.2f} {stop.mode:<8} {stop.tokens:>6}  {stop.folder}{like}  ({why})")
    return 0


def cmd_next(args: argparse.Namespace) -> int:
    sk, store, plan = _open(args.work)
    for stop, packet, status in _pending(sk, store, plan, args.count):
        file = store.save_packet(packet)
        print(f"{stop.folder}\t{status}\t{packet.tokens}\t{file}")
    return 0


def cmd_packet(args: argparse.Namespace) -> int:
    sk, store, plan = _open(args.work)
    folder = args.folder.strip("/")
    stop = next((s for s in plan.stops if s.folder == folder), None)
    if stop is None or stop.mode == "skeleton":
        # Not in the plan, or over budget: someone opened it, so it gets a full packet now.
        stop = Stop(folder, 0.0, {}, "full", allowance=args.allowance)
    packet = _packet(sk, store, stop)
    store.save_packet(packet)
    sys.stdout.write(packet.text)
    return 0


def cmd_record(args: argparse.Namespace) -> int:
    sk, store, plan = _open(args.work)
    folder = args.folder.strip("/")
    stop = next((s for s in plan.stops if s.folder == folder), None)
    stop = stop if stop and stop.mode != "skeleton" else Stop(folder, 0.0, {}, "full",
                                                              allowance=args.allowance)  # fmt: skip
    packet = _packet(sk, store, stop)
    try:
        answer = parse_answer(args.answer.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise SystemExit(f"{args.answer}: {exc}") from exc
    usage = Usage(folder, args.model, args.tokens_in, args.tokens_out, mode=stop.mode)
    if args.measure_only:
        store.log(packet, usage)
    else:
        store.save_answer(packet, answer, usage)
    print(f"recorded {folder} ({args.model}, {args.tokens_in} in, {args.tokens_out} out)")
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    sk, store, plan = _open(args.work)
    run = runners().get(args.runner)
    if run is None:
        raise SystemExit(f"No runner '{args.runner}'. There are: {', '.join(runners())}.")
    pending = _pending(sk, store, plan, args.count)
    for _, packet, _ in pending:
        store.save_packet(packet)
    modes = {stop.folder: stop.mode for stop, _, _ in pending}
    options: dict[str, Any] = {"batch": args.batch, "effort": args.effort}
    failed = 0
    for result in run([p for _, p, _ in pending], args.model, options):
        if result.answer is not None and result.usage is not None:
            result.usage.mode = modes.get(result.packet.folder, "full")
            store.save_answer(result.packet, result.answer, result.usage)
            print(f"ok    {result.packet.folder}  {result.usage.input_tokens} in, "
                  f"{result.usage.output_tokens} out")  # fmt: skip
        else:
            failed += 1
            print(f"open  {result.packet.folder}  {result.error}")
    return 1 if failed and args.runner != "handoff" else 0


def cmd_apply(args: argparse.Namespace) -> int:
    sk, store, _ = _open(args.work)
    applied = apply_answers(sk, store.answers())
    out = args.output or Path(args.work) / "fragments" / f"45-{sk.source}.lazy.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(applied.fragment, indent=1), encoding="utf-8")
    print(f"{len(applied.fragment['entities'])} entity additions, "
          f"{len(applied.fragment['relationships'])} links -> {out}")  # fmt: skip
    for line in applied.dropped:
        print(f"  dropped: {line}")
    return 0


def cmd_report(args: argparse.Namespace) -> int:
    _, store, plan = _open(args.work)
    prices = PriceTable.load(args.prices)
    ledger = store.ledger()
    m = measure(ledger)
    packets = [s for s in plan.stops if s.mode != "skeleton"]
    loc = sum(s.loc for s in packets)
    print(f"Plan: {len(packets)} packets for {loc:,} lines, {plan.spent:,} estimated input tokens.")
    if m.calls:
        print(f"Measured: {m.calls} calls, {m.input_tokens:,} in, {m.output_tokens:,} out. "
              f"Real input is {m.calibration:.2f}x the estimate; an answer is "
              f"{m.answer_tokens:.0f} tokens. Spent ${spent(ledger, prices):.4f}.")  # fmt: skip
        for use in ledger[-args.show :]:
            tokens = f"{use.input_tokens:>7} in {use.output_tokens:>6} out"
            print(f"  {use.folder:<40} {use.mode:<6} {tokens}  "
                  f"est {use.estimated_tokens}  {use.model}")  # fmt: skip
    else:
        print("Measured: nothing yet. Costs below use the estimate as it stands.")
    print(f"Whole plan (prices as of {prices.as_of}, batch = {prices.batch:g}x):")
    scale = args.scale_lines / loc if args.scale_lines and loc else 0.0
    for model in prices.models:
        # A model's own calls say how long its answers run; others borrow the overall figure.
        own = measure([u for u in ledger if u.model == model])
        own.input_tokens, own.estimated_tokens = m.input_tokens, m.estimated_tokens
        row = plan_cost(plan, prices, own if own.calls else m, batch=True)[model]
        mark = f"measured on {own.calls}" if own.calls else "answer size borrowed"
        full = row["dollars"] / prices.batch
        line = (f"  {model:<20} {row['input_tokens']:>12,} in {row['output_tokens']:>10,} out  "
                f"${row['dollars']:>9.2f} batched, ${full:>9.2f} not")  # fmt: skip
        if scale:
            line += f"   at {args.scale_lines:,} lines: ${row['dollars'] * scale:,.0f} batched"
        print(f"{line}   ({mark})")
    return 0


def register(sub: Any, ctx: CliContext) -> None:
    """Add ``lazy`` and its sub-commands to the ``codeatlas`` parser."""
    lazy = sub.add_parser(
        "lazy", help="Explore a huge codebase on a token budget, one folder at a time."
    )
    cmds = lazy.add_subparsers(dest="lazy_command", required=True)

    p = cmds.add_parser("plan", help="Rank folders and spend a token budget on them.")
    p.add_argument("atlas", type=Path, help="A script-built atlas: folders, files, links.")
    p.add_argument("--root", required=True, metavar="ID=PATH")
    p.add_argument("--work", type=Path, required=True)
    p.add_argument("--under", default="", help="Only this folder and below.")
    p.add_argument("--budget", type=int, default=500_000, help="Input tokens to spend.")
    p.add_argument("--folder-cap", type=int, default=FOLDER_CAP)
    p.add_argument("--churn", action="store_true", help="Rank by git history too.")
    p.add_argument("--since", default="1 year ago")
    p.add_argument("--no-patterns", action="store_true", help="Treat every folder as unique.")
    p.add_argument("--show", type=int, default=15)
    p.set_defaults(func=cmd_plan)

    n = cmds.add_parser("next", help="Write the next unanswered packets and print their paths.")
    n.add_argument("work", type=Path)
    n.add_argument("-n", "--count", type=int, default=10)
    n.set_defaults(func=cmd_next)

    k = cmds.add_parser("packet", help="Print one folder's packet. Works for any folder.")
    k.add_argument("work", type=Path)
    k.add_argument("folder")
    k.add_argument("--allowance", type=int, default=FOLDER_CAP)
    k.set_defaults(func=cmd_packet)

    r = cmds.add_parser("record", help="Store an answer and the tokens it cost.")
    r.add_argument("work", type=Path)
    r.add_argument("folder")
    r.add_argument("answer", type=Path)
    r.add_argument("--model", required=True)
    r.add_argument("--tokens-in", type=int, required=True)
    r.add_argument("--tokens-out", type=int, required=True)
    r.add_argument("--allowance", type=int, default=FOLDER_CAP)
    r.add_argument(
        "--measure-only",
        action="store_true",
        help="Log the tokens but keep the answer already stored (a second model).",
    )
    r.set_defaults(func=cmd_record)

    u = cmds.add_parser("run", help="Send pending packets to a model and store the answers.")
    u.add_argument("work", type=Path)
    u.add_argument("--runner", default="handoff")
    u.add_argument("--model", default="claude-haiku-5-5")
    u.add_argument("--effort", default="low")
    u.add_argument("--batch", action="store_true", help="Half price, answers within a day.")
    u.add_argument("-n", "--count", type=int, default=10)
    u.set_defaults(func=cmd_run)

    a = cmds.add_parser("apply", help="Turn stored answers into a fragment.")
    a.add_argument("work", type=Path)
    a.add_argument("-o", "--output", type=Path)
    a.set_defaults(func=cmd_apply)

    c = cmds.add_parser("report", help="Tokens measured so far and what the plan costs.")
    c.add_argument("work", type=Path)
    c.add_argument("--prices", type=Path)
    c.add_argument("--scale-lines", type=int, help="Also price a codebase of this many lines.")
    c.add_argument("--show", type=int, default=20)
    c.set_defaults(func=cmd_report)
