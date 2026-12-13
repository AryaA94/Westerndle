"""Arcadia link: lets a player who opened Westerndle from the Arcadia game hub have a finished daily game
counted on Arcadia's leaderboards.

Arcadia gives the player a signed token when they press Play there (it arrives as ?arcadia=... and the page sends it
back in the X-Arcadia-Token header). When their daily game finishes, this server tells Arcadia the result, server to
server, with a key only the two servers know. The token only says *who* played; the score never passes through the
browser. Westerndle can't read or forge the token (it doesn't have Arcadia's secret) and Arcadia checks it.

Off unless both ARCADIA_URL and ARCADIA_PARTNER_KEY are set, in which case nothing here runs.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections.abc import Callable
from urllib.parse import urlparse

from fastapi import HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select

from . import puzzle as pz
from .db import GameRow, GuessRow

log = logging.getLogger("westerndle.arcadia")
GAME_SLUG = "westerndle"  # the game's key on Arcadia
RETRY_DELAYS = (0, 5, 20, 60, 120)  # Arcadia's free host can take about a minute to wake up


class ArcadiaLink:
    def __init__(self, url: str | None, key: str | None, post: Callable | None = None, background: bool = True, delays: tuple = RETRY_DELAYS):
        url = (url or "").strip().rstrip("/")
        parsed = urlparse(url)
        ok = parsed.scheme in ("https", "http") and bool(parsed.netloc) and (parsed.scheme == "https" or parsed.hostname in ("localhost", "127.0.0.1"))
        self.url = url if ok else None
        self.key = (key or "").strip() or None
        self._post = post
        self._background = background
        self._delays = delays
        self._sent: set[tuple[str, str]] = set()  # (token, day) already delivered
        self._busy: set[tuple[str, str]] = set()
        self._lock = threading.Lock()

    @classmethod
    def from_env(cls) -> "ArcadiaLink":
        return cls(os.environ.get("ARCADIA_URL"), os.environ.get("ARCADIA_PARTNER_KEY"))

    @property
    def enabled(self) -> bool:
        return bool(self.url and self.key)

    def report(self, token: str, raw: int, play_key: str, details: dict) -> bool:
        """Send one result. Returns False if it was skipped (feature off, or already sent or in flight)."""
        if not self.enabled or not token or len(token) > 600:
            return False
        ident = (token, play_key)
        with self._lock:
            if ident in self._sent or ident in self._busy:
                return False
            self._busy.add(ident)
        body = {"token": token, "raw": raw, "playKey": play_key, "details": details}
        if self._background:
            threading.Thread(target=self._deliver, args=(ident, body), daemon=True).start()
        else:
            self._deliver(ident, body)
        return True

    def _deliver(self, ident: tuple[str, str], body: dict) -> None:
        post = self._post or _requests_post
        done = False
        try:
            for delay in self._delays:
                if delay:
                    time.sleep(delay)
                try:
                    status = post(f"{self.url}/api/partner/{GAME_SLUG}/score", body, {"Authorization": f"Bearer {self.key}"})
                except Exception as e:  # network trouble or a cold start: try again
                    log.warning("arcadia report failed (%s)", type(e).__name__)
                    continue
                if status == 200:
                    done = True
                    break
                if 400 <= status < 500 and status != 429:  # a refusal won't change by retrying (bad token, closed day)
                    log.warning("arcadia refused a report (HTTP %s)", status)
                    break
                log.warning("arcadia report got HTTP %s", status)
        finally:
            with self._lock:
                self._busy.discard(ident)
                if done:
                    self._sent.add(ident)
                    if len(self._sent) > 5000:
                        self._sent.clear()


def _requests_post(url: str, body: dict, headers: dict) -> int:
    import requests

    return requests.post(url, json=body, headers=headers, timeout=15).status_code


def token_of(request: Request) -> str | None:
    t = request.headers.get("x-arcadia-token")
    return t if t and len(t) <= 600 else None


def report_finished(request: Request, game: GameRow, used: int) -> bool:
    """Send a finished daily game to Arcadia, if this request came with an Arcadia token."""
    link: ArcadiaLink = request.app.state.arcadia
    token = token_of(request)
    if not (link.enabled and token and game.status in ("won", "lost") and game.game_key == "westerndle:daily"):
        return False
    from .accounts import points_for

    won = game.status == "won"
    raw = points_for(won, used, request.app.state.max_guesses("daily"))
    return link.report(token, raw, game.puzzle_date.isoformat(), {"puzzle": game.puzzle, "guesses": used, "won": won})


class ReportIn(BaseModel):
    puzzle: int


def register_arcadia(app, Session, owner_of) -> None:
    @app.get("/api/arcadia/config")
    def arcadia_config():
        link: ArcadiaLink = app.state.arcadia
        return {"url": link.url if link.enabled else None}

    @app.post("/api/arcadia/report")
    def arcadia_report(body: ReportIn, request: Request):
        """Re-send a finished daily game (the first attempt may have failed, or the page was opened after finishing)."""
        from .accounts import check_origin

        check_origin(request)
        today = pz.puzzle_number(pz.today_on_campus())
        if not app.state.arcadia.enabled or body.puzzle not in (today, today - 1):
            return {"queued": False}
        owner = owner_of(request, Session)
        if owner == (None, None):
            return {"queued": False}
        uid, gid = owner
        who = GameRow.user_id == uid if uid is not None else GameRow.guest_id == gid
        with Session() as s:
            game = s.scalar(select(GameRow).where(who, GameRow.game_key == "westerndle:daily", GameRow.puzzle_date == pz.date_for_puzzle(body.puzzle)))
            if game is None or game.status == "playing":
                return {"queued": False}
            used = len(s.scalars(select(GuessRow.id).where(GuessRow.game_id == game.id)).all())
            return {"queued": report_finished(request, game, used)}
