"""Accounts: sign-in, sessions, server-counted games, one score a day, sync, lockdown, import.

Google itself is replaced by a fake verifier: the token "user:alice" signs in as alice.
"""

import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app import puzzle as pz
from app.db import GameRow, PlayRow, ScoreRow
from app.main import DAILY_GUESSES, HINT_AFTER, create_app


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


def today():
    return pz.puzzle_number(pz.today_on_campus())


def login(app, name="alice"):
    c = TestClient(app)
    r = c.post("/api/auth/google", json={"credential": f"user:{name}"})
    assert r.status_code == 200, r.text
    return c


def answer_of(app, mode="daily"):
    """Today's answer, read the way a guest could (this is the loophole signed-in players are blocked from)."""
    return TestClient(app).post("/api/reveal", json={"mode": mode, "puzzle": today(), "guesses": 8}).json()["id"]


def wrong(app, n, answer=None):
    answer = answer or answer_of(app)
    ids = [b["id"] for b in TestClient(app).get("/api/buildings").json()]
    return [i for i in ids if i != answer][:n]


def guess(c, building, mode="daily", puzzle=None):
    return c.post(f"/api/me/games/{mode}/guess", json={"puzzle": puzzle or today(), "buildingId": building})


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
    assert c.get("/api/me/games").status_code == 401


def test_cookie_is_secure_over_https(app):
    c = TestClient(app)
    r = c.post("/api/auth/google", json={"credential": "user:alice"}, headers={"x-forwarded-proto": "https"})
    assert "secure" in r.headers["set-cookie"].lower()


def test_same_person_is_one_user_across_logins(app):
    login(app), login(app)
    with app.state.Session() as s:
        from app.db import UserRow

        assert s.scalar(select(func.count()).select_from(UserRow)) == 1


