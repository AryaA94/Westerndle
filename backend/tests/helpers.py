"""Shared helpers: play daily and photo games through the server-held game endpoints."""

from app import puzzle as pz


def today():
    return pz.puzzle_number(pz.today_on_campus())


def play(client, building, mode="daily", puzzle=None):
    """One guess in the server-held game. A fresh client is a new guest; cookies carry the game between calls."""
    return client.post(f"/api/games/{mode}/guess", json={"puzzle": puzzle or today(), "buildingId": building})


def answer_id(client, mode="daily", puzzle=None):
    return client.app.state.answer_id(mode, puzzle or today())


def wrong_ids(client, n, mode="daily"):
    answer = answer_id(client, mode)
    ids = [b["id"] for b in client.get("/api/buildings").json()]
    return [i for i in ids if i != answer][:n]


def win(client, mode="daily", misses=0):
    """Play a game to a win after `misses` wrong guesses; returns the final game state."""
    for b in wrong_ids(client, misses, mode):
        play(client, b, mode)
    return play(client, answer_id(client, mode), mode).json()
