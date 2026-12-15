"""The default stylesheet: how facts become looks when the agent says nothing.

An exploring agent states kinds, tags, origins and metrics. These rules turn
those into shapes, so an atlas looks right without a single visual decision,
and can be restyled later without exploring again.

Rules that read a metric or a technology are only added when something has
one, so the stylesheet never trips the validator on a thin atlas.
"""

from __future__ import annotations

from typing import Any

SIZED = ["repository", "package", "module"]
#: The tags the default stylesheet gives a meaning to.
TAGS = {
    "entry-point": "Work starts here. Drawn as a beacon, named at all times. Needs a flow. Set "
    "`attrs.trigger` to how work comes in (person, request, timer, event, pipeline, lifecycle, data): "
    "the circuit draws a button, a switch or a sensor by it.",
    "minor-entry": "Work can start here, and it is not worth a flow: an editor add-on, a "
    "prototype, a one-off script. Drawn as a small beacon. Needs a `when` note.",
    "standalone": "Linked to nothing on purpose. Needs a `why` note saying so.",
    "hub": "Many things route through it. Drawn as a hub.",
    "tests": "Test code. Drawn faint.",
    "tooling": "Build and developer tooling. Drawn striped.",
    "ci": "Continuous integration. Drawn striped.",
    # What a module is for. On the circuit layout each draws as its own part (viewer/src/circuit/role.ts).
    "role:ui": "A user interface: pages, screens, views. Drawn as a display module, a screen per child.",
    "role:config": "Settings, configuration, feature flags. Drawn as a row of DIP switches, one per setting.",
    "role:client": "A client, gateway or adapter to something outside. Drawn as an isolator, a beam per thing "
    "it talks to.",
    "role:schema": "Models, schemas, contracts, protocol definitions. Drawn as an array of passive parts.",
    "role:scheduler": "A loop, scheduler or queue consumer. Drawn as a relay that clicks per run.",
    "role:telemetry": "Logging, metrics, tracing, health. Drawn as a bar-graph meter.",
    "role:core": "The package a system is built around. Drawn as a carrier under a metal heat spreader, a gold pin "
    "per link and a bond via per part it holds.",
    "role:library": "Reusable code a system is built on. Drawn as a socketed memory package, a gold contact per part "
    "it offers.",
    "role:driver": "Code that drives a device or another system. Drawn as a power device on a finned metal tab that "
    "runs warmer the hotter it is, a leg per link it drives.",
    "role:storage": "Persistence: files, blobs, a local store. Drawn as a card socket with the card in it, a contact "
    "per part it keeps.",
    "role:tests": "Same as `tests`. Drawn as test probes, one per suite.",
    "role:tooling": "Same as `tooling`. Drawn as a debug pod.",
}


def _any(doc: dict[str, Any], kinds: list[str], has: str) -> bool:
    return any(e.get("kind") in kinds and e.get(has) for e in doc.get("entities", []))


def default_styles(doc: dict[str, Any]) -> list[dict[str, Any]]:
    """The default rules for a document, in cascade order."""
    rules: list[dict[str, Any]] = []
    if any(
        e.get("kind") in SIZED and "loc" in e.get("metrics", {}) for e in doc.get("entities", [])
    ):
        height = {"bind": "metrics.loc", "scale": "log", "range": [0.4, 8]}
        rules.append({"match": {"kind": SIZED}, "visual": {"params": {"height": height}}})
    if _any(doc, SIZED, "tech"):
        colour = {"bind": "tech.0", "scale": "categorical"}
        rules.append({"match": {"kind": SIZED}, "visual": {"params": {"color": colour}}})
    rules += [
        {"match": {"kind": ["package", "module", "symbol"], "tags": "hub"},
         "visual": {"shape": "hub"}},
        {"match": {"kind": ["package", "module", "symbol"], "tags": "entry-point"},
         "visual": {"shape": "beacon", "params": {"emphasis": 0.6, "label": "always"}}},
        {"match": {"kind": ["package", "module", "symbol"], "tags": "minor-entry"},
         "visual": {"shape": "beacon", "params": {"emphasis": 0.2, "opacity": 0.7}}},
        {"match": {"kind": "interface"}, "visual": {"params": {"emphasis": 0.6, "label": "always"}}},
        {"match": {"tags": "standalone"}, "visual": {"params": {"opacity": 0.6}}},
        {"match": {"origin": "generated"}, "visual": {"params": {"surface": "hologram"}}},
        {"match": {"origin": "vendored"}, "visual": {"params": {"opacity": 0.5}}},
        {"match": {"tags": "tests"}, "visual": {"params": {"opacity": 0.45}}},
        {"match": {"tags": ["tooling", "ci"]}, "visual": {"params": {"surface": "striped"}}},
        {"match": {"kind": "external_service"}, "visual": {"params": {"color": "muted"}}},
        {"applies_to": "relationships", "match": {"kind": "calls"},
         "visual": {"params": {"flow": "forward"}}},
        {"applies_to": "relationships", "match": {"kind": "notifies"},
         "visual": {"params": {"color": "accent-4", "flow": "forward"}}},
        {"applies_to": "relationships", "match": {"kind": ["reads", "writes"]},
         "visual": {"params": {"color": "accent-3", "flow": "forward"}}},
        {"applies_to": "relationships", "match": {"kind": ["publishes", "consumes", "generates"]},
         "visual": {"params": {"color": "accent-2", "lift": 2}}},
        {"applies_to": "groups", "match": {"kind": "layer"}, "visual": {"params": {"color": "muted"}}},
    ]  # fmt: skip
    return rules
