"""The Arcadia link: a finished daily game is reported once to the hub, only for players who came from it."""

import os

import pytest
from fastapi.testclient import TestClient

from app import puzzle as pz
from app.arcadia import ArcadiaLink
from app.main import create_app
from tests.helpers import answer_id, play, today, wrong_ids

TOKEN = "payload.signature"


class Hub:
    """Stands in for Arcadia: records what it was sent."""

    def __init__(self, statuses=(200,)):
        self.calls = []
        self.statuses = list(statuses)

    def __call__(self, url, body, headers):
        self.calls.append((url, body, headers))
        return self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]


def make(tmp_path, hub, url="https://arcadia.example", key="k" * 30, delays=(0,)):
    link = ArcadiaLink(url, key, post=hub, background=False, delays=delays)
    db = os.environ.get("TEST_DATABASE_URL", f"sqlite:///{tmp_path}/a.db")
    app = create_app(db, static_dir=tmp_path / "x", photo_dir=tmp_path / "p", arcadia=link)
    return app


@pytest.fixture()
def hub():
    return Hub()


@pytest.fixture()
def app(tmp_path, hub):
    app = make(tmp_path, hub)
    with TestClient(app):
        yield app
    if str(app.state.Session.kw["bind"].url).startswith("postgresql"):
        from app.db import Base
        Base.metadata.drop_all(app.state.Session.kw["bind"])


def client(app, token=TOKEN):
    c = TestClient(app)
    if token:
        c.headers["X-Arcadia-Token"] = token
    return c


def finish(c, misses=1):
    for b in wrong_ids(c, misses):
        play(c, b)
    return play(c, answer_id(c)).json()


def test_a_win_is_reported_with_points_puzzle_and_day(app, hub):
    c = client(app)
    finish(c, misses=1)  # a win on guess 2 of 7
    ((url, body, headers),) = hub.calls
    assert url == "https://arcadia.example/api/partner/westerndle/score"
    assert headers == {"Authorization": f"Bearer {'k' * 30}"}
    assert body == {"token": TOKEN, "raw": 6, "playKey": pz.date_for_puzzle(today()).isoformat(), "details": {"puzzle": today(), "guesses": 2, "won": True}}


def test_a_loss_is_reported_as_zero(app, hub):
    c = client(app)
    for b in wrong_ids(c, 7):
        play(c, b)
    ((_, body, _),) = hub.calls
    assert body["raw"] == 0 and body["details"]["won"] is False


def test_nothing_is_sent_while_the_game_is_unfinished_or_without_a_token(app, hub):
    c = client(app)
    play(c, wrong_ids(c, 1)[0])
    assert hub.calls == []
    finish(client(app, token=None), misses=0)
    assert hub.calls == []


def test_the_report_endpoint_resends_a_finished_game_once(app, hub):
    c = client(app, token=None)
    finish(c, misses=2)  # played without a token, e.g. before the page was opened from Arcadia
    assert hub.calls == []
    c.headers["X-Arcadia-Token"] = TOKEN
    assert c.post("/api/arcadia/report", json={"puzzle": today()}).json() == {"queued": True}
    assert c.post("/api/arcadia/report", json={"puzzle": today()}).json() == {"queued": False}  # already delivered
    assert len(hub.calls) == 1 and hub.calls[0][1]["raw"] == 5


def test_the_report_endpoint_ignores_unfinished_games_other_days_and_strangers(app, hub):
    c = client(app)
    assert c.post("/api/arcadia/report", json={"puzzle": today()}).json() == {"queued": False}  # no game yet
    play(c, wrong_ids(c, 1)[0])
    assert c.post("/api/arcadia/report", json={"puzzle": today()}).json() == {"queued": False}  # still playing
    assert c.post("/api/arcadia/report", json={"puzzle": today() - 5}).json() == {"queued": False}
    other = client(app)  # a different guest has no game of its own to report
    assert other.post("/api/arcadia/report", json={"puzzle": today()}).json() == {"queued": False}
    assert hub.calls == []


def test_cross_site_report_requests_are_refused(app):
    c = client(app)
    assert c.post("/api/arcadia/report", json={"puzzle": today()}, headers={"Origin": "https://evil.example"}).status_code == 403


def test_a_failed_delivery_is_retried_then_stops(tmp_path):
    hub = Hub(statuses=(503, 503, 200))
    app = make(tmp_path, hub, delays=(0, 0, 0, 0))
    with TestClient(app):
        finish(client(app), misses=0)
    assert len(hub.calls) == 3


def test_a_refusal_is_not_retried(tmp_path):
    hub = Hub(statuses=(400,))
    app = make(tmp_path, hub, delays=(0, 0, 0))
    with TestClient(app):
        finish(client(app), misses=0)
    assert len(hub.calls) == 1


def test_a_network_error_never_breaks_the_game(tmp_path):
    def boom(url, body, headers):
        raise ConnectionError("down")

    link = ArcadiaLink("https://arcadia.example", "k" * 30, post=boom, background=False, delays=(0, 0))
    app = create_app(f"sqlite:///{tmp_path}/b.db", static_dir=tmp_path / "x", photo_dir=tmp_path / "p", arcadia=link)
    with TestClient(app):
        assert finish(client(app), misses=0)["status"] == "won"


@pytest.mark.parametrize("url,key", [(None, "k" * 30), ("https://arcadia.example", None), ("", ""), ("http://arcadia.example", "k" * 30), ("javascript:1", "k" * 30)])
def test_the_link_is_off_unless_configured_safely(tmp_path, url, key):
    hub = Hub()
    link = ArcadiaLink(url, key, post=hub, background=False)
    assert not link.enabled
    app = create_app(f"sqlite:///{tmp_path}/c.db", static_dir=tmp_path / "x", photo_dir=tmp_path / "p", arcadia=link)
    with TestClient(app):
        c = client(app)
        finish(c, misses=0)
        assert hub.calls == [] and c.get("/api/arcadia/config").json() == {"url": None}


def test_config_exposes_only_the_configured_address(app):
    assert client(app).get("/api/arcadia/config").json() == {"url": "https://arcadia.example"}


def test_local_http_is_allowed_for_development():
    assert ArcadiaLink("http://localhost:8000", "k" * 30).enabled
