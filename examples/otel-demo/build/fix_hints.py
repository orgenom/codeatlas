"""`codeatlas live hints` read the attribute key "service.instance.id" as a service name. Drop those."""
import json

from lib import WORK

p = WORK / "fragments" / "90-system.runtime.json"
d = json.loads(p.read_text())
for e in d["entities"]:
    if e["runtime"].get("service") == "service.instance.id":
        del e["runtime"]["service"]
    if e["runtime"].get("loggers") == ["vcr"]:  # the test recorder's logger, not the agent's
        del e["runtime"]["loggers"]
d["entities"] = [e for e in d["entities"] if e["runtime"]]
p.write_text(json.dumps(d, indent=1) + "\n")
