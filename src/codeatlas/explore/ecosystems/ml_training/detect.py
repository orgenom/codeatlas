"""ML training: which scripts prove a pipeline stage.

A stage candidate is a file that can be run (a ``__main__`` guard, a CLI decorator, or stage
code at the top level of the file) and holds evidence of the stage: a backward pass, a
``Trainer``, a metric call, an export call. A file is one candidate per stage, with ``count``
saying how many evidence lines it has. Model servers and demos need no guard: a server or
``streamlit run`` imports them.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...survey import EntryPoint, Findings, SourceFiles

_RUNNABLE = re.compile(
    r"""^if __name__ == ['"]__main__['"]|^\s*@hydra\.main\(|^\s*@click\.(?:command|group)\("""
    r"""|\btyper\.run\(|\bfire\.Fire\(|^\s*@\w+\.command\(\)"""
)
#: Receivers whose ``.fit(`` prepares data and trains no model.
_NOT_A_MODEL = (
    "scaler",
    "encoder",
    "vectorizer",
    "imputer",
    "tokenizer",
    "pca",
    "binarizer",
    "normalizer",
)
_FIT = re.compile(r"(\w+)\.fit\(")
_TRAIN = re.compile(
    r"\.backward\(\)|\boptimi[sz]er\.step\(|=\s*(?:\w+\.)*\w*Trainer\(|\btrainer\.(?:fit|train)\("
    r"|\b(?:xgb|xgboost|lgb|lightgbm)\.train\(|\.train_on_batch\(|\.fit_generator\("
    # A call of the project's own loop, which often lives in another module: `train_one_epoch(...)`.
    r"|(?<![.\w])train(?:_(?!test_split)\w+)?\("
)
_METRIC = re.compile(
    r"\.evaluate\(|\btrainer\.(?:test|validate)\(|\bevaluate\.load\("
    r"|\b(?:classification_report|confusion_matrix|accuracy_score|f1_score|roc_auc_score"
    r"|mean_squared_error|r2_score|precision_recall_fscore_support)\("
)
_PREDICT = re.compile(
    r"\.eval\(\)|\btorch\.(?:no_grad|inference_mode)\(\)|\.predict(?:_proba)?\(|\.generate\("
)
_EXPORT = re.compile(
    r"\bonnx\.export\(|\btorch\.jit\.(?:script|trace)\(|\.to_(?:torchscript|onnx)\(|\btorch\.export\.export\("
    r"|\bsaved_model\.save\(|\bTFLiteConverter\b|\bcoremltools\.convert\(|\bconvert_sklearn\(|\.push_to_hub\("
)
_PREPARE = re.compile(
    r"\btrain_test_split\(|\.save_to_disk\(|\.to_(?:parquet|csv|feather)\(|\bnp\.savez?(?:_compressed)?\("
)
_LOAD = re.compile(
    r"\btorch\.(?:jit\.)?load\(|\.from_pretrained\(|\bjoblib\.load\(|\bpickle\.load\(|\bload_model\("
    r"|\bInferenceSession\(|\.load_state_dict\(|\bpipeline\(|\bload_from_checkpoint\("
)
_HTTP = re.compile(r"=\s*(?:FastAPI|Flask|Starlette|Quart)\(|^\s*@\w+\.(?:get|post|route)\(")
#: Serving frameworks that are a model server by themselves: BentoML, TorchServe, Ray Serve, LitServe.
_SERVER = re.compile(
    r"^\s*@bentoml\.(?:service|api)\b|\bbentoml\.Service\(|^\s*@\w+\.api\(|^class\s+\w+\((?:\w+\.)*BaseHandler\)"
    r"|^\s*@serve\.deployment\b|^class\s+\w+\((?:\w+\.)*LitAPI\)"
)
_DEMO = re.compile(
    r"\b(?:gr|gradio)\.(?:Interface|Blocks|ChatInterface)\(|^\s*(?:import|from)\s+streamlit\b|^\s*@cl\.on_message\b"
)
_EVAL_NAME = re.compile(r"eval|valid|score|benchmark|test")
_TRAIN_NAME = re.compile(r"^(?:train|finetune|fine_tune|pretrain)")
_PREPARE_NAME = re.compile(
    r"prep|make_dataset|build_dataset|download|split|featur|tokeniz|ingest|clean"
)
_TEST_FILE = re.compile(r"(?:^|/)(?:tests?/|test_[^/]*\.py$|[^/]*_test\.py$|conftest\.py$)")

