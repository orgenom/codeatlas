"""The machine learning packs: notebooks, ml_training, ml_config, dvc, mlflow and wandb."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source

PACKS = ("notebooks", "ml_training", "ml_config", "dvc", "mlflow", "wandb")


def _notebook(cells: list[tuple[str, str]], language: str = "python") -> str:
    """A notebook as Jupyter writes it: one JSON string per source line, outputs beside the code."""
    out = []
    for kind, source in cells:
        cell: dict[str, Any] = {
            "cell_type": kind,
            "metadata": {},
            "source": source.splitlines(keepends=True),
        }
        if kind == "code":
            cell["outputs"] = [
                {
                    "output_type": "stream",
                    "name": "stdout",
                    "text": ["from src.secret import leak\n", "loaded data/out.parquet\n"],
                }
            ]
            cell["execution_count"] = 1
        out.append(cell)
    meta = {"kernelspec": {"language": language, "name": language}}
    return json.dumps(
        {"cells": out, "metadata": meta, "nbformat": 4, "nbformat_minor": 5}, indent=1
    )


REPO: dict[str, str] = {
    "requirements.txt": "torch>=2.2\nscikit-learn\nhydra-core==1.3.2\nmlflow>=2.9\nwandb\npandas\n",
    "README.md": "# churn\n",
    # -- code ------------------------------------------------------------------------------
    "src/__init__.py": "",
    "src/models/__init__.py": "from .net import ChurnNet\n",
    "src/models/net.py": "import torch\nfrom torch import nn\n\n\nclass ChurnNet(nn.Module):\n    def forward(self, x):\n        return x\n\n\nclass Helper:\n    pass\n",
    "src/secret.py": "KEY = 1\n",
    "src/data/__init__.py": "",
    "src/data/loader.py": "import pandas as pd\n\n\ndef load(path):\n    return pd.read_parquet(path)\n",
    "src/engine.py": "def train_one_epoch(model, loader, optimizer):\n    for x, y in loader:\n        loss = model(x).sum()\n        loss.backward()\n        optimizer.step()\n",
    "prepare.py": (
        "import argparse\nimport pandas as pd\nfrom sklearn.model_selection import train_test_split\n\n"
        "def main():\n    parser = argparse.ArgumentParser()\n    parser.add_argument('--seed', type=int, default=0)\n"
        "    df = pd.read_csv('data/raw/churn.csv')\n    train, test = train_test_split(df)\n"
        "    train.to_parquet('data/processed/train.parquet')\n    test.to_parquet('data/processed/test.parquet')\n\n"
        "if __name__ == '__main__':\n    main()\n"
    ),
    "train.py": (
        "import hydra\nimport mlflow\nimport torch\nimport wandb\nfrom omegaconf import DictConfig\n\n"
        "from src.data.loader import load\nfrom src.engine import train_one_epoch\nfrom src.models import ChurnNet\n\n\n"
        '@hydra.main(config_path="conf", config_name="config", version_base=None)\n'
        "def main(cfg: DictConfig) -> None:\n"
        '    wandb.init(project="churn", entity="acme")\n'
        '    mlflow.set_experiment("churn-baseline")\n'
        '    data = load("data/processed/train.parquet")\n'
        "    model = ChurnNet()\n"
        "    optimizer = hydra.utils.instantiate(cfg.optim, params=model.parameters())\n"
        "    for epoch in range(cfg.epochs):\n        train_one_epoch(model, data, optimizer)\n"
        '    torch.save(model.state_dict(), "models/churn.pt")\n'
        '    mlflow.pytorch.log_model(model, "model", registered_model_name="churn")\n'
        '    artifact = wandb.Artifact("churn-model", type="model")\n\n\n'
        'if __name__ == "__main__":\n    main()\n'
    ),
    "evaluate.py": (
        "import argparse\nimport json\nimport torch\nfrom sklearn.metrics import accuracy_score\n\nfrom src.models.net import ChurnNet\n\n"
        "parser = argparse.ArgumentParser()\nparser.add_argument('-c', '--checkpoint', default='models/churn.pt')\nargs = parser.parse_args()\n"
        "model = ChurnNet()\nmodel.load_state_dict(torch.load('models/churn.pt'))\nmodel.eval()\n"
        "with torch.no_grad():\n    score = accuracy_score([1], [1])\njson.dump({'acc': score}, open('metrics.json', 'w'))\n"
    ),
    "export.py": (
        "import torch\n\nfrom src.models.net import ChurnNet\n\n\ndef main():\n    model = ChurnNet()\n"
        "    model.load_state_dict(torch.load('models/churn.pt'))\n"
        "    torch.onnx.export(model, torch.zeros(1, 8), 'models/churn.onnx')\n\n\nif __name__ == '__main__':\n    main()\n"
    ),
    "serve.py": (
        "import mlflow\nimport onnxruntime\nfrom fastapi import FastAPI\n\napp = FastAPI()\n"
        "session = onnxruntime.InferenceSession('models/churn.onnx')\nfallback = mlflow.pyfunc.load_model('models:/churn/Production')\n\n\n"
        "@app.post('/predict')\ndef predict(body: dict):\n    return session.run(None, body)\n"
    ),
    "demo.py": (
        "import gradio as gr\nfrom transformers import AutoTokenizer\n\n"
        "tokenizer = AutoTokenizer.from_pretrained('acme/churn-bert')\n\n\ndef reply(text):\n    return text\n\n\n"
        "demo = gr.Interface(fn=reply, inputs='text', outputs='text')\ndemo.launch()\n"
    ),
    "tests/test_net.py": "import torch\n\nfrom src.models.net import ChurnNet\n\n\ndef test_fit():\n    ChurnNet().fit(1)\n    torch.save({}, 'tmp/test.pt')\n",
    # -- config ----------------------------------------------------------------------------
    "conf/config.yaml": "defaults:\n  - model: small\n  - optim: adamw\n  - _self_\n\nepochs: 3\ncheckpoint: models/churn.pt\ntrain_data: data/processed/train.parquet\n",
    "conf/model/small.yaml": "_target_: src.models.net.ChurnNet\nhidden: 32\n",
    "conf/optim/adamw.yaml": "_target_: torch.optim.AdamW\nlr: 0.001\n",
    "conf/experiment/big.yaml": "# @package _global_\ndefaults:\n  - override /model: small\n\nepochs: 30\nnotes:\n  - model: missing\n  - small\n",
    "sweep.yaml": "program: train.py\nmethod: bayes\nparameters:\n  optim.lr:\n    min: 0.0001\n    max: 0.1\n",
    # -- pipeline --------------------------------------------------------------------------
    "dvc.yaml": (
        "stages:\n"
        "  prepare:\n    cmd: python prepare.py --seed 0\n    deps:\n      - prepare.py\n      - data/raw/churn.csv\n    outs:\n      - data/processed\n"
        "  train:\n    cmd: python train.py epochs=${train.epochs}\n    deps:\n      - train.py\n      - src\n      - data/processed/train.parquet\n"
        "    params:\n      - train.epochs\n      - conf/optim/adamw.yaml:\n          - lr\n    outs:\n      - models/churn.pt\n"
        "  evaluate:\n    cmd: python -m evaluate\n    deps:\n      - models/churn.pt\n      - data/processed/test.parquet\n"
        "    metrics:\n      - metrics.json:\n          cache: false\n"
    ),
    "params.yaml": "train:\n  epochs: 3\n",
    "data/raw/churn.csv.dvc": "outs:\n- md5: 0f1e2d\n  size: 1024\n  path: churn.csv\n",
    ".dvc/config": "[core]\n    remote = storage\n['remote \"storage\"']\n    url = s3://user:pw@acme-ml/dvcstore\n",
    ".dvcignore": "",
    "MLproject": 'name: churn\nentry_points:\n  main:\n    parameters:\n      epochs: {type: int, default: 3}\n    command: "python train.py epochs={epochs}"\n',
    # -- notebooks -------------------------------------------------------------------------
    "notebooks/explore.ipynb": _notebook(
        [
            ("markdown", "# Explore\nimport src.engine\n"),
            (
                "code",
                "import pandas as pd\nfrom src.data import loader\nfrom src.models.net import ChurnNet\n",
            ),
            ("code", "%run ./setup.ipynb\n!python ../prepare.py --seed 1\n"),
        ]
    ),
    "notebooks/setup.ipynb": _notebook([("code", "import os\n")]),
    "notebooks/notes.ipynb": _notebook([("markdown", "Only prose.\n")]),
    "notebooks/.ipynb_checkpoints/explore-checkpoint.ipynb": _notebook([("code", "import os\n")]),
    # -- run output that must not be counted -----------------------------------------------
    "models/churn.pt": "weights",
    "data/raw/churn.csv": "id,churned\n1,0\n",
    "data/processed/train.parquet": "PAR1",
    "wandb/run-1/files/config.yaml": "_target_: src.models.net.ChurnNet\n",
    "mlruns/0/meta.yaml": "name: Default\n",
    "outputs/2024-01-01/.hydra/config.yaml": "epochs: 3\n",
    "lightning_logs/version_0/hparams.yaml": "lr: 0.1\n",
    "dvc.lock": "schema: '2.0'\n",
}

PLAIN: dict[str, str] = {
    "pyproject.toml": '[project]\nname = "shop"\ndependencies = ["requests>=2", "torchmetrics-free-name"]\n',
    "shop/__init__.py": "",
    "shop/main.py": "import requests\n\n\ndef fit(x):\n    return x\n\n\nif __name__ == '__main__':\n    model.fit(1)\n",
    "configs/app.yaml": "name: shop\ndefaults:\n  - base\n",
    "configs/base.yaml": "name: base\n",
}


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str, str | None]]:
    return {(x["value"], x["path"], x["role"]) for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], list[Any]]:
    return {(r[0], r[1]): r for r in result["references"]}


def _survey(tmp_path: Path, files: dict[str, str], **extra: str) -> dict[str, Any]:
    return survey_source("s", _tree_of(tmp_path / "repo", {**files, **extra}))


# -- every pack ----------------------------------------------------------------------------


def test_the_packs_load_with_a_guide_and_typed_triggers() -> None:
    packs = ecosystems()
    for name in PACKS:
        pack = packs[name]
        assert pack.name == name and not pack.always
        assert pack.markers or pack.evidence, name
        assert pack.guide is not None
        assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 40
        assert all(rule.trigger and rule.trigger_kind for rule in pack.entries), name
        assert ".py" not in pack.languages, "the python pack owns .py"
    assert packs["ml_training"].requires == ["python"]
    assert set(packs["dvc"].requires) == {"python"}


def test_a_plain_python_project_switches_none_of_them_on(tmp_path: Path) -> None:
    result = _survey(tmp_path, PLAIN)
    assert not _names(result) & set(PACKS)
    # `model.fit(` in a runnable file is not a stage when the stack is absent, and a config
    # folder alone does not make a Hydra project.
    assert not [e for e in result["entry_points"] if e["what"].startswith("ml-")]
    assert not [r for r in result["references"] if r[0].startswith("configs/")]
    assert result["ignored"] == []


def test_presence_follows_the_dependency_not_a_similar_name(tmp_path: Path) -> None:
    packs = ecosystems()

    def on(name: str, files: dict[str, str]) -> bool:
        return packs[name].present(list(files), lambda path: files[path])

    assert on("ml_training", {"requirements.txt": "numpy\ntorch==2.3.0\n"})
    assert on(
        "ml_training", {"pyproject.toml": '[project]\ndependencies = ["scikit-learn>=1.4"]\n'}
    )
    assert on(
        "ml_training", {"pyproject.toml": '[tool.poetry.dependencies]\ntransformers = "^4.40"\n'}
    )
    assert on("ml_training", {"environment.yml": "dependencies:\n  - pytorch=2.2\n"})
    assert on("ml_training", {"train_gan.py": "import os\nimport torch\n"})  # no manifest at all
    assert not on(
        "ml_training", {"requirements.txt": "torchmetrics-lite-fake\n# torch\nkeras-tuner\n"}
    )
    assert not on("ml_training", {"train_dogs.py": "import os\n", "util.py": "import torch\n"})
    assert on("mlflow", {"requirements.txt": "mlflow-skinny>=2\n"}) and on(
        "mlflow", {"MLproject": "name: x\n"}
    )
    assert not on("mlflow", {"requirements.txt": "mlflow-extras-fake\n"})
    assert on("wandb", {"requirements.txt": "wandb==0.17\n"}) and not on(
        "wandb", {"requirements.txt": "wandbox\n"}
    )
    # ml_config needs both: a config folder and something that reads it.
    assert on("ml_config", {"conf/config.yaml": "a: 1\n", "requirements.txt": "hydra-core\n"})
    assert not on("ml_config", {"conf/config.yaml": "a: 1\n", "requirements.txt": "flask\n"})
    assert not on("ml_config", {"requirements.txt": "hydra-core\n"})
    assert (
        on("dvc", {"dvc.yaml": ""})
        and on("dvc", {"data/raw.csv.dvc": ""})
        and not on("dvc", {"a.yaml": ""})
    )
    assert on("notebooks", {"a/b.ipynb": ""}) and not on("notebooks", {"a/b.py": ""})


def test_the_whole_repository_switches_every_pack_on_and_ignores_run_output(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO)
    assert set(PACKS) <= _names(result)
    ignored = {(d["path"], d["rule"]) for d in result["ignored"]}
    assert {("*.pt", "ml_training pack"), ("*.parquet", "ml_training pack"), ("data/raw", "ml_training pack"),
            ("wandb", "ml_training pack"), ("mlruns", "ml_training pack"), ("lightning_logs", "ml_training pack"),
            ("dvc.lock", "dvc pack"), (".ipynb_checkpoints", "notebooks pack")} <= ignored  # fmt: skip
    assert "outputs" in {
        path for path, _ in ignored
    }  # Hydra writes it: ml_config and ml_training both name it
    kept = set(result["files"])
    assert "src/data/loader.py" in kept, "a package named data is code, not data"
    assert not {
        p for p in kept if p.startswith(("wandb/", "mlruns/", "outputs/", "models/", "data/raw/"))
    }
    languages = {row["language"]: row["role"] for row in result["languages"]}
    assert languages["jupyter-notebook"] == "code" and languages["dvc-pipeline"] == "config"
    assert languages["mlflow-project"] == "config"
    # None of these packs adds a unit: the python pack's project is the one entity.
    assert [u["kind"] for u in result["units"]] == ["python-project"]


# -- ml_training ---------------------------------------------------------------------------


def test_each_stage_script_is_one_typed_entry(tmp_path: Path) -> None:
    entries = _entries(_survey(tmp_path, REPO))
    expected = {
        ("ml-prepare", "prepare.py"): "pipeline",
        ("ml-train", "train.py"): "pipeline",
        ("ml-evaluate", "evaluate.py"): "pipeline",
        ("ml-export", "export.py"): "pipeline",
        ("ml-serve", "serve.py"): "request",
        ("ml-demo", "demo.py"): "person",
    }
    for key, kind in expected.items():
        assert entries[key]["trigger_kind"] == kind and entries[key]["trigger"], key
    stages = {key for key in entries if key[0].startswith("ml-") and key[0] != "ml-sweep"}
    assert stages == set(expected), "one stage per script, and none for helpers or tests"
    # prepare.py: read_csv is not evidence, train_test_split and two to_parquet calls are.
    assert (
        entries[("ml-prepare", "prepare.py")]["line"] == 9
        and entries[("ml-prepare", "prepare.py")]["count"] == 3
    )
    # evaluate.py has no guard: stage code at the top level of the file makes it runnable.
    assert entries[("ml-evaluate", "evaluate.py")]["line"] == 15


def test_stage_rules_on_single_files(tmp_path: Path) -> None:
    guard = "\nif __name__ == '__main__':\n    main()\n"
    entries = _entries(_survey(tmp_path, {
        "requirements.txt": "torch\n",
        "fit_scaler.py": "def main():\n    scaler.fit(x)\n    df.to_csv('data/out.csv')\n" + guard,
        "loop.py": "def main():\n    for b in dl:\n        loss.backward()\n        optimizer.step()\n    trainer.test(model)\n" + guard,
        "predict.py": "def main():\n    model.eval()\n    with torch.no_grad():\n        model(x)\n" + guard,
        "score_model.py": "def main():\n    out = model.predict(x)\n" + guard,
        "lib/blocks.py": "def step(loss, optimizer):\n    loss.backward()\n    optimizer.step()\n",
        "handler.py": "from ts.torch_handler.base_handler import BaseHandler\n\n\nclass ChurnHandler(BaseHandler):\n    pass\n",
        "app.py": "import streamlit as st\n\nst.title('demo')\n",
        "api.py": "from flask import Flask\n\napp = Flask(__name__)\n\n\n@app.route('/health')\ndef health():\n    return 'ok'\n",
    }))  # fmt: skip
    found = {key for key in entries if key[0].startswith("ml-")}
    assert found == {
        ("ml-prepare", "fit_scaler.py"),  # a scaler's fit is preparation, not training
        ("ml-train", "loop.py"),  # trains and tests: reported once, as training
        ("ml-inference", "predict.py"),
        ("ml-evaluate", "score_model.py"),  # the same evidence under an evaluation name
        ("ml-serve", "handler.py"),  # a TorchServe handler needs no guard
        ("ml-demo", "app.py"),
    }  # lib/blocks.py cannot be run; api.py serves no model
    assert (
        entries[("ml-train", "loop.py")]["count"] == 2
        and entries[("ml-train", "loop.py")]["line"] == 3
    )


def test_artifacts_datasets_and_models_are_literals_with_a_role(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO)
    artifacts = _literals(result, "ml-artifact")
    assert ("models/churn.pt", "train.py", "producer") in artifacts
    assert ("models/churn.pt", "evaluate.py", "consumer") in artifacts
    assert ("models/churn.pt", "export.py", "consumer") in artifacts
    assert ("models/churn.onnx", "export.py", "producer") in artifacts
    assert ("models/churn.onnx", "serve.py", "consumer") in artifacts
    assert ("models/churn.pt", "evaluate.py", None) in artifacts, "an argparse default has no role"
    assert not {a for a in artifacts if a[1].startswith("tests/") or a[0].startswith("models:/")}
    # The specific row and the general row see the same string on one line: it is listed once.
    rows = [x for x in result["literals"] if x["kind"] == "ml-artifact" and x["path"] == "train.py"]
    assert len(rows) == 1 and rows[0]["line"] == 21
    datasets = _literals(result, "ml-dataset")
    assert ("data/raw/churn.csv", "prepare.py", "consumer") in datasets
    assert ("data/processed/train.parquet", "prepare.py", "producer") in datasets
    assert ("data/processed/train.parquet", "train.py", None) in datasets
    assert _literals(result, "ml-model") == {("acme/churn-bert", "demo.py", "consumer")}
    assert _literals(result, "ml-cli-arg") == {
        ("--seed", "prepare.py", None),
        ("--checkpoint", "evaluate.py", None),
    }
    classes = [x for x in result["literals"] if x["kind"] == "ml-model-class"]
    assert [(x["value"], x["path"], x["detail"]) for x in classes] == [
        ("ChurnNet", "src/models/net.py", {"base": "nn.Module"})
    ]
    # Model classes are not declarations: the import stays an exact reference, counted once.
    assert _refs(result)[("evaluate.py", "src/models/net.py")][3:] == ["path", 1]


# -- ml_config -----------------------------------------------------------------------------


def test_hydra_composition_targets_and_config_files_are_references(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO, **{
        "tools/report.py": "import json\nfrom omegaconf import OmegaConf\n\ncfg = OmegaConf.load('conf/optim/adamw.yaml')\nextra = json.load(open('settings.json'))\nmissing = open('nowhere.yaml')\n",
        "tools/settings.json": "{}\n",
    })  # fmt: skip
    refs = _refs(result)
    assert refs[("train.py", "conf/config.yaml")][2:4] == [12, "path"]
    assert ("conf/config.yaml", "conf/model/small.yaml") in refs and (
        "conf/config.yaml",
        "conf/optim/adamw.yaml",
    ) in refs
    assert ("conf/experiment/big.yaml", "conf/model/small.yaml") in refs, (
        "`override /model` starts at the config root"
    )
    assert refs[("conf/model/small.yaml", "src/models/net.py")][3] == "path"
    assert ("tools/report.py", "conf/optim/adamw.yaml") in refs and (
        "tools/report.py",
        "tools/settings.json",
    ) in refs
    config_refs = {key for key in refs if key[0].startswith("conf/")}
    assert len(config_refs) == 4, (
        "list items outside `defaults:` and outside targets are not references"
    )
    assert _literals(result, "ml-hydra-target") == {
        ("src.models.net.ChurnNet", "conf/model/small.yaml", None),
        ("torch.optim.AdamW", "conf/optim/adamw.yaml", None),
    }
    keyed = {
        (x["kind"], x["value"], x["detail"].get("key"))
        for x in result["literals"]
        if x["path"] == "conf/config.yaml"
    }
    assert keyed == {
        ("ml-artifact", "models/churn.pt", "checkpoint"),
        ("ml-dataset", "data/processed/train.parquet", "train_data"),
    }
    entry = _entries(result)[("cli", "train.py")]
    assert entry["line"] == 12 and entry["trigger_kind"] == "person" and "Hydra" in entry["trigger"]


# -- dvc -----------------------------------------------------------------------------------


def test_dvc_stages_form_a_graph_through_the_files_they_share(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO)
    stages = {r["name"]: r for r in result["runtime"] if r["kind"] == "dvc-stage"}
    assert list(stages) == ["prepare", "train", "evaluate"]
    assert stages["train"]["detail"] == {
        "cmd": ["python train.py epochs=${train.epochs}"],
        "deps": ["train.py", "src", "data/processed/train.parquet"],
        "outs": ["models/churn.pt"],
        "params": ["train.epochs", "conf/optim/adamw.yaml:lr"],
    }
    assert (
        stages["evaluate"]["detail"]["outs"] == ["metrics.json"]
        and stages["evaluate"]["line"] == 21
    )
    graph = {
        (d["unit"], d["on"], d["kind"], d["detail"])
        for d in result["dependencies"]
        if d["kind"].startswith("dvc-")
    }
    assert graph == {
        (
            "prepare",
            "data/raw/churn.csv",
            "dvc-data",
            "data/raw/churn.csv",
        ),  # the pointer file's data
        (
            "train",
            "prepare",
            "dvc-stage",
            "data/processed/train.parquet",
        ),  # a file inside the out folder
        ("evaluate", "train", "dvc-stage", "models/churn.pt"),
        ("evaluate", "prepare", "dvc-stage", "data/processed/test.parquet"),
    }
    entry = _entries(result)[("task-pipeline", "dvc.yaml")]
    assert (entry["name"], entry["count"], entry["trigger_kind"]) == (
        "prepare, train, evaluate",
        3,
        "pipeline",
    )
    remote = next(r for r in result["runtime"] if r["kind"] == "dvc-remote")
    assert remote["name"] == "storage" and remote["detail"] == {
        "url": "s3://acme-ml/dvcstore",
        "scheme": "s3",
    }


def test_dvc_references_and_literals(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO)
    refs = _refs(result)
    assert refs[("dvc.yaml", "prepare.py")][4] == 2, "named by the cmd and by a dep"
    assert ("dvc.yaml", "train.py") in refs and (
        "dvc.yaml",
        "evaluate.py",
    ) in refs  # `python -m evaluate`
    assert ("dvc.yaml", "params.yaml") in refs and ("dvc.yaml", "conf/optim/adamw.yaml") in refs
    assert ("dvc.yaml", "src/engine.py") in refs and (
        "dvc.yaml",
        "src/models/net.py",
    ) in refs  # the `src` folder dep
    outs = _literals(result, "dvc-out")
    assert outs == {
        ("data/processed", "dvc.yaml", "producer"), ("models/churn.pt", "dvc.yaml", "producer"),
        ("metrics.json", "dvc.yaml", "producer"), ("data/raw/churn.csv", "data/raw/churn.csv.dvc", "producer"),
    }  # fmt: skip
    deps = {value for value, _, _ in _literals(result, "dvc-dep")}
    assert deps == {
        "data/raw/churn.csv",
        "data/processed/train.parquet",
        "models/churn.pt",
        "data/processed/test.parquet",
    }
    assert {value for value, path, _ in _literals(result, "config-key") if path == "dvc.yaml"} == {
        "train.epochs",
        "conf/optim/adamw.yaml:lr",
    }


def test_dvc_wdir_foreach_and_a_second_pipeline(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "dvc.yaml": "stages:\n  fetch:\n    cmd: bash get.sh && python tools/unpack.py\n    outs:\n      - path: raw\n        persist: true\n",
        "get.sh": "curl -O x\n",
        "tools/unpack.py": "print(1)\n",
        "nlp/dvc.yaml": (
            "stages:\n  clean:\n    foreach: [en, de]\n    do:\n      wdir: steps\n      cmd: python clean.py ${item}\n"
            "      deps:\n        - clean.py\n        - ../../raw\n      outs:\n        - ../clean_${item}\n"
        ),
        "nlp/steps/clean.py": "print(1)\n",
    })  # fmt: skip
    assert "python" in _names(result) and "ml_training" not in _names(result)
    stages = {r["name"]: r["detail"] for r in result["runtime"] if r["kind"] == "dvc-stage"}
    assert stages["fetch"]["cmd"] == ["bash get.sh && python tools/unpack.py"] and stages["fetch"][
        "outs"
    ] == ["raw"]
    assert stages["nlp:clean"]["deps"] == ["nlp/steps/clean.py", "raw"] and stages["nlp:clean"][
        "outs"
    ] == ["nlp/clean_${item}"]
    assert [(d["unit"], d["on"]) for d in result["dependencies"] if d["kind"] == "dvc-stage"] == [
        ("nlp:clean", "fetch")
    ]
    refs = _refs(result)
    assert {
        ("dvc.yaml", "get.sh"),
        ("dvc.yaml", "tools/unpack.py"),
        ("nlp/dvc.yaml", "nlp/steps/clean.py"),
    } <= set(refs)


# -- mlflow and wandb ----------------------------------------------------------------------


def test_tracking_names_are_literals_and_the_registry_has_two_ends(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO)
    assert _literals(result, "mlflow-experiment") == {("churn-baseline", "train.py", None)}
    assert _literals(result, "mlflow-model") == {
        ("churn", "train.py", "producer"),
        ("churn", "serve.py", "consumer"),
    }
    read = next(
        x for x in result["literals"] if x["kind"] == "mlflow-model" and x["role"] == "consumer"
    )
    assert read["detail"] == {"version": "Production"}
    assert _literals(result, "wandb-project") == {("churn", "train.py", None)}
    assert _literals(result, "wandb-entity") == {("acme", "train.py", None)}
    artifact = next(x for x in result["literals"] if x["kind"] == "wandb-artifact")
    assert (artifact["value"], artifact["role"], artifact["detail"]) == (
        "churn-model",
        "producer",
        {"type": "model"},
    )
    entries = _entries(result)
    assert entries[("task-pipeline", "MLproject")]["trigger_kind"] == "pipeline"
    assert _refs(result)[("MLproject", "train.py")][2] == 6
    sweep = entries[("ml-sweep", "sweep.yaml")]
    assert sweep["name"] == "train.py" and sweep["trigger_kind"] == "pipeline"
    # Tracking calls are not entries.
    assert not [key for key in entries if key[0].startswith(("mlflow", "wandb"))]


# -- notebooks -----------------------------------------------------------------------------


def test_notebooks_are_person_entries_counted_by_code_cells(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO)
    notebooks = {e["path"]: e for e in result["entry_points"] if e["what"] == "notebook"}
    assert set(notebooks) == {"notebooks/explore.ipynb", "notebooks/setup.ipynb"}, (
        "prose and checkpoints are not entries"
    )
    assert notebooks["notebooks/explore.ipynb"]["count"] == 2
    assert all(e["trigger_kind"] == "person" for e in notebooks.values())


def test_notebook_references_come_from_code_cells_only(tmp_path: Path) -> None:
    result = _survey(tmp_path, REPO)
    refs = {key for key in _refs(result) if key[0].endswith(".ipynb")}
    assert refs == {
        ("notebooks/explore.ipynb", "src/data/loader.py"),
        ("notebooks/explore.ipynb", "src/models/net.py"),
        ("notebooks/explore.ipynb", "notebooks/setup.ipynb"),  # %run ./setup.ipynb
        ("notebooks/explore.ipynb", "prepare.py"),  # !python ../prepare.py
    }  # not src/engine.py (a markdown cell) and not src/secret.py (a stored output)
    assert all(_refs(result)[key][3] == "path" for key in refs)
    # Nothing from a notebook's cells or outputs is a literal.
    assert not [x for x in result["literals"] if x["path"].endswith(".ipynb")]


def test_notebook_shapes_one_string_sources_other_kernels_and_folders(tmp_path: Path) -> None:
    one_string = json.dumps(
        {
            "cells": [
                {
                    "cell_type": "code",
                    "source": "import os\nimport lib.plots\nfrom lib import stats\n",
                    "outputs": [],
                }
            ],
            "metadata": {},
            "nbformat": 4,
        }
    )
    many = {
        f"reports/r{n}.ipynb": _notebook([("code", "x = 1\n"), ("code", "y = 2\n")])
        for n in range(7)
    }
    result = _survey(tmp_path, {
        "analysis/a.ipynb": one_string,
        "analysis/r.ipynb": _notebook([("code", "import lib.plots\n")], language="R"),
        "analysis/broken.ipynb": "{not json",
        "lib/plots.py": "x = 1\n",  # no __init__.py: only the path from the working directory finds it
        "lib/stats.py": "y = 2\n",
        **many,
    })  # fmt: skip
    assert "notebooks" in _names(result)
    refs = {key for key in _refs(result) if key[0].endswith(".ipynb")}
    assert refs == {("analysis/a.ipynb", "lib/plots.py"), ("analysis/a.ipynb", "lib/stats.py")}
    entries = [e for e in result["entry_points"] if e["what"] == "notebook"]
    assert {e["path"] for e in entries if e["path"].startswith("analysis/")} == {
        "analysis/a.ipynb",
        "analysis/r.ipynb",
    }
    folded = next(e for e in entries if e["path"].startswith("reports/"))
    assert folded["name"] == "7 files in reports" and folded["count"] == 14