def test_without_a_client_id_sign_in_is_off(tmp_path, monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    with TestClient(create_app(f"sqlite:///{tmp_path}/n.db", static_dir=tmp_path / "x", photo_dir=tmp_path / "p")) as c:
        assert c.get("/api/auth/config").json() == {"googleClientId": None}
        assert c.post("/api/auth/google", json={"credential": "x"}).status_code == 503
        assert c.post("/api/guess", json={"mode": "daily", "puzzle": today(), "buildingId": "uc"}).status_code == 200  # guests unaffected


def test_cross_site_posts_are_refused(app):
    c = login(app)
    r = c.post("/api/me/games/daily/guess", json={"puzzle": today(), "buildingId": "uc"}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403


def test_server_counts_the_guesses_and_scores_a_win_once(app):
    answer = answer_of(app)
    c = login(app)
    first = guess(c, wrong(app, 1)[0]).json()
    assert first["status"] == "playing" and len(first["guesses"]) == 1 and first["clues"][0]["value"]
    won = guess(c, answer).json()
    assert won["status"] == "won" and len(won["guesses"]) == 2 and won["answer"]["id"] == answer
    with app.state.Session() as s:
        score = s.scalar(select(ScoreRow))
    assert (score.game_key, score.puzzle_date, score.points) == ("westerndle:daily", pz.today_on_campus(), DAILY_GUESSES - 2 + 1)
    assert score.details == {"puzzle": today(), "guesses": 2, "max": DAILY_GUESSES, "won": True}
    assert count(app, PlayRow) == 1
    # Over: more guesses are refused and show the stored game; a fresh login can't start a second attempt.
    r = guess(c, wrong(app, 2)[1])
    assert r.status_code == 409 and r.json()["game"]["status"] == "won"
    assert guess(login(app), wrong(app, 2)[1]).status_code == 409
    assert count(app, ScoreRow) == 1 and count(app, GameRow) == 1


def test_running_out_of_guesses_scores_zero(app):
    c = login(app)
    for b in wrong(app, DAILY_GUESSES):
        last = guess(c, b).json()
    assert last["status"] == "lost" and last["answer"]["id"] == answer_of(app)
    with app.state.Session() as s:
        assert s.scalar(select(ScoreRow.points)) == 0
    assert guess(c, wrong(app, DAILY_GUESSES + 1)[-1]).status_code == 409


def test_bad_guesses_are_refused(app):
    c = login(app)
    b = wrong(app, 1)[0]
    assert guess(c, b).status_code == 200
    assert guess(c, b).status_code == 409  # repeat
    assert guess(c, "nope").status_code == 404
    assert guess(c, b, puzzle=today() - 1).status_code == 409  # only today's puzzle is scored
    assert c.post("/api/me/games/streak/guess", json={"puzzle": today(), "buildingId": b}).status_code == 422  # endless isn't scored


def test_a_game_syncs_between_devices(app):
    a, b = login(app), login(app)  # same account, two sessions
    ids = wrong(app, 3)
    guess(a, ids[0]), guess(a, ids[1])
    seen = b.get("/api/me/games").json()["games"]["daily"]
    assert [g["buildingId"] for g in seen["guesses"]] == ids[:2]
    assert len(guess(b, ids[2]).json()["guesses"]) == 3
    assert len(a.get("/api/me/games").json()["games"]["daily"]["guesses"]) == 3


def test_signed_in_players_cannot_peek_through_the_old_endpoints(app):
    c = login(app)
    body = {"mode": "daily", "puzzle": today()}
    assert c.post("/api/reveal", json={**body, "guesses": 99}).status_code == 403
    assert c.post("/api/hint", json={**body, "guesses": 99}).status_code == 403
    assert c.post("/api/guess", json={**body, "buildingId": "uc"}).status_code == 403
    clues = c.post("/api/clues", json={**body, "guesses": 99}).json()
    assert [x["value"] is not None for x in clues] == [True, False, False]  # the server's count (0) wins
    guess(c, wrong(app, 1)[0])
    assert c.post("/api/reveal", json={**body, "guesses": 99}).status_code == 403  # still mid-game
    # Guests are unchanged.
    assert TestClient(app).post("/api/clues", json={**body, "guesses": 99}).status_code == 200


def test_the_hint_waits_for_enough_server_counted_guesses(app):
    c = login(app)
    ids = wrong(app, HINT_AFTER)
    for b in ids[:HINT_AFTER - 1]:
        guess(c, b)
    assert c.post("/api/me/games/daily/hint", json={"puzzle": today()}).status_code == 403
    guess(c, ids[-1])
    r = c.post("/api/me/games/daily/hint", json={"puzzle": today()}).json()
    names = {b["id"]: b["name"] for b in c.get("/api/buildings").json()}
    assert r["hint"] == names[answer_of(app)][0].upper()
    assert c.get("/api/me/games").json()["games"]["daily"]["hint"] == r["hint"]  # and it syncs


def test_a_guest_game_can_be_carried_in_but_never_scores(app):
    answer = answer_of(app)
    ids = wrong(app, 2)
    c = login(app)
    r = c.post("/api/me/games/daily/adopt", json={"puzzle": today(), "buildingIds": ids})
    assert r.status_code == 200 and r.json()["scored"] is False and len(r.json()["guesses"]) == 2
    assert c.post("/api/me/games/daily/adopt", json={"puzzle": today(), "buildingIds": ids}).status_code == 409
    won = guess(c, answer).json()
    assert won["status"] == "won" and won["scored"] is False
    assert count(app, ScoreRow) == 0 and count(app, PlayRow) == 0  # no score, and no second count in the shared stats
    done = login(app, "bob").post("/api/me/games/daily/adopt", json={"puzzle": today(), "buildingIds": [answer]}).json()
    assert done["status"] == "won" and count(app, ScoreRow) == 0
    assert login(app, "cy").post("/api/me/games/daily/adopt", json={"puzzle": today(), "buildingIds": ["uc", "uc"]}).status_code == 422


IMPORT = {"played": 10, "wins": 8, "streak": 3, "maxStreak": 5, "distribution": [0, 1, 2, 3, 2, 0, 0, 0]}


def test_import_is_clamped_one_time_and_never_becomes_a_score(app):
    c = login(app)
    assert c.get("/api/me").json()["imported"] is False
    r = c.post("/api/me/import", json={"daily": {**IMPORT, "lastPuzzle": today() - 1}, "streakBest": 7})
    assert r.status_code == 200
    assert c.post("/api/me/import", json={"daily": IMPORT}).status_code == 409
    assert c.get("/api/me").json()["imported"] is True and count(app, ScoreRow) == 0
    # Real play adds to the imported numbers, and the streak carries on from the imported one.
    guess(c, wrong(app, 1)[0]), guess(c, answer_of(app))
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


def test_sign_in_is_not_required_to_play(app):
    c = TestClient(app)
    assert c.post("/api/guess", json={"mode": "daily", "puzzle": today(), "buildingId": "uc"}).status_code == 200
    assert c.post("/api/results", json={"mode": "daily", "puzzle": today(), "won": True, "guesses": 3}).status_code == 201
