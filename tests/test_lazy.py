"""Lazy, budgeted exploration: interfaces, facts, ranking, plans, packets, cache, cost."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.explore.lazy import Skeleton, build_packet, digest, make_plan
from codeatlas.explore.lazy.apply import apply_answers
from codeatlas.explore.lazy.cost import PriceTable, measure, plan_cost
from codeatlas.explore.lazy.facts import folder_facts
from codeatlas.explore.lazy.pattern import families
from codeatlas.explore.lazy.rank import Context, rank
from codeatlas.explore.lazy.store import Store, Usage, parse_answer

FILE_C = """\
// SPDX-License-Identifier: GPL-2.0
/*
 * The file operations of the toy filesystem live in this file.
 */
#include <linux/fs.h>

static int toy_open(struct inode *inode, struct file *file)
{
	if (inode) {
		return 0;
	}
	return -1;
}

/**
 * toy_sync - write everything out
 */
int toy_sync(struct file *file, int datasync)
{
	return BODY;
}
EXPORT_SYMBOL(toy_sync);

const struct file_operations toy_fops = {
	.open		= toy_open,
	.fsync		= toy_sync,
};

SYSCALL_DEFINE1(toy, int, fd)
{
	return 0;
}
module_init(toy_init);
"""
HEADER = (
    "struct toy_inode {\n\tint a;\n\tint b;\n};\nint toy_sync(struct file *file, int datasync);\n"
)


def fs_driver(name: str) -> str:
    return (
        f'static struct file_system_type {name}_type = {{\n\t.name = "{name}",\n}};\n'
        f"const struct super_operations {name}_sops = {{\n\t.statfs = {name}_statfs,\n}};\n"
        f"const struct inode_operations {name}_iops = {{\n\t.lookup = {name}_lookup,\n}};\n"
        f"static int __init {name}_init(void)\n{{\n"
        f"\treturn register_filesystem(&{name}_type);\n}}\n"
        f"module_init({name}_init);\n"
    )


@pytest.fixture
def tree(tmp_path: Path) -> tuple[Path, dict]:
    files = {
        "fs/toy/file.c": FILE_C,
        "fs/toy/toy.h": HEADER,
        "fs/toy/Makefile": "obj-$(CONFIG_TOY_FS) += toy.o\ntoy-y := file.o \\\n\tsuper.o\n",
        "fs/toy/Kconfig": 'config TOY_FS\n\ttristate "Toy filesystem"\n'
        "\thelp\n\t  A toy. It does little.\n",
        "fs/aa/super.c": fs_driver("aa"),
        "fs/bb/super.c": fs_driver("bb"),
        "kernel/user.c": '#include "../fs/toy/toy.h"\nint use(void)\n{\n\treturn 1;\n}\n',
        "MAINTAINERS": "TOY FILESYSTEM\nM:\tSomeone <s@example.org>\n"
        "S:\tMaintained\nF:\tfs/toy/\n\n",
    }
    for path, text in files.items():
        file = tmp_path / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")
    entities = [{"id": "k", "kind": "repository", "name": "k"}]
    for folder in ("fs", "fs/toy", "fs/aa", "fs/bb", "kernel"):
        parent = "k/" + folder.rpartition("/")[0] if "/" in folder else "k"
        entities.append(
            {
                "id": f"k/{folder}",
                "kind": "package",
                "name": folder,
                "parent": parent,
                "source": [{"source": "k", "path": folder}],
            }
        )
    for path, text in files.items():
        if path.endswith((".c", ".h")):
            entities.append(
                {
                    "id": f"k/{path}",
                    "kind": "module",
                    "name": path,
                    "parent": "k/" + path.rpartition("/")[0],
                    "metrics": {"loc": text.count("\n")},
                    "source": [{"source": "k", "path": path}],
                }
            )
    links = [{"kind": "depends_on", "from": "k/kernel/user.c", "to": "k/fs/toy/toy.h"}]
    return tmp_path, {"entities": entities, "relationships": links}


def test_c_digest_keeps_the_interface_and_drops_bodies() -> None:
    d = digest("fs/toy/file.c", FILE_C)
    assert "BODY" not in d.text and "return 0" not in d.text
    assert "int toy_sync(struct file *file, int datasync);  // write everything out" in d.text
    assert ".fsync = toy_sync," in d.text
    assert "exported (1): toy_sync" in d.text
    assert "static functions (1): toy_open" in d.text
    assert "The file operations of the toy filesystem" in d.text
    assert "struct file_operations" in d.markers and "SYSCALL_DEFINE" in d.markers
    assert len(d.entries) == 2
    assert len(d.text) < len(FILE_C)


def test_header_digest_keeps_types_and_prototypes() -> None:
    d = digest("fs/toy/toy.h", HEADER)
    assert "struct toy_inode {" in d.text and "int a;" in d.text
    assert "int toy_sync(struct file *file, int datasync);" in d.text


def test_python_and_plain_digests() -> None:
    d = digest(
        "a.py",
        '"""Doc line."""\nclass A:\n    def m(self):\n        return 1\ndef f():\n    pass\n',
    )
    assert d.text.splitlines() == ["# Doc line.", "class A:", "    def m(self):", "def f():"]
    assert digest("x.unknown", "top\n  nested\n").text == "top"


def test_facts_read_kbuild_kconfig_and_maintainers(tree: tuple[Path, dict]) -> None:
    root, _ = tree
    found = folder_facts(root, "fs/toy")
    assert found["kbuild"] == ["CONFIG_TOY_FS: toy.o", "always (toy): file.o super.o"]
    assert found["kconfig"] == ["TOY_FS: Toy filesystem. A toy"]
    assert found["maintainers"] == ["TOY FILESYSTEM (Maintained)"]
    assert folder_facts(root, "kernel") == {}


def test_chromium_style_facts(tmp_path: Path) -> None:
    folder = tmp_path / "content" / "browser"
    folder.mkdir(parents=True)
    (folder / "BUILD.gn").write_text('source_set("browser") {\n}\ngroup("g") {\n}\n')
    (folder / "DEPS").write_text('include_rules = [\n  "+net",\n  "-chrome",\n]\n')
    (folder / "OWNERS").write_text("a@chromium.org\nb@chromium.org\nfile://base/OWNERS\n")
    (folder / "frame.mojom").write_text("interface FrameHost {\n};\n")
    found = folder_facts(tmp_path, "content/browser")
    assert found["gn"] == ["source_set browser"]
    assert found["deps"] == ["+net", "-chrome"]
    assert found["owners"] == ["2 owners, shares //base/OWNERS"]
    assert found["mojom"] == ["frame.mojom: FrameHost"]


def test_skeleton_and_rank(tree: tuple[Path, dict]) -> None:
    root, atlas = tree
    sk = Skeleton.from_atlas(atlas, "k", root)
    assert sk.folders("fs") == ["fs/aa", "fs/bb", "fs/toy"]
    assert sk.folder_fan_in("fs/toy") == 1 and sk.into["fs/toy"]["kernel"] == 1
    ranked = rank(sk, sk.folders(), Context())
    assert ranked[0].folder == "fs/toy" and ranked[0].why["fan_in"] == 1


def test_look_alike_folders_share_an_exemplar() -> None:
    marks = {"a": {"x", "y", "z"}, "b": {"x", "y", "z", "w"}, "c": {"p", "q", "r"}, "d": {"x"}}
    found = families(["a", "b", "c", "d"], marks, scope="all")
    assert [(f.exemplar, f.alikes) for f in found] == [("a", ["b"])]


def test_plan_spends_the_budget_in_order(tree: tuple[Path, dict]) -> None:
    root, atlas = tree
    sk = Skeleton.from_atlas(atlas, "k", root)
    plan, _ = make_plan(sk, "", budget=1_000_000)
    modes = {s.folder: s.mode for s in plan.stops}
    assert modes["fs/toy"] == "full"
    assert sorted(m for f, m in modes.items() if f in ("fs/aa", "fs/bb")) == ["alike", "full"]
    alike = next(s for s in plan.stops if s.mode == "alike")
    assert alike.exemplar in ("fs/aa", "fs/bb")
    tight, _ = make_plan(sk, "", budget=plan.stops[0].tokens)
    assert tight.stops[0].mode == "full"
    assert tight.spent <= plan.spent


def test_fingerprint_follows_the_interface_not_the_bodies(tree: tuple[Path, dict]) -> None:
    root, atlas = tree
    sk = Skeleton.from_atlas(atlas, "k", root)
    before = build_packet(sk, "fs/toy", 2000)
    assert "CONFIG_TOY_FS: toy.o" in before.text and "kernel x1" in before.text
    file = root / "fs/toy/file.c"
    file.write_text(file.read_text().replace("return BODY;", "return BODY + 1;"))
    assert build_packet(sk, "fs/toy", 2000).fingerprint == before.fingerprint
    file.write_text(file.read_text().replace("int datasync)", "int datasync, int more)"))
    assert build_packet(sk, "fs/toy", 2000).fingerprint != before.fingerprint


def test_packet_is_cut_to_its_allowance(tree: tuple[Path, dict]) -> None:
    root, atlas = tree
    sk = Skeleton.from_atlas(atlas, "k", root)
    (root / "fs/toy/file.c").write_text(
        "".join(f"int f{i}(int a);\nint f{i}(int a)\n{{\n}}\n" for i in range(900))
    )
    small = build_packet(sk, "fs/toy", 300)
    assert small.clipped and small.kept_chars <= 700


ANSWER = {
    "summary": "A toy filesystem.",
    "role": "driver",
    "confidence": "high",
    "parts": [{"name": "Files", "files": ["file.c", "ghost.c"], "summary": "File operations."}],
    "links": [
        {"to": "kernel", "kind": "calls", "why": "used there"},
        {"to": "nowhere", "kind": "calls", "why": "made up"},
    ],
    "entries": [{"name": "toy", "file": "file.c", "trigger": "the toy system call"}],
    "notes": [
        {"aspect": "how", "text": "Operations are wired in toy_fops.", "file": "file.c"},
        {"aspect": "vibe", "text": "nope"},
    ],
}


def test_store_knows_fresh_from_stale_and_apply_keeps_only_what_is_backed(
    tree: tuple[Path, dict], tmp_path: Path
) -> None:
    root, atlas = tree
    sk = Skeleton.from_atlas(atlas, "k", root)
    store = Store(tmp_path / "work")
    packet = build_packet(sk, "fs/toy", 2000)
    assert store.status(packet) == "missing"
    store.save_answer(packet, ANSWER, Usage("fs/toy", "m", 900, 300))
    assert store.status(packet) == "fresh"
    (root / "fs/toy/toy.h").write_text(HEADER + "int toy_new(void);\n")
    assert store.status(build_packet(sk, "fs/toy", 2000)) == "stale"

    applied = apply_answers(sk, store.answers())
    by_id = {e["id"]: e for e in applied.fragment["entities"] if "summary" in e}
    assert by_id["k/fs/toy"]["summary"] == "A toy filesystem."
    assert by_id["k/fs/toy"]["tags"] == ["role:driver"]
    assert by_id["k/fs/toy/file.c"]["tags"] == ["part:files"]
    assert [r["to"] for r in applied.fragment["relationships"]] == ["k/kernel"]
    assert len(applied.dropped) == 3  # ghost.c, the link to nowhere, the note with no aspect
    assert any("entry-point" in e.get("tags", []) for e in applied.fragment["entities"])


def test_cost_uses_what_was_measured(tree: tuple[Path, dict]) -> None:
    root, atlas = tree
    sk = Skeleton.from_atlas(atlas, "k", root)
    plan, _ = make_plan(sk, "", budget=1_000_000)
    prices = PriceTable.load()
    assert prices.dollars("claude-haiku-5-5", 1_000_000, 1_000_000) == pytest.approx(0.6)
    assert prices.dollars("claude-haiku-5-5", 1_000_000, 0, batch=True) == pytest.approx(0.05)
    m = measure([Usage("fs/toy", "claude-haiku-5-5", 2000, 500, estimated_tokens=1000)])
    assert m.calibration == 2.0 and m.answer_tokens == 500
    row = plan_cost(plan, prices, m)["claude-haiku-5-5"]
    assert row["input_tokens"] == plan.spent * 2
    assert row["output_tokens"] == 500 * len([s for s in plan.stops if s.mode != "skeleton"])


def test_parse_answer_reads_fenced_json() -> None:
    assert parse_answer('```json\n{"summary": "x"}\n```') == {"summary": "x"}
    with pytest.raises(ValueError):
        parse_answer("no json here")


def test_cli_round_trip(
    tree: tuple[Path, dict], tmp_path: Path, capsys: pytest.CaptureFixture
) -> None:
    root, atlas = tree
    atlas_file = tmp_path / "k.atlas.json"
    atlas_file.write_text(json.dumps(atlas))
    work = tmp_path / "work"
    assert main(["lazy", "plan", str(atlas_file), "--root", f"k={root}", "--work", str(work)]) == 0
    assert main(["lazy", "next", str(work)]) == 0
    out = capsys.readouterr().out
    assert "fs/toy\tmissing" in out
    answer = tmp_path / "answer.json"
    answer.write_text(json.dumps(ANSWER))
    assert (
        main(
            [
                "lazy",
                "record",
                str(work),
                "fs/toy",
                str(answer),
                "--model",
                "claude-haiku-5-5",
                "--tokens-in",
                "900",
                "--tokens-out",
                "300",
            ]
        )
        == 0
    )
    assert main(["lazy", "next", str(work)]) == 0
    assert "fs/toy" not in capsys.readouterr().out.replace("recorded fs/toy", "")
    assert main(["lazy", "apply", str(work)]) == 0
    fragment = json.loads((work / "fragments" / "45-k.lazy.json").read_text())
    assert fragment["entities"][0]["id"] == "k/fs/toy"
    assert main(["lazy", "report", str(work)]) == 0
    assert "Measured: 1 calls" in capsys.readouterr().out


def test_apply_answers_validates_cleanly_and_sets_canonical_trigger(
    tree: tuple[Path, dict], tmp_path: Path
) -> None:
    from codeatlas.explore.fragments import merge_fragments
    from codeatlas.validate import validate

    root, base_atlas = tree
    sk = Skeleton.from_atlas(base_atlas, "k", root)
    answer = {
        **ANSWER,
        "entries": [{"name": "toy", "file": "file.c", "trigger": "request"}],
    }
    applied = apply_answers(sk, {"fs/toy": {"answer": answer, "model": "haiku"}})
    toy_folder = next(e for e in applied.fragment["entities"] if e["id"] == "k/fs/toy")
    assert "origin" not in toy_folder
    toy_entry = next(
        e for e in applied.fragment["entities"] if "entry-point" in e.get("tags", [])
    )
    assert toy_entry["attrs"] == {"trigger": "request"}

    merged, clashes = merge_fragments(
        [("base.json", base_atlas), ("45-k.lazy.json", applied.fragment)]
    )
    assert clashes == []
    merged["atlas_version"] = "0.2.0"
    merged["meta"] = {"title": "k"}
    merged["sources"] = [{"id": "k", "kind": "dir"}]
    report = validate(merged)
    assert [d for d in report.errors] == []


def test_kbuild_pack_finds_units_and_entries(tree: tuple[Path, dict]) -> None:
    from codeatlas.explore.survey import survey_source

    root, _ = tree
    result = survey_source("k", root / "fs" / "toy")
    assert "kbuild" in [e["name"] for e in result["ecosystems"]]
    unit = next(u for u in result["units"] if u["kind"] == "kbuild-dir")
    assert unit["detail"] == {"objects": 1, "subdirs": 0, "switches": ["CONFIG_TOY_FS"]}
    whats = {e["what"] for e in result["entry_points"]}
    assert {"kbuild-syscall", "kbuild-initcall"} <= whats


def test_lazy_v2_optional_fields_and_provenance(tree: tuple[Path, dict]) -> None:
    from codeatlas.explore.lazy.packet import PROMPT_VERSION

    assert PROMPT_VERSION == "2"
    root, base_atlas = tree
    sk = Skeleton.from_atlas(base_atlas, "k", root)
    answer = {
        **ANSWER,
        "protocol": "http",
        "schedule": "*/5 * * * *",
        "store_engine": "postgres",
        "provider": "OpenAI",
        "stage": "serve",
    }
    applied = apply_answers(sk, {"fs/toy": {"answer": answer, "model": "haiku"}})
    ent = next(e for e in applied.fragment["entities"] if e["id"] == "k/fs/toy")
    assert ent["attrs"]["protocol"] == "http"
    assert ent["attrs"]["schedule"] == "*/5 * * * *"
    assert ent["attrs"]["engine"] == "postgresql"
    assert ent["attrs"]["family"] == "relational"
    assert ent["attrs"]["provider"] == "openai"
    assert ent["attrs"]["stage"] == "serve"
    assert ent["x-prov"]["attrs.engine"] == {"tier": "lazy", "source": "model:haiku"}
    assert ent["x-prov"]["attrs.protocol"] == {"tier": "lazy", "source": "model:haiku"}
