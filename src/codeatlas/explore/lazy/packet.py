"""The packet: the one prompt a folder costs.

A packet is self-contained: fixed instructions first (identical for every
folder, so a provider's prompt cache can serve them at a fraction of the price),
then the folder's facts, then the interfaces of its files in order of
importance, cut to the folder's token allowance. Whoever answers it needs no
tools and no second turn.

The answer is a small JSON object with closed choices. :mod:`apply` checks it
against the skeleton before any of it reaches an atlas.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from typing import Any

from ..propose.rules import PROTOCOLS
from .facts import folder_facts
from .interface import Digest, digest
from .skeleton import Skeleton

#: Bump when the instructions or the answer's shape change: every cached answer goes stale.
PROMPT_VERSION = "2"
#: Characters per token for packets, which are mostly C-like code. Measured on Claude
#: Haiku 5.5 and Sonnet 5.5 (1.9 to 2.3), see docs/notes/lazy-measurements.md. Prose runs nearer 4.
CHARS_PER_TOKEN = 2.1
#: No one file may take more than this share of a folder's allowance.
FILE_SHARE = 0.35
def _core_roles() -> tuple[str, ...]:
    from ...vocab import CORE, load_registry

    core = load_registry(entry_points=False).packs[CORE]
    return tuple(
        name.removeprefix("role:")
        for name, tag in core.tags.items()
        if tag.family == "role" and name.startswith("role:")
    )


HEADERS = (".h", ".hpp", ".hh", ".hxx", ".mojom", ".pyi", ".d.ts")
ROLES = _core_roles()
LINK_KINDS = ("depends_on", "calls", "implements", "extends", "notifies", "reads", "writes")

INSTRUCTIONS = f"""\
You are writing one entry of a map of a large codebase. Below is ONE folder: facts a
script measured, then the interface of each file (signatures, operation tables,
exports; function bodies were removed on purpose). Say what the folder is for.

