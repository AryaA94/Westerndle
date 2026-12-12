from app import puzzle as pz
from tests.helpers import answer_id, play, win, wrong_ids
from app.main import DAILY_GUESSES, MAX_GUESSES


def today():
    return pz.puzzle_number(pz.today_on_campus())


def test_buildings_list_hides_attributes(client):
    r = client.get("/api/buildings")
    assert r.status_code == 200
    data = r.json()
    assert len(data) >= 30
    assert set(data[0]) == {"id", "name", "aliases"}


def test_daily_meta(client):
    r = client.get("/api/daily").json()
    assert r["puzzle"] == today() and r["maxGuesses"] == DAILY_GUESSES














def test_practice_flow(client):
    token = client.post("/api/practice").json()["token"]
    answer = client.post("/api/reveal", json={"mode": "practice", "token": token, "guesses": MAX_GUESSES}).json()["id"]
    r = client.post("/api/guess", json={"mode": "practice", "token": token, "buildingId": answer}).json()
    assert r["correct"]


def test_practice_bad_token(client):
    r = client.post("/api/guess", json={"mode": "practice", "token": "garbage", "buildingId": "uc"})
    assert r.status_code == 400












def test_clues_work_in_practice(client):
    token = client.post("/api/practice").json()["token"]
    r = client.post("/api/clues", json={"mode": "practice", "token": token, "guesses": 0})
    assert r.status_code == 200 and r.json()[0]["value"]


def test_streak_rounds_have_fewer_guesses(client):
    from app.main import STREAK_GUESSES

    r = client.post("/api/practice", json={"mode": "streak"}).json()
    assert r["maxGuesses"] == STREAK_GUESSES
    body = {"mode": "streak", "token": r["token"], "guesses": STREAK_GUESSES - 1}
    assert client.post("/api/reveal", json=body).status_code == 403
    body["guesses"] = STREAK_GUESSES
    assert client.post("/api/reveal", json=body).status_code == 200


def test_streak_skips_excluded_buildings(client):
    ids = [b["id"] for b in client.get("/api/buildings").json()]
    keep = ids[0]
    for _ in range(5):
        token = client.post("/api/practice", json={"mode": "streak", "exclude": ids[1:]}).json()["token"]
        answer = client.post("/api/reveal", json={"mode": "streak", "token": token, "guesses": 6}).json()["id"]
        assert answer == keep


def test_streak_starts_over_when_everything_is_excluded(client):
    ids = [b["id"] for b in client.get("/api/buildings").json()]
    assert client.post("/api/practice", json={"mode": "streak", "exclude": ids}).status_code == 200


def test_practice_still_works_without_a_body(client):
    assert client.post("/api/practice").json()["maxGuesses"] == DAILY_GUESSES


def test_yesterday_reveals_the_previous_answer(client):
    from app.main import _secret

    y = client.get("/api/yesterday").json()
    assert y["puzzle"] == today() - 1
    # Only buildings with a verified year and size are in the answer pool.
    pool = client.app.state.eligible_ids
    assert y["id"] == pz.daily_answer_id(pz.date_for_puzzle(today() - 1), pool, _secret())
    assert y["name"]


def test_endless_clues_come_one_per_miss(client):
    token = client.post("/api/practice", json={"mode": "streak"}).json()["token"]
    for made, unlocked in [(0, 1), (1, 2), (2, 3)]:
        clues = client.post("/api/clues", json={"mode": "streak", "token": token, "guesses": made}).json()
        assert sum(c["value"] is not None for c in clues) == unlocked


def test_endless_has_no_first_letter_hint(client):
    r = client.post("/api/practice", json={"mode": "streak"}).json()
    assert r["hintAfter"] is None
    body = {"mode": "streak", "token": r["token"], "guesses": 10}
    assert client.post("/api/hint", json=body).status_code == 403


def _answer(c):
    return c.post("/api/reveal", json={"mode": "daily", "puzzle": today(), "guesses": 8}).json()["id"]




def test_unknown_api_path_is_404_not_the_web_page(tmp_path):
    from fastapi.testclient import TestClient

    from app.main import create_app

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>app</html>")
    with TestClient(create_app(f"sqlite:///{tmp_path}/t.db", static_dir=dist, photo_dir=tmp_path)) as c:
        assert c.get("/api/showcase").status_code == 404
        assert c.get("/").text == "<html>app</html>"
        assert c.get("/some/page").text == "<html>app</html>"  # the app's own routes still load





# --- daily games are held and counted by the server (/api/games), for guests too ---------------


def test_today_has_one_answer_and_it_is_an_eligible_building(client):
    assert answer_id(client) in client.app.state.eligible_ids


def test_guess_feedback_shape_and_position(client):
    g = play(client, wrong_ids(client, 1)[0]).json()["guesses"][0]
    for key in ("zone", "category", "yearBuilt", "size", "distanceM", "direction", "proximity"):
        assert key in g
    assert isinstance(g["lat"], float) and isinstance(g["lon"], float)


def test_unknown_building_and_over_puzzles_are_refused(client):
    assert play(client, "nope").status_code == 404
    assert play(client, wrong_ids(client, 1)[0], puzzle=today() - 5).status_code == 409


def test_the_answer_only_appears_when_the_game_ends(client):
    ids = wrong_ids(client, DAILY_GUESSES)
    for b in ids[: DAILY_GUESSES - 1]:
        assert "answer" not in play(client, b).json()
    last = play(client, ids[-1]).json()
    assert last["status"] == "lost" and last["answer"]["id"] == answer_id(client)