#: ``what`` -> (trigger, trigger kind).
STAGES: dict[str, tuple[str, str]] = {
    "ml-prepare": ("Someone or a pipeline runs the script: raw data in, a prepared dataset out.", "pipeline"),
    "ml-train": ("Someone or a pipeline runs the script: config and data in, a checkpoint out.", "pipeline"),
    "ml-evaluate": ("Someone or a pipeline runs the script: a checkpoint and held-out data in, metrics out.", "pipeline"),
    "ml-inference": ("Someone or a pipeline runs the script: a trained model predicts over inputs.", "pipeline"),
    "ml-export": ("Someone or a pipeline runs the script: a checkpoint in, a deployable model file out.", "pipeline"),
    "ml-serve": ("A client sends a prediction request to the model server.", "request"),
    "ml-demo": ("Someone opens the demo page and tries the model.", "person"),
}  # fmt: skip


@dataclass
class Evidence:
    """Where each kind of evidence first appears in one file, and how often."""

    first: dict[str, int] = field(default_factory=dict)
    count: dict[str, int] = field(default_factory=dict)
    runnable: bool = False

    def add(self, kind: str, line: int) -> None:
        self.first.setdefault(kind, line)
        self.count[kind] = self.count.get(kind, 0) + 1


def _trains(line: str) -> bool:
    if _TRAIN.search(line) and not line.lstrip().startswith(("def ", "async def ")):
        return True
    return any(
        not any(word in name.lower() for word in _NOT_A_MODEL) for name in _FIT.findall(line)
    )


def _evidence(lines: list[str]) -> Evidence:
    out = Evidence()
    tests = (("metric", _METRIC), ("predict", _PREDICT), ("export", _EXPORT), ("prepare", _PREPARE),
             ("load", _LOAD), ("http", _HTTP), ("server", _SERVER), ("demo", _DEMO))  # fmt: skip
    for number, line in enumerate(lines, start=1):
        if line.lstrip().startswith("#"):
            continue
        if _RUNNABLE.search(line):
            out.runnable = True
        kinds = [kind for kind, pattern in tests if pattern.search(line)]
        if _trains(line):
            kinds.append("train")
        for kind in kinds:
            out.add(kind, number)
            # Stage code at the top level of a file runs when the file does: a script with no guard.
            if kind in ("train", "metric", "predict", "export", "prepare") and line[:1] not in (
                " ",
                "\t",
            ):
                out.runnable = True
    return out


def stages(path: str, lines: list[str]) -> list[tuple[str, int, int]]:
    """``(what, first line, evidence lines)`` for each stage one file proves."""
    seen = _evidence(lines)
    stem = path.rsplit("/", 1)[-1][:-3].lower()
    out: list[tuple[str, str]] = []
    if "server" in seen.first:
        out.append(("ml-serve", "server"))
    elif "http" in seen.first and "load" in seen.first:
        out.append(("ml-serve", "http"))
    if "demo" in seen.first:
        out.append(("ml-demo", "demo"))
    if seen.runnable:
        if "train" in seen.first or _TRAIN_NAME.search(stem):
            out.append(("ml-train", "train"))
        elif "metric" in seen.first:
            out.append(("ml-evaluate", "metric"))
        elif "predict" in seen.first and not out:
            out.append(("ml-evaluate" if _EVAL_NAME.search(stem) else "ml-inference", "predict"))
        elif "prepare" in seen.first and not out:
            out.append(("ml-prepare", "prepare"))
        elif _PREPARE_NAME.search(stem) and not out:
            out.append(("ml-prepare", ""))
        if "export" in seen.first:
            out.append(("ml-export", "export"))
    return [(what, seen.first.get(kind, 1), seen.count.get(kind, 1)) for what, kind in out]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.with_suffix(".py"):
        if _TEST_FILE.search(path):
            continue
        for what, line, count in stages(path, files.lines(path)):
            trigger, kind = STAGES[what]
            found.entry_points.append(
                EntryPoint(what, path, path, line, trigger, count=count, trigger_kind=kind)
            )
    return found
