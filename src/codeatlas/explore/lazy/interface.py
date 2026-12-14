"""A file's interface: what other code can see of it, without the bodies.

A model that reads a 3,000 line C file to learn that it "implements the inode
operations of ext4" has paid for 3,000 lines to write one. The signatures, the
tables that wire functions to operations, the exports and the leading comment say
the same thing in a tenth of the text.

A digester is a function ``(path, text) -> Digest``, registered for file endings
with :func:`digester`. One is lexical on purpose: no compiler, no parser to
install, wrong in small ways and never slow. Add a language by adding a function.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field

from ...registry import Registry

#: Most members of a type or rows of a table that are kept before "+N more".
MEMBER_CAP = 10
CLASS_CAP = 30
TABLE_CAP = 32
#: Names kept in the one-line lists (static functions, exports, defines).
NAME_CAP = 24


@dataclass
class Digest:
    """What is left of a file once the bodies are gone."""

    path: str
    text: str
    #: Size of the file itself, to show what the digest saved.
    lines: int = 0
    chars: int = 0
    #: How the file plugs into the rest: operation tables filled in, registration calls.
    #: Two folders with the same markers are built the same way (see :mod:`pattern`).
    markers: list[str] = field(default_factory=list)
    #: Places where work starts, as the digester's language spells them.
    entries: list[str] = field(default_factory=list)


Digester = Callable[[str, str], Digest]
#: How a file is cut to its digest, by lower-case name or ending.
#: Plugins: ``codeatlas.lazy.digesters``.
DIGESTERS: Registry[Digester] = Registry("digester", group="codeatlas.lazy.digesters")


def digester(*suffixes: str) -> Callable[[Digester], Digester]:
    """Register a digester for file endings (``".c"``) or whole lower-case names."""

    def register(fn: Digester) -> Digester:
        for suffix in suffixes:
            DIGESTERS.register(suffix.lower(), fn)
        return fn

    return register


def digest(path: str, text: str) -> Digest:
    """The digest of one file, by the digester of its name or ending, or the plain one."""
    name = path.rpartition("/")[2].lower()
    fn = DIGESTERS.find(name) or DIGESTERS.find("." + name.rpartition(".")[2]) or plain
    result = fn(path, text)
    result.lines = text.count("\n") + 1
    result.chars = len(text)
    return result


def _names(label: str, names: list[str]) -> str:
    shown = ", ".join(names[:NAME_CAP])
    more = f" (+{len(names) - NAME_CAP} more)" if len(names) > NAME_CAP else ""
    return f"{label} ({len(names)}): {shown}{more}"


def plain(path: str, text: str) -> Digest:
    """Any other file: its unindented lines, which in most languages are the declarations."""
    kept = [
        line.rstrip()
        for line in text.splitlines()
        if line and not line[0].isspace() and not line.lstrip().startswith(("#", "//", "*", "/*"))
    ]
    return Digest(path, "\n".join(kept[:60]))


# --- C and its relatives -----------------------------------------------------------------

_BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.S)
_LINE_COMMENT = re.compile(r"//[^\n]*")
_STRING = re.compile(r'"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\'')
_KERNEL_DOC = re.compile(r"/\*\*\s*\n\s*\*\s*(?:struct\s+|enum\s+)?(\w+)(?:\(\))?\s+-\s+([^\n]+)")
_SPACE = re.compile(r"\s+")
_FUNC_NAME = re.compile(r"(\w+)\s*\([^()]*(?:\([^()]*\)[^()]*)*\)\s*(?:__\w+\s*)*$")
_TYPE_HEAD = re.compile(r"^(?:typedef\s+)?(?:struct|union|enum|class)\b[^(=]*$")
_FIELD = re.compile(r"^\s*\.(\w+)\s*=\s*(.+?),?\s*$")
_OPS_TYPE = re.compile(r"\bstruct\s+(\w+)\s+\w+\s*(?:\[[^\]]*\]\s*)?(?:__\w+\s*)*=")
_CALL = re.compile(r"^(\w+)\s*\(")
#: Top-level macro calls that say how a file joins the rest. Matched on the macro's name.
_WIRING = re.compile(
    r"^(?:module_\w+|\w*_initcall\w*|MODULE_(?:ALIAS\w*|DEVICE_TABLE|IMPORT_NS)|builtin_\w+|"
    r"SYSCALL_DEFINE\d|COMPAT_SYSCALL_DEFINE\d|DEFINE_\w+|DECLARE_\w+|BPF_CALL_\d|"
    r"TRACE_EVENT|LSM_HOOK|fs_initcall|early_param|__setup|IOCTL\w*|REGISTER_\w+)$"
)
_ENTRY = re.compile(
    r"^(?:module_init|module_\w+_driver|\w*_initcall\w*|SYSCALL_DEFINE\d|COMPAT_SYSCALL_DEFINE\d|"
    r"builtin_\w+_driver|early_param|__setup)$"
)
_REGISTER = re.compile(r"\b(register_\w+|\w+_register(?:_\w+)?)\s*\(")
_HEADERS = (".h", ".hpp", ".hh", ".hxx", ".inl")


def _lead_comment(text: str) -> list[str]:
    """The comment a file opens with, minus licence lines: often the only prose about it."""
    out: list[str] = []
    for match in _BLOCK_COMMENT.finditer(text[:4000]):
        if text[: match.start()].strip().replace("// SPDX", "").count("\n") > 3:
            break
        for raw in match.group(0).strip("/*").splitlines():
            line = raw.strip(" \t*")
            low = line.lower()
            if not line or "spdx" in low or "copyright" in low or "license" in low:
                continue
            if "(c)" in low or "author" in low or "free software" in low or "warranty" in low:
                continue
            if "@" in line or len(line.split()) < 4:  # names, addresses, a bare file name
                continue
            out.append(line)
        if out:
            break
    return out[:4]


def _blank_strings(line: str) -> str:
    return _STRING.sub('""', line)


@digester(".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx", ".inl")
def c_like(path: str, text: str) -> Digest:
    """C, and C++ well enough: signatures, types, operation tables, exports, wiring macros.

    Bodies of functions are dropped. In a source file a ``static`` function is only a name
    in a list, since the tables that hand it to the rest of the code are kept in full.
    """
    header = path.lower().endswith(_HEADERS)
    docs = {m.group(1): _SPACE.sub(" ", m.group(2)).strip() for m in _KERNEL_DOC.finditer(text)}
    lead = _lead_comment(text)
    code = _LINE_COMMENT.sub("", _BLOCK_COMMENT.sub(" ", text))

    out: list[str] = [f"// {line}" for line in lead]
    statics: list[str] = []
    exports: list[str] = []
    defines: list[str] = []
    markers: set[str] = set()
    entries: list[str] = []

    head: list[str] = []  # top-level lines since the last statement ended
    body: list[str] = []  # lines inside the braces being skipped, when they are wanted
    depth = 0
    want = ""  # "type", "table" or "" for the block being skipped
    continued = False  # inside a multi-line #define

    def statement(stmt: str) -> None:
        """A top-level statement that ended with ``;`` and opened no block."""
        call = _CALL.match(stmt)
        if call and call.group(1).startswith("EXPORT_SYMBOL"):
            exports.append(stmt[stmt.find("(") + 1 :].split(")")[0].split(",")[0].strip())
            return
        if call and _WIRING.match(call.group(1)):
            out.append(stmt)
            markers.add(call.group(1))
            if _ENTRY.match(call.group(1)):
                entries.append(stmt.rstrip(";"))
            return
        if header:
            out.append(stmt)
        elif not stmt.startswith("static") and "(" not in stmt.split("=")[0]:
            out.append(stmt)  # a global another file can reach

    def opened(stmt: str) -> str:
        """A top-level statement that opened a block. Says what to keep of the block."""
        before = stmt.rstrip("{").strip()
        if "=" in before and "(" not in before.split("=")[0]:
            if ops := _OPS_TYPE.search(before + " ="):
                markers.add(f"struct {ops.group(1)}")
            out.append(before + " {")
            return "table"
        if _TYPE_HEAD.match(before):
            out.append(before + " {")
            return "type" if header else "type-name"
        match = _FUNC_NAME.search(before)
        call = _CALL.match(before)
        if call and _WIRING.match(call.group(1)):
            out.append(before + ";")
            markers.add(call.group(1))
            if _ENTRY.match(call.group(1)):
                entries.append(before)
            return ""
        if match:
            name = match.group(1)
            inline = header and "inline" in before
            if before.startswith("static") and not inline:
                statics.append(name)
            else:
                doc = f"  // {docs[name]}" if name in docs else ""
                out.append(before + ";" + doc)
            return ""
        return ""

    def closed() -> None:
        """The block being skipped ended: write what was wanted of it."""
        rows = [row for row in (_SPACE.sub(" ", b).strip() for b in body) if row]
        if want == "table":
            fields = [f"  .{m.group(1)} = {m.group(2)}," for r in rows if (m := _FIELD.match(r))]
            kept = fields or [f"  {r}" for r in rows]
            out.extend(kept[:TABLE_CAP])
            if len(kept) > TABLE_CAP:
                out.append(f"  /* +{len(kept) - TABLE_CAP} more */")
            out.append("};")
        elif want == "type":
            # A class's members are its interface; a struct's are mostly layout.
            cap = CLASS_CAP if out[-1].startswith(("class ", "template")) else MEMBER_CAP
            out.extend(f"  {r}" for r in rows[:cap])
            if len(rows) > cap:
                out.append(f"  /* +{len(rows) - cap} more */")
            out.append("};")
        elif want == "type-name":
            out[-1] += f" /* {len(rows)} lines */ }};"

    for raw in code.splitlines():
        line = raw.rstrip()
        stripped = line.strip()
        if continued:
            continued = line.endswith("\\")
            continue
        if depth == 0 and stripped.startswith("#"):
            continued = line.endswith("\\")
            define = re.match(r"#\s*define\s+(\w+)", stripped)
            guard = define is not None and define.group(1).endswith(("_H", "_H_", "_HPP"))
            if define and header and not guard and not define.group(1).startswith("_"):
                defines.append(define.group(1))
            continue
        if not stripped:
            continue
        counted = _blank_strings(stripped)
        opens, closes = counted.count("{"), counted.count("}")
        if depth == 0:
            head.append(stripped)
            if opens:
                want = opened(_SPACE.sub(" ", " ".join(head)).split("{")[0] + "{")
                head, body = [], []
                depth = opens - closes
                if depth <= 0:  # a one-line block
                    depth = 0
                    inner = counted[counted.find("{") + 1 : counted.rfind("}")]
                    body = [inner] if inner.strip() else []
                    closed()
            elif counted.endswith(";"):
                statement(_SPACE.sub(" ", " ".join(head)))
                head = []
            elif len(head) > 12:  # not a statement we understand: give up on it
                head = []
        else:
            depth += opens - closes
            if depth <= 0:
                depth = 0
                closed()
            elif want in ("table", "type", "type-name") and depth == 1:
                body.append(stripped)

    for match in _REGISTER.finditer(code):
        markers.add(match.group(1))
    if exports:
        out.append("// " + _names("exported", exports))
    if defines:
        out.append("// " + _names("defines", defines))
    if statics:
        out.append("// " + _names("static functions", statics))
    # SYSCALL_DEFINE3 and SYSCALL_DEFINE5 are one way of joining in, not two.
    kinds = sorted({re.sub(r"\d+$", "", m) for m in markers})
    return Digest(path, "\n".join(out), markers=kinds, entries=entries)


# --- Python ------------------------------------------------------------------------------

_PY_DECL = re.compile(r"^(\s{0,4})(?:async\s+)?(?:def|class)\s+\w+.*$")


@digester(".py", ".pyi")
def python(path: str, text: str) -> Digest:
    """Python: classes, functions and methods one level down, with decorators."""
    out: list[str] = []
    lines = text.splitlines()
    doc = re.match(r'\s*(?:"""|\'\'\')\s*([^\n]*)', text)
    if doc and doc.group(1).strip():
        out.append(f"# {doc.group(1).strip().strip(chr(34))}")
    for i, line in enumerate(lines):
        if _PY_DECL.match(line):
            if i and lines[i - 1].lstrip().startswith("@"):
                out.append(lines[i - 1].rstrip())
            out.append(line.rstrip())
    entries = ["__main__"] if "__main__" in text else []
    return Digest(path, "\n".join(out), entries=entries)
