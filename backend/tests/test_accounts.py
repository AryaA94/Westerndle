"""Accounts: sign-in, sessions, one scored game a day, sync, guest games, midnight, and the stats import.

Google itself is replaced by a fake verifier: the token "user:alice" signs in as alice.
"""

import os
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app import puzzle as pz
from app.db import GameRow, PlayRow, ScoreRow, UserRow
from app.main import DAILY_GUESSES, create_app
from tests.helpers import answer_id, play, today, win, wrong_ids


def fake_google(token):
    if token.startswith("user:"):
        name = token[5:]
        return {"sub": f"sub-{name}", "email": f"{name}@example.com", "email_verified": True, "name": name.title()}
    raise ValueError("bad token")


@pytest.fixture()
def app(tmp_path):
    url = os.environ.get("TEST_DATABASE_URL", f"sqlite:///{tmp_path}/t.db")
    application = create_app(url, static_dir=tmp_path / "x", photo_dir=tmp_path / "p", google_client_id="test-client", google_verifier=fake_google)
    with TestClient(application):  # runs start-up once for every client below
        yield application
    if url.startswith("postgresql"):
        from app.db import Base, make_engine

        Base.metadata.drop_all(make_engine(url))


def login(app, name="alice", client=None):
    c = client or TestClient(app)
    r = c.post("/api/auth/google", json={"credential": f"user:{name}"})
    assert r.status_code == 200, r.text
    return c


def count(app, model):
    with app.state.Session() as s:
        return s.scalar(select(func.count()).select_from(model))


def test_sign_in_sets_a_safe_cookie_and_sign_out_clears_it(app):
    c = TestClient(app)
    assert c.get("/api/auth/config").json() == {"googleClientId": "test-client"}
    assert c.post("/api/auth/google", json={"credential": "nope"}).status_code == 401
    assert c.get("/api/me").json()["user"] is None
    r = c.post("/api/auth/google", json={"credential": "user:alice"})
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "path=/" in cookie and "secure" not in cookie  # plain http locally
    assert c.get("/api/me").json()["user"]["email"] == "alice@example.com"
    assert c.post("/api/auth/logout").status_code == 200
    assert c.get("/api/me").json()["user"] is None
    assert c.get("/api/me/stats").status_code == 401


def test_cookie_is_secure_over_https(app):
    r = TestClient(app).post("/api/auth/google", json={"credential": "user:alice"}, headers={"x-forwarded-proto": "https"})
    assert "secure" in r.headers["set-cookie"].lower()


def test_same_person_is_one_user_across_logins(app):
    login(app), login(app)
    assert count(app, UserRow) == 1


