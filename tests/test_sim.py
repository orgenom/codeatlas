"""Simulated traffic: the profile written from the atlas, the simulator, and switching modes."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import pytest

from codeatlas.cli import main
from codeatlas.live.serve import change, make_hub, wants_hub
from codeatlas.live.sim import SimProfile, Simulator, load_profile, profile_from_atlas, sim_path

REPO = Path(__file__).resolve().parent.parent
TINY = REPO / "examples" / "tiny" / "tiny.atlas.json"


@pytest.fixture
def atlas() -> dict[str, Any]:
    return json.loads(TINY.read_text(encoding="utf-8"))


@pytest.fixture
def copy(tmp_path: Path) -> Path:
    target = tmp_path / "tiny.atlas.json"
    target.write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    return target


def test_the_first_profile_follows_the_stories(atlas: dict[str, Any]) -> None:
    profile = profile_from_atlas(atlas)
    # The story's usual branch runs most, its other branch less, and a developer's flow not at all.
    assert profile.flows["add-todo"]["share"] == 3.0
    assert 0 < profile.flows["add-todo-rejected"]["share"] < 1
    assert profile.flows["contract-change"]["share"] == 0
    # Steps take a typical time for their kind: an outside service is slow, a way in is quick.
    assert profile.stations["todo/mail"]["ms"] >= 150
    assert profile.stations["todo/server/http"]["ms"] < 10 or "hot spot" in str(
        profile.stations["todo/server/http"].get("why")
    )
    assert profile.stores["todo/db"]["limit"] == 50e9
    hot = [s for s in profile.stations.values() if "hot spot" in str(s.get("why"))]
    assert len(hot) == 2
    assert not [
        s for s in profile_from_atlas(atlas, hot_spots=False).stations.values() if "why" in s
    ]


def test_a_profile_round_trips_and_refuses_bad_numbers(
    tmp_path: Path, atlas: dict[str, Any]
) -> None:
    profile = profile_from_atlas(atlas, seed=4)
    path = tmp_path / "x.sim.json"
    from codeatlas.live.sim import save_profile

    save_profile(profile, path)
    again = load_profile(path)
    assert again.to_dict() == profile.to_dict()
    with pytest.raises(ValueError):
        again.tune({"load": -1})
    again.tune({"flows": {"add-todo": {"share": 1}}, "spikes": {"every": 0}})
    assert again.flows["add-todo"]["share"] == 1 and again.flows["add-todo"]["why"]
    assert again.spikes["every"] == 0 and again.spikes["factor"] == 4.0
    assert sim_path(Path("a/b.atlas.json")) == Path("a/b.sim.json")


def test_load_follows_the_profile_and_spikes(atlas: dict[str, Any]) -> None:
    profile = profile_from_atlas(atlas, load=10, seed=1)
    profile.wave = {"period": 0, "depth": 0}
    profile.spikes = {"every": 0, "length": 0, "factor": 5}
    sim = Simulator(atlas, profile)
    now = time.time()
    quiet = sum(e.kind == "span" and e.parent_id is None for e in sim.tick(now, now + 30))
    assert 200 < quiet < 400  # about 10 a second, Poisson
    sim.tune({"spike_now": 60})
    assert sim.load_at(time.time()) == pytest.approx(50)
    sim.tune({"spike_now": 0, "load": 0})
    assert not [e for e in sim.tick(now, now + 30) if e.kind == "span"]
    sim.tune({"load": 10, "flows": {"add-todo": {"share": 0}, "add-todo-rejected": {"share": 0}}})
    assert not [e for e in sim.tick(now, now + 5) if e.kind == "span"]


def test_errors_and_latency_scale(atlas: dict[str, Any]) -> None:
    profile = profile_from_atlas(atlas, load=20, seed=2)
    profile.spikes["every"] = 0
    sim = Simulator(atlas, profile)
    now = time.time()
    sim.tune({"errors": 0})
    assert not [e for e in sim.tick(now, now + 20) if e.kind == "error"]
    sim.tune({"errors": 20})
    assert [e for e in sim.tick(now, now + 20) if e.kind == "error"]
    sim.tune({"errors": 0, "latency": 1})
    base = [e.duration_ms or 0 for e in sim.tick(now, now + 20) if e.kind == "span"]
    sim.tune({"latency": 10})
    slow = [e.duration_ms or 0 for e in sim.tick(now, now + 20) if e.kind == "span"]
    assert sum(slow) / len(slow) > 5 * sum(base) / len(base)


def test_the_hub_keeps_real_and_simulated_apart(copy: Path) -> None:
    hub = make_hub(copy, sim=True, live=True, otlp_port=0)
    assert hub.modes() == ["live", "sim"] and hub.mode == "sim"
    sim = hub.simulator()
    real = next(a for a in hub.adapters if a.name == "otlp")
    now = time.time()
    hub._emit_from(sim, sim.traffic.tick(now - 5, now))  # type: ignore[union-attr]
    assert hub.ingestor.events > 0
    from codeatlas.live.events import Event

    span = Event(
        "span",
        now,
        "x",
        {"service.name": "server"},
        {"codeatlas.entity": "todo/server/api"},
        duration_ms=1,
    )
    before = hub.ingestor.events
    hub._emit_from(real, [span])
    assert hub.ingestor.events == before  # real data waits while the simulator shows
    state = hub.set_mode("live")
    assert state["mode"] == "live" and hub.ingestor.events == 0 and not state["entities"]
    hub._emit_from(real, [span])
    assert hub.ingestor.events == 1
    assert "sim" in hub.state()
    with pytest.raises(ValueError):
        hub.set_mode("nope")


def test_the_page_can_tune_and_keep_the_simulation(copy: Path) -> None:
    hub = make_hub(copy, sim=True)
    assert hub.modes() == ["sim"]
    status, data = change(hub, "tune", {"load": 12, "flows": {"add-todo": {"share": 2}}})
    assert status == 200 and data["load"] == 12 and data["flows"]["add-todo"]["share"] == 2
    assert change(hub, "tune", {"load": "lots"})[0] == 400
    assert change(hub, "mode", {"mode": "live"})[0] == 400
    status, data = change(hub, "save", {})
    assert status == 200 and data["saved"] == "tiny.sim.json"
    saved = load_profile(sim_path(copy))
    assert saved.load == 12 and saved.flows["add-todo"]["share"] == 2
    # Now that it is on disk, the viewer runs it without being asked, and starts on it.
    assert wants_hub(copy, live=False, sim=False, config=None)
    assert not wants_hub(copy, live=False, sim=False, config=None, profile=False)
    hub = make_hub(copy, otlp_port=0)
    assert hub.modes() == ["sim"] and hub.simulator().traffic.profile.load == 12  # type: ignore[union-attr]
    # With --live, real data comes first and the simulator waits beside it.
    hub = make_hub(copy, live=True, otlp_port=0)
    assert hub.modes() == ["live", "sim"] and hub.mode == "live"
    assert make_hub(copy, live=True, otlp_port=0, use_profile=False).modes() == ["live"]


def test_the_cli_writes_a_profile_once(copy: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["live", "sim", str(copy), "--write", "--load", "7"]) == 0
    assert "wrote" in capsys.readouterr().out
    assert load_profile(sim_path(copy)).load == 7
    assert main(["live", "sim", str(copy), "--write", "--load", "9"]) == 0
    assert "already there" in capsys.readouterr().out
    assert load_profile(sim_path(copy)).load == 7
    assert main(["live", "sim", str(copy), "--write", "--load", "9", "--force"]) == 0
    assert load_profile(sim_path(copy)).load == 9


def test_profile_from_a_dict_keeps_unknown_entities() -> None:
    profile = SimProfile.from_dict({"stations": {"a/b": {"ms": 3}}, "load": 2})
    assert profile.stations["a/b"]["ms"] == 3 and profile.load == 2


def test_viewer_server_routes_for_the_simulator(copy: Path) -> None:
    import threading
    import urllib.request

    from codeatlas.viewer import ViewOptions, make_server

    viewer = copy.parent / "dist"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    server, app = make_server(
        ViewOptions(atlas=copy, viewer_dir=viewer, open_browser=False, demo=True, otlp_port=0)
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"http://127.0.0.1:{server.server_address[1]}"
        config = json.loads(urllib.request.urlopen(f"{base}/api/config").read())
        assert config["live"]["tune"] == "/api/live/tune"

        def post(route: str, body: dict[str, Any], token: str | None) -> tuple[int, Any]:
            request = urllib.request.Request(
                f"{base}/api/live/{route}",
                data=json.dumps(body).encode(),
                headers={"Content-Type": "application/json", "X-CodeAtlas-Token": token or ""},
                method="POST",
            )
            try:
                with urllib.request.urlopen(request) as response:
                    return response.status, json.loads(response.read())
            except urllib.error.HTTPError as exc:
                return exc.code, json.loads(exc.read())

        assert post("tune", {"load": 3}, None)[0] == 403
        status, data = post("tune", {"load": 3}, app.token)
        assert status == 200 and data["load"] == 3
    finally:
        app.hub.stop()
        server.shutdown()
        server.server_close()


def test_assemble_keeps_the_simulation_in_step(copy: Path, atlas: dict[str, Any]) -> None:
    from codeatlas.live.sim import refresh_profile

    assert refresh_profile(copy, atlas)[0] == "wrote"
    profile = load_profile(sim_path(copy))
    profile.tune({"load": 33, "flows": {"add-todo": {"share": 9}}})
    from codeatlas.live.sim import save_profile

    save_profile(profile, sim_path(copy))
    assert refresh_profile(copy, atlas)[0].startswith("kept")
    # A flow goes, another comes: the tuning of the rest stays.
    changed = dict(atlas)
    changed["flows"] = [f for f in atlas["flows"] if f["id"] != "add-todo-rejected"] + [
        {
            "id": "list",
            "name": "List",
            "trigger": "GET /todos",
            "steps": [{"at": "todo/server/http"}],
        }
    ]
    assert refresh_profile(copy, changed)[0] == "updated"
    again = load_profile(sim_path(copy))
    assert again.load == 33 and again.flows["add-todo"]["share"] == 9
    assert "list" in again.flows and "add-todo-rejected" not in again.flows


def test_simulated_calls_say_how_much_they_carry() -> None:
    atlas = json.loads((Path(__file__).parents[1] / "examples/tiny/tiny.atlas.json").read_text())
    profile = profile_from_atlas(atlas, seed=3)
    station = next(iter(profile.stations))
    profile.stations[station]["bytes"] = 1_000_000
    sim = Simulator(atlas, profile)
    sizes: dict[str, list[int]] = {}
    for i in range(200):
        for event in sim.request(1000.0 + i):
            if event.kind == "span":
                where = event.attrs.get("codeatlas.entity") or event.attrs["code.function.name"]
                sizes.setdefault(str(where), []).append(event.attrs["http.response.body.size"])
    assert sizes and all(v > 0 for values in sizes.values() for v in values)
    # A station's own figure wins over the guess from its kind.
    big = max(sizes.values(), key=lambda v: sum(v) / len(v))
    assert sum(big) / len(big) > 300_000
