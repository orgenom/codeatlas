"""``codeatlas live``: the commands around live data.

live demo       send made-up OTLP traffic along an atlas's flows to a receiver
live check      start the live file's sources for a while and report what was placed
live unplaced   the same, printing what could not be placed as starter rules
live snapshot   freeze a window into <name>.runtime.json for the viewer
live hints      read the code for logger, route and span names; write runtime hints
live adapters   list the adapters that can be named in a live file
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .config import ConfigError

if TYPE_CHECKING:
    from ..commands import CliContext


def _hub(args: argparse.Namespace) -> Any:
    from .serve import make_hub

    try:
        return make_hub(
            Path(args.file),
            config=Path(args.live_config) if args.live_config else None,
            otlp_port=getattr(args, "otlp_port", None),
        )
    except ConfigError as exc:
        raise SystemExit(str(exc)) from exc


def _since(text: str) -> float:
    units = {"s": 1, "m": 60, "h": 3600, "d": 86400}
    text = text.strip()
    if text[-1:] in units:
        return float(text[:-1]) * units[text[-1]]
    return float(text)


def cmd_sim(args: argparse.Namespace) -> int:
    from .sim import profile_from_atlas, save_profile, sim_path

    path = Path(args.file)
    atlas = json.loads(path.read_text(encoding="utf-8"))
    profile = profile_from_atlas(atlas, load=args.load, hot_spots=not args.no_hot_spots)
    out = Path(args.out) if args.out else sim_path(path)
    if not args.write and not args.out:
        print(json.dumps(profile.to_dict(), indent=2))
        return 0
    if out.exists() and not args.force:
        print(f"{out} is already there (it may hold tuning). --force replaces it.")
        return 0
    save_profile(profile, out)
    running = sum(1 for f in profile.flows.values() if f.get("share", 0) > 0)
    print(
        f"wrote {out}: {running} of {len(profile.flows)} flows run, "
        f"{len(profile.stations)} stations, {len(profile.stores)} stores, "
        f"{profile.load:g} requests a second. `codeatlas view {path}` now offers simulated traffic."
    )
    return 0


def cmd_demo(args: argparse.Namespace) -> int:
    from .otlp import encode
    from .sim import Simulator, load_profile, sim_path

    atlas = json.loads(Path(args.file).read_text(encoding="utf-8"))
    profile_file = sim_path(Path(args.file))
    profile = load_profile(profile_file) if profile_file.is_file() else None
    traffic = Simulator(atlas, profile, rate=args.rate, seed=args.seed)
    base = args.send.rstrip("/")
    headers = {"Content-Type": "application/json"}
    if args.token_env:
        import os

        headers["Authorization"] = f"Bearer {os.environ[args.token_env]}"
    print(f"Sending made-up traffic for {len(traffic.flows)} flows to {base}/v1/... Ctrl+C stops.")
    last = time.time()
    end = last + args.seconds if args.seconds else None
    sent = 0
    try:
        while end is None or time.time() < end:
            time.sleep(1.0)
            now = time.time()
            events = traffic.tick(last, now)
            last = now
            for signal, body in encode(events).items():
                key = {
                    "traces": "resourceSpans",
                    "logs": "resourceLogs",
                    "metrics": "resourceMetrics",
                }[signal]
                if not body[key]:
                    continue
                request = urllib.request.Request(
                    f"{base}/v1/{signal}", json.dumps(body).encode(), headers, method="POST"
                )
                try:
                    with urllib.request.urlopen(request, timeout=5) as response:  # noqa: S310 - the user's own URL
                        response.read()
                except OSError as exc:
                    print(f"  {signal}: {exc}", file=sys.stderr)
            sent += len(events)
            print(f"\r  {sent} events sent", end="", flush=True)
    except KeyboardInterrupt:
        pass
    print()
    return 0


def _report(hub: Any, args: argparse.Namespace) -> dict[str, Any]:
    from .snapshot import take

    end = time.time()
    start = end - _since(args.since)
    snap = take(hub, start, end, listen=args.listen)
    return snap


def cmd_check(args: argparse.Namespace) -> int:
    hub = _hub(args)
    snap = _report(hub, args)
    live = snap["live"]
    if args.format == "json":
        print(
            json.dumps(
                {k: live[k] for k in ("unplaced", "revisions")}
                | {
                    "sources": snap["sources"],
                    "placed": dict(hub.resolver.placed),
                    "entities": len(live["entities"]),
                    "errors": snap["errors"],
                },
                indent=2,
            )
        )
        return 0
    print("Sources")
    for s in snap["sources"]:
        print(
            f"  {s['id']:<14} {s['adapter']:<11} {s['status']:<8} {s['events']:>7} events  "
            f"{s['message']}"
        )
    for e in snap["errors"]:
        print(f"  ! {e}")
    placed = dict(hub.resolver.placed)
    total = sum(placed.values())
    missing = sum(hub.resolver.unplaced.values())
    print(f"\nPlaced {total} of {total + missing} events on {len(live['entities'])} things")
    for method, n in sorted(placed.items(), key=lambda kv: -kv[1]):
        print(f"  {method:<10} {n}")
    if live["unplaced"]:
        print(
            "\nNot placed (most first). `codeatlas live unplaced` prints these as rules to fill in."
        )
        for row in live["unplaced"][:15]:
            print(f"  {row['count']:>6}  {row['kind']:<6} {row['name']}")
    for rev in live["revisions"]:
        if rev["match"] is False:
            print(
                f"\n! {rev['service']} runs {rev['running']} but the atlas was drawn from "
                f"{rev['atlas']}"
            )
    return 0


def cmd_unplaced(args: argparse.Namespace) -> int:
    hub = _hub(args)
    snap = _report(hub, args)
    rules = []
    for row in snap["live"]["unplaced"]:
        service, _, rest = row["name"].partition(" · ")
        match: dict[str, str] = {}
        if service and service != "?":
            match["service.name"] = service
        if rest.startswith("route "):
            match["http.route"] = rest[6:]
        elif rest.startswith("logger "):
            match["logger.name"] = rest[7:]
        elif rest:
            match["name"] = rest
        rules.append({"match": match, "entity": "", "kinds": [row["kind"]], "_count": row["count"]})
    print(json.dumps({"rules": rules}, indent=2))
    if rules:
        print(
            f"\n{len(rules)} kinds of event were not placed. Fill in 'entity' (or set \"ignore\": "
            f"true),"
            " drop '_count', and add the rules to the live file.",
            file=sys.stderr,
        )
    return 0


def cmd_snapshot(args: argparse.Namespace) -> int:
    from .snapshot import snapshot_path, take

    hub = _hub(args)
    end = time.time()
    snap = take(hub, end - _since(args.since), end, listen=args.listen)
    out = Path(args.out) if args.out else snapshot_path(Path(args.file))
    out.write_text(json.dumps(snap, indent=1) + "\n", encoding="utf-8")
    print(
        f"wrote {out}: {len(snap['entities'])} things, {len(snap['live']['edges'])} links, "
        f"{len(snap['live']['issues'])} issues"
    )
    return 0


def cmd_hints(args: argparse.Namespace) -> int:
    from ..cli import _work_roots
    from .hints import collect, merge_into

    path = Path(args.file)
    atlas = json.loads(path.read_text(encoding="utf-8"))
    roots = _work_roots(args)
    if not roots:
        raise SystemExit("Give the code: --root <source-id>=<folder> (or --work).")
    found = collect(atlas, roots)
    if args.write:
        changed = merge_into(atlas, found)
        path.write_text(json.dumps(atlas, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"added runtime hints to {changed} entities in {path}")
    elif args.out:
        Path(args.out).write_text(
            json.dumps(
                {
                    "entities": [
                        {"id": k, "runtime": v["runtime"]} for k, v in sorted(found.items())
                    ]
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        print(f"wrote hints for {len(found)} entities to {args.out}")
    else:
        print(json.dumps(found, indent=2))
    return 0


def cmd_adapters(args: argparse.Namespace) -> int:
    from .adapters import adapter_class, names

    for name in names():
        try:
            cls = adapter_class(name)
            doc = (
                (cls.__module__ and sys.modules[cls.__module__].__doc__ or "")
                .strip()
                .splitlines()[0]
            )
            print(f"  {name:<11} {cls.mode:<5} {','.join(sorted(cls.signals)):<24} {doc}")
        except Exception as exc:  # noqa: BLE001
            print(f"  {name:<11} (cannot load: {exc})")
    return 0


def register(sub: Any, ctx: CliContext) -> None:
    live = sub.add_parser(
        "live", help="Live data on the map: demo traffic, checks, snapshots, runtime hints."
    )
    commands = live.add_subparsers(dest="live_command", required=True)

    d = commands.add_parser("demo", help="Send made-up OTLP traffic along the atlas's flows.")
    d.add_argument("file", type=Path)
    d.add_argument(
        "--send", default="http://127.0.0.1:4318", metavar="URL", help="Receiver base URL."
    )
    d.add_argument(
        "--rate", type=float, help="Requests a second (default: the sim profile's, or 4)."
    )
    d.add_argument(
        "--seconds", type=float, default=0, help="Stop after this long (default: run until Ctrl+C)."
    )
    d.add_argument("--seed", type=int)
    d.add_argument("--token-env", metavar="NAME", help="Send Authorization: Bearer $NAME.")
    d.set_defaults(func=cmd_demo)

    for name, func, text in (
        ("check", cmd_check, "Run the live file's sources for a while and report what was placed."),
        ("unplaced", cmd_unplaced, "Print what could not be placed, as rules to fill in."),
        ("snapshot", cmd_snapshot, "Freeze a window of live data into <name>.runtime.json."),
    ):
        p = commands.add_parser(name, help=text)
        p.add_argument("file", type=Path)
        p.add_argument("--live-config", metavar="FILE")
        p.add_argument(
            "--since",
            default="15m",
            help="How far back to read from sources that can (e.g. 90s, 15m, 2h).",
        )
        p.add_argument(
            "--listen",
            type=float,
            default=0 if name == "snapshot" else 10,
            help="Seconds to also listen for pushed data.",
        )
        p.add_argument("--otlp-port", type=int)
        if name == "check":
            p.add_argument("--format", choices=("text", "json"), default="text")
        if name == "snapshot":
            p.add_argument("--out")
        p.set_defaults(func=func)

    s = commands.add_parser(
        "sim",
        help="Write a simulated environment (<name>.sim.json) from the atlas's flows and stories.",
    )
    s.add_argument("file", type=Path)
    s.add_argument("--write", action="store_true", help="Write <name>.sim.json beside the atlas.")
    s.add_argument("--out", help="Write it here instead.")
    s.add_argument("--load", type=float, default=4.0, help="Requests a second (default 4).")
    s.add_argument(
        "--no-hot-spots", action="store_true", help="No slow or flaky station picked for show."
    )
    s.add_argument("--force", action="store_true", help="Replace a profile that is there.")
    s.set_defaults(func=cmd_sim)

    h = commands.add_parser(
        "hints", help="Read logger, route and span names from the code into runtime hints."
    )
    h.add_argument("file", type=Path)
    h.add_argument("--root", action="append", default=[], metavar="ID=PATH")
    h.add_argument("--work", metavar="WORKDIR")
    h.add_argument("--write", action="store_true", help="Merge the hints into the atlas file.")
    h.add_argument("--out", help="Write them as a fragment instead (for the skill's work folder).")
    h.set_defaults(func=cmd_hints)

    a = commands.add_parser("adapters", help="List the adapters a live file can name.")
    a.set_defaults(func=cmd_adapters)