Answer with one JSON object and nothing else:
{{
  "summary": "what this folder is, one sentence, at most 160 characters",
  "role": "one of: {", ".join(ROLES)}",
  "parts": [{{"name": "at most 40 characters", "files": ["file names from this folder"],
             "summary": "at most 160 characters"}}],
  "links": [{{"to": "a folder from 'Leans on' or 'Leaned on by'", "kind": "one of:
             {", ".join(LINK_KINDS)}", "why": "at most 100 characters"}}],
  "entries": [{{"name": "...", "file": "...", "trigger": "what sets it off"}}],
  "notes": [{{"aspect": "why | how | when | rule | risk", "text": "at most 240 characters",
             "file": "the file that shows it"}}],
  "open": ["files whose bodies must be read before more can be said"],
  "confidence": "high | medium | low",
  "protocol": "optional: {", ".join(PROTOCOLS[:8])} | ...",
  "schedule": "optional: cron or interval if timer-driven",
  "store_engine": "optional: database or broker engine (postgresql, redis, kafka, ...)",
  "provider": "optional: external SaaS/LLM/cloud provider (openai, stripe, aws, ...)",
  "stage": "optional: lifecycle/pipeline stage such as ingest, build, serve, verify"
}}
Rules: at most 6 parts, 6 links, 6 entries, 4 notes, 5 open. The trailing optional
fields (`protocol`, `schedule`, `store_engine`, `provider`, `stage`) are only included
when clearly shown in the interfaces below; leave them out otherwise. Parts group files
that do one job together; leave a file out of every part if it is minor. Only state what
the text below shows. If the interfaces do not show it, leave it out and lower confidence.
Use the codebase's own names. No praise, no filler.
"""

ALIKE_NOTE = """\
This folder is built like {exemplar}, which was described as:
{answer}
Do not repeat what holds for both. Say what THIS folder is and how it differs.
"""


@dataclass
class Packet:
    folder: str
    text: str
    #: Characters of source the packet stands for, and of interface it kept.
    source_chars: int = 0
    kept_chars: int = 0
    files: int = 0
    #: Files whose interface was cut or dropped to fit the allowance.
    clipped: list[str] = field(default_factory=list)

    @property
    def tokens(self) -> int:
        """Estimated input tokens. The real count comes back from whoever answers it."""
        return estimate_tokens(self.text)

    @property
    def fingerprint(self) -> str:
        """Changes when the folder's interface, its facts or the instructions change."""
        return hashlib.sha256(self.text.encode()).hexdigest()[:16]


def estimate_tokens(text: str) -> int:
    return int(len(text) / CHARS_PER_TOKEN) + 1


def digests_of(sk: Skeleton, folder: str) -> list[Digest]:
    return [digest(path, sk.read(path)) for path in sk.files.get(folder, [])]


def _neighbours(sk: Skeleton, folder: str, limit: int = 12) -> tuple[list[str], list[str]]:
    out = [f"{f} x{n}" for f, n in sk.out[folder].most_common(limit)] if folder in sk.out else []
    into = [f"{f} x{n}" for f, n in sk.into[folder].most_common(limit)] if folder in sk.into else []
    return out, into


def build_packet(
    sk: Skeleton,
    folder: str,
    allowance: int,
    digests: list[Digest] | None = None,
    alike: tuple[str, dict[str, Any]] | None = None,
) -> Packet:
    """The packet for one folder, cut to ``allowance`` tokens of interface text.

    ``alike`` is ``(exemplar folder, its answer)`` for a look-alike: the packet then
    carries that answer and asks only for the difference.
    """
    found = digests if digests is not None else digests_of(sk, folder)
    # Most leaned-on files first; among equals, headers (they are the interface), then size.
    found = sorted(
        found,
        key=lambda d: (-sk.fan_in.get(d.path, 0), not d.path.endswith(HEADERS), -d.chars),
    )
    room = int(allowance * CHARS_PER_TOKEN)
    per_file = max(600, int(room * FILE_SHARE))

    out_links, in_links = _neighbours(sk, folder)
    head = [f"## Folder {folder or '.'}", ""]
    loc = sk.folder_loc(folder)
    subfolders = ", ".join(c.rpartition("/")[2] for c in sk.children.get(folder, []))
    head.append(f"Files: {len(found)}, lines: {loc}. Subfolders: {subfolders or 'none'}")
    for name, lines in folder_facts(sk.root, folder).items():
        head.append(f"{name}:")
        head += [f"  {line}" for line in lines]
    if out_links:
        head.append("Leans on (folder, links): " + "; ".join(out_links))
    if in_links:
        head.append("Leaned on by (folder, links): " + "; ".join(in_links))
    if alike:
        answer = json.dumps(alike[1], separators=(",", ":"))[:1500]
        head += ["", ALIKE_NOTE.format(exemplar=alike[0], answer=answer).rstrip()]

    body: list[str] = ["", "## Interfaces"]
    clipped: list[str] = []
    kept = 0
    for d in found:
        name = d.path.rpartition("/")[2]
        text = d.text
        if not text.strip():
            continue
        left = room - kept
        if left < 200:
            clipped.append(name)
            continue
        if len(text) > min(per_file, left):
            text = text[: min(per_file, left)].rsplit("\n", 1)[0] + "\n/* cut to fit */"
            clipped.append(name)
        used = f", {sk.fan_in[d.path]} files elsewhere use it" if sk.fan_in.get(d.path) else ""
        body += [f"### {name} ({d.lines} lines{used})", text, ""]
        kept += len(text)
    if clipped:
        body.append("Cut or left out to fit: " + ", ".join(clipped[:40]))

    text = INSTRUCTIONS + "\n" + "\n".join(head + body) + "\n"
    return Packet(
        folder, text, source_chars=sum(d.chars for d in found), kept_chars=kept,
        files=len(found), clipped=clipped,
    )  # fmt: skip
