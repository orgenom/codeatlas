# Field guide: Jupyter notebooks

Assumes nbformat 4 (`cells[].source`); nbformat 3 worksheets are read too. Written from knowledge of the format, not checked against current docs.

## What the files mean

- **An `.ipynb` is one JSON document**: markdown cells, code cells, and the stored output of the last run. Only code cell sources are evidence. Outputs are results (often large, sometimes private): the survey never reads them, and neither should a citation.
- **Counted as code, measured as JSON.** There is no notebook role, so the line count of a notebook is the length of its JSON, outputs included. Do not compare it with the line count of a module.
- **A notebook is a script with a person in the loop.** Each one with a code cell is an entry candidate (`notebook`, trigger kind `person`); `count` is its number of code cells. More than five in a folder fold into one line.

## Where execution starts

- At the top cell, when someone opens the file and runs it. Nothing in the repository starts a notebook unless a pipeline file calls `papermill`, `jupyter nbconvert --execute` or `jupytext` on it: look in `dvc.yaml`, a Makefile or CI for that, and then the trigger is the pipeline, not a person.
- Cells can be run out of order, and state lives in the kernel. The file's order is the intended order, not a guarantee.

## Links

- **Visible:** `import pkg.mod` and `from pkg import mod` in code cells resolve to in-repo modules through the python pack, and then by path from the notebook's folder upward (notebooks import by working directory, often after `sys.path.append("..")`). `%run other.ipynb`, `%run lib.py` and `!python script.py` are references to the file they run.
- **Invisible:** data read by path (`pd.read_csv("../data/x.csv")`) and models loaded by path are not collected from notebooks: no literals come from cells. Open the notebook when it matters which dataset or checkpoint it uses. Also invisible: `%load`, `importlib`, widgets, and anything a cell shells out to other than `python`.
- A notebook with a non-Python kernel (R, Julia) is listed as an entry; its imports are not resolved.

## Story skeleton

person opens notebook -> setup cell (imports of the project package, `%run setup`) -> load data or a checkpoint that a script produced -> explore / plot / evaluate -> sometimes write a figure, a table or a cleaned dataset back to disk.

## Traps

- Notebooks are usually consumers of the pipeline (analysis, figures, demos), not stages of it. Tag them `minor-entry` unless a pipeline runs them or the repository has no scripts at all.
- A notebook that was "promoted" to a script often still exists beside it with the same code. The script is the real stage.
- One entity per notebook is too many. Group by folder or purpose (exploration, reports, tutorials).
- `.ipynb_checkpoints/` are editor autosaves. They are ignored and reported.
- Paired `.py` files (jupytext) duplicate a notebook as plain code: map one of the two.