def test_without_a_client_id_sign_in_is_off_but_play_works(tmp_path, monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    with TestClient(create_app(f"sqlite:///{tmp_path}/n.db", static_dir=tmp_path / "x", photo_dir=tmp_path / "p")) as c:
        assert c.get("/api/auth/config").json() == {"googleClientId": None}
        assert c.post("/api/auth/google", json={"credential": "x"}).status_code == 503
        assert play(c, wrong_ids(c, 1)[0]).status_code == 200


def test_cross_site_posts_are_refused(app):
    c = login(app)
    r = c.post("/api/games/daily/guess", json={"puzzle": today(), "buildingId": "uc"}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403


def test_server_counts_the_guesses_and_scores_a_win_once(app):
    c = login(app)
    first = play(c, wrong_ids(c, 1)[0]).json()
    assert first["status"] == "playing" and first["scored"] is True and len(first["guesses"]) == 1
    won = play(c, answer_id(c)).json()
    assert won["status"] == "won" and len(won["guesses"]) == 2 and won["answer"]["id"] == answer_id(c)
    with app.state.Session() as s:
        score = s.scalar(select(ScoreRow))
    assert (score.game_key, score.puzzle_date, score.points) == ("westerndle:daily", pz.today_on_campus(), DAILY_GUESSES - 2 + 1)
    assert score.details == {"puzzle": today(), "guesses": 2, "max": DAILY_GUESSES, "won": True}
    assert count(app, PlayRow) == 1
    # Over: more guesses are refused and show the stored game; a second login can't start another attempt.
    r = play(c, wrong_ids(c, 2)[1])
    assert r.status_code == 409 and r.json()["game"]["status"] == "won"
    assert play(login(app), wrong_ids(c, 2)[1]).status_code == 409
    assert count(app, ScoreRow) == 1 and count(app, GameRow) == 1


def test_running_out_of_guesses_scores_zero(app):
    c = login(app)
    for b in wrong_ids(c, DAILY_GUESSES):
        last = play(c, b).json()
    assert last["status"] == "lost" and last["answer"]["id"] == answer_id(c)
    with app.state.Session() as s:
        assert s.scalar(select(ScoreRow.points)) == 0
    assert play(c, wrong_ids(c, DAILY_GUESSES + 1)[-1]).status_code == 409


def test_bad_guesses_are_refused(app):
    c = login(app)
    b = wrong_ids(c, 1)[0]
    assert play(c, b).status_code == 200
    assert play(c, b).status_code == 409  # repeat
    assert play(c, "nope").status_code == 404
    assert play(c, b, puzzle=today() - 3).status_code == 409
    assert c.post("/api/games/streak/guess", json={"puzzle": today(), "buildingId": b}).status_code == 422  # endless isn't a scored game


def test_a_game_syncs_between_devices(app):
    a, b = login(app), login(app)  # same account, two browsers
    ids = wrong_ids(a, 3)
    play(a, ids[0]), play(a, ids[1])
    assert [g["buildingId"] for g in b.get("/api/games").json()["games"]["daily"]["guesses"]] == ids[:2]
    assert len(play(b, ids[2]).json()["guesses"]) == 3
    assert len(a.get("/api/games").json()["games"]["daily"]["guesses"]) == 3


def test_a_guest_game_is_claimed_at_sign_in_but_never_scores(app):
    guest = TestClient(app)
    ids = wrong_ids(guest, 2)
    play(guest, ids[0]), play(guest, ids[1])
    login(app, client=guest)  # same browser, so the guest cookie comes along
    mine = guest.get("/api/games").json()["games"]["daily"]
    assert len(mine["guesses"]) == 2 and mine["scored"] is False
    won = play(guest, answer_id(guest)).json()
    assert won["status"] == "won" and won["scored"] is False
    assert count(app, ScoreRow) == 0 and count(app, PlayRow) == 1  # shared stats count it once; no score
    assert count(app, GameRow) == 1


def test_seeing_the_answer_as_a_guest_uses_up_the_scored_attempt(app):
    guest = TestClient(app)
    win(guest)  # finished as a guest
    login(app, client=guest)
    r = play(guest, wrong_ids(guest, 1)[0])
    assert r.status_code == 409 and r.json()["game"]["status"] == "won"
    assert count(app, ScoreRow) == 0
    # A different, signed-in browser that never played as a guest still gets its scored game.
    other = login(app, "bob")
    assert play(other, wrong_ids(other, 1)[0]).json()["scored"] is True


def test_a_game_begun_before_midnight_can_be_finished_after_it(app, monkeypatch):
    day = pz.today_on_campus()
    monkeypatch.setattr(pz, "today_on_campus", lambda now=None: day)
    c = login(app)
    puzzle = today()
    ids = wrong_ids(c, 3)
    play(c, ids[0]), play(c, ids[1])
    answer = answer_id(c)
    monkeypatch.setattr(pz, "today_on_campus", lambda now=None: day + timedelta(days=1))
    assert today() == puzzle + 1
    # The unfinished game stays open, and finishing it scores for the day it belongs to.
    assert c.get("/api/games").json()["games"]["daily"]["puzzle"] == puzzle
    assert play(c, ids[2], puzzle=puzzle).status_code == 200
    won = play(c, answer, puzzle=puzzle).json()
    assert won["status"] == "won"
    with app.state.Session() as s:
        assert s.scalar(select(ScoreRow.puzzle_date)) == day
    # With it finished, the new day's puzzle is there to play, and a game that was never begun can't be started late.
    assert "daily" not in c.get("/api/games").json()["games"]
    assert play(c, wrong_ids(c, 1)[0]).json()["puzzle"] == puzzle + 1
    assert play(login(app, "bob"), ids[0], puzzle=puzzle).status_code == 409


IMPORT = {"played": 10, "wins": 8, "streak": 3, "maxStreak": 5, "distribution": [0, 1, 2, 3, 2, 0, 0, 0]}


def test_import_is_clamped_one_time_and_never_becomes_a_score(app):
    c = login(app)
    assert c.get("/api/me").json()["imported"] is False
    r = c.post("/api/me/import", json={"daily": {**IMPORT, "lastPuzzle": today() - 1}, "streakBest": 7})
    assert r.status_code == 200
    assert c.post("/api/me/import", json={"daily": IMPORT}).status_code == 409
    assert c.get("/api/me").json()["imported"] is True and count(app, ScoreRow) == 0
    # Real play adds to the imported numbers, and the streak carries on from the imported one.
    win(c, misses=1)
    d = c.get("/api/me/stats").json()
    assert d["imported"] is True and d["endlessBest"] == 7
    assert (d["daily"]["played"], d["daily"]["wins"], d["daily"]["streak"], d["daily"]["maxStreak"]) == (11, 9, 4, 5)
    assert d["daily"]["distribution"][1] == 2 and d["daily"]["importedPlayed"] == 10
    assert count(app, ScoreRow) == 1  # only the real game


def test_impossible_imports_are_clamped(app):
    c = login(app, "dana")
    bad = {"played": 5, "wins": 99, "streak": 99, "maxStreak": 99, "lastPuzzle": 10**6, "distribution": [50]}
    assert c.post("/api/me/import", json={"daily": bad}).status_code == 200
    d = c.get("/api/me/stats").json()["daily"]
    assert (d["played"], d["wins"], d["streak"], d["maxStreak"]) == (5, 5, 0, 5) and sum(d["distribution"]) <= d["wins"]
    # A distribution that can't add up to the wins is dropped rather than trusted.
    odd = login(app, "fay")
    odd.post("/api/me/import", json={"daily": {**IMPORT, "distribution": [3, 3, 3]}})
    assert sum(odd.get("/api/me/stats").json()["daily"]["distribution"]) == 0
    assert login(app, "eve").post("/api/me/import", json={"daily": {**bad, "played": -1}}).status_code == 422