def test_the_hint_unlocks_after_enough_guesses(client):
    from app.main import HINT_AFTER

    ids = wrong_ids(client, HINT_AFTER)
    for b in ids[: HINT_AFTER - 1]:
        play(client, b)
    hint = lambda: client.post("/api/games/daily/hint", json={"puzzle": today()})
    assert hint().status_code == 403
    play(client, ids[-1])
    letter = hint().json()["hint"]
    names = {b["id"]: b["name"] for b in client.get("/api/buildings").json()}
    assert letter == names[answer_id(client)][0].upper()


def test_clues_unlock_with_the_servers_own_count(client):
    ids = wrong_ids(client, 5)
    seen = []
    for b in ids:
        seen.append(sum(c["value"] is not None for c in play(client, b).json()["clues"]))
    assert seen == [1, 2, 2, 3, 3]  # type at the start, zone after 2, decade after 4


def test_guests_cannot_peek_through_the_older_endpoints(client):
    body = {"mode": "daily", "puzzle": today()}
    for path, extra in (("/api/reveal", {"guesses": 99}), ("/api/clues", {"guesses": 99}), ("/api/hint", {"guesses": 99}), ("/api/guess", {"buildingId": "uc"})):
        assert client.post(path, json={**body, **extra}).status_code == 403, path
    # And the full photo can't be had by asking for a high zoom level before playing.
    assert client.post("/api/reveal", json={"mode": "photo", "puzzle": today(), "guesses": 99}).status_code == 403


def test_a_guest_game_survives_reloads_and_is_unscored(client):
    play(client, wrong_ids(client, 1)[0])
    games = client.get("/api/games").json()["games"]
    assert len(games["daily"]["guesses"]) == 1 and games["daily"]["scored"] is False
    assert "westerndle_guest" in client.cookies


def test_finished_games_feed_the_shared_stats(client):
    from fastapi.testclient import TestClient

    for misses in (0, 0, 2, DAILY_GUESSES + 1):  # three wins and a loss, each a different guest
        c = TestClient(client.app)
        if misses > DAILY_GUESSES:
            for b in wrong_ids(c, DAILY_GUESSES):
                play(c, b)
        else:
            win(c, misses=misses)
    s = client.get(f"/api/stats/{today()}").json()
    assert (s["plays"], s["wins"]) == (4, 3) and s["distribution"][0] == 2 and s["distribution"][2] == 1


def test_the_old_results_endpoint_is_gone(client):
    assert client.post("/api/results", json={"mode": "daily", "puzzle": today(), "won": True, "guesses": 1}).status_code in (404, 405)


def test_todays_answer_survives_a_change_to_the_building_list(tmp_path):
    """Adding a building used to reshuffle the schedule, changing today's answer mid-game."""
    import json

    from fastapi.testclient import TestClient

    from app.db import DATA_FILE
    from app.main import create_app

    db = f"sqlite:///{tmp_path}/t.db"
    kw = dict(static_dir=tmp_path / "none", photo_dir=tmp_path / "none")
    with TestClient(create_app(db, **kw)) as c:
        before = answer_id(c)
    doc = json.loads(DATA_FILE.read_text())
    doc["buildings"].append({**doc["buildings"][0], "id": "zzz", "name": "A New Building"})
    bigger = tmp_path / "bigger.json"
    bigger.write_text(json.dumps(doc))
    with TestClient(create_app(db, data_file=bigger, **kw)) as c:
        assert answer_id(c) == before
    # If today's answer is removed from the list, a new one is picked rather than crashing.
    doc["buildings"] = [b for b in doc["buildings"] if b["id"] != before]
    smaller = tmp_path / "smaller.json"
    smaller.write_text(json.dumps(doc))
    with TestClient(create_app(db, data_file=smaller, **kw)) as c:
        assert answer_id(c) != before


def test_a_finished_game_reveals_the_answer_with_sourced_facts(client):
    state = win(client)
    assert state["status"] == "won" and isinstance(state["answer"]["facts"], list)
    for f in state["answer"]["facts"]:
        assert f["text"] and f["source"]["url"].startswith("https://")
    assert "facts" not in state["guesses"][0]  # a guess never carries them


def test_facts_come_from_the_facts_file(tmp_path):
    import json

    from fastapi.testclient import TestClient

    from app.main import create_app

    facts = tmp_path / "facts.json"
    facts.write_text(json.dumps({
        "sources": {"s": {"title": "A source", "url": "https://example.test/s"}},
        "facts": {"uc": [{"text": "A fact.", "source": "s"}, {"text": "Orphan.", "source": "missing"}]},
        "lore": {"uc": [{"text": "A story.", "heard": "Heard around campus"}]},
    }))
    app = create_app(f"sqlite:///{tmp_path}/t.db", static_dir=tmp_path / "x", photo_dir=tmp_path / "x", facts_file=facts)
    with TestClient(app) as c:
        app.state.answers[("daily", today())] = "uc"  # make University College today's answer
        a = play(c, "uc").json()["answer"]
        assert a["facts"] == [{"text": "A fact.", "source": {"title": "A source", "url": "https://example.test/s"}}]  # unsourced fact dropped
        assert a["lore"] == [{"text": "A story.", "heard": "Heard around campus", "url": None}]
