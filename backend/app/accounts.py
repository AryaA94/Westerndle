"""Accounts: Google sign-in, login sessions, server-counted games, scores and the one-time stats import.

Guests are unaffected: everything here is under /api/auth and /api/me, and the older endpoints
still work without an account. A signed-in player's daily and photo games, though, are played
through /api/me/games, where the server keeps the guesses, counts them, and writes the result.
"""

from __future__ import annotations

import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlparse

from fastapi import HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from . import puzzle as pz
from .arcadia import report_finished
from .db import GameRow, GuessRow, ImportedStatsRow, PlayRow, ScoreRow, SessionRow, UserRow

COOKIE = "westerndle_session"
GUEST_COOKIE = "westerndle_guest"
SESSION_DAYS = 30
# Namespaced so the scores table can hold results for other games too.
GAME_KEYS = {"daily": "westerndle:daily", "photo": "westerndle:photo"}
MODE_OF = {v: k for k, v in GAME_KEYS.items()}
Mode = Literal["daily", "photo"]


def verify_google_token(token: str, client_id: str) -> dict:
    """Check a Google ID token's signature, audience, issuer and expiry, and that the email is verified."""
    from google.auth.transport import requests as grequests
    from google.oauth2 import id_token

    claims = id_token.verify_oauth2_token(token, grequests.Request(), client_id)  # raises ValueError if invalid
    if claims.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise ValueError("wrong issuer")
    if not claims.get("email_verified"):
        raise ValueError("email not verified")
    return claims


# --- request bodies ------------------------------------------------------------


class CredentialIn(BaseModel):
    credential: str = Field(min_length=1, max_length=4096)


class GuessIn(BaseModel):
    puzzle: int
    buildingId: str = Field(max_length=32)


class PuzzleIn(BaseModel):
    puzzle: int


class StatsIn(BaseModel):
    played: int = Field(ge=0, le=100_000)
    wins: int = Field(ge=0, le=100_000)
    streak: int = Field(ge=0, le=100_000)
    maxStreak: int = Field(ge=0, le=100_000)
    lastPuzzle: int | None = None
    distribution: list[int] = Field(default_factory=list, max_length=12)


class ImportIn(BaseModel):
    daily: StatsIn | None = None
    photo: StatsIn | None = None
    streakBest: int = Field(default=0, ge=0, le=100_000)


# --- helpers used by main.py as well --------------------------------------------


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def session_user(request: Request, Session) -> UserRow | None:
    """The signed-in user for this request's cookie, or None for a guest."""
    raw = request.cookies.get(COOKIE)
    if not raw:
        return None
    with Session() as s:
        return s.scalar(
            select(UserRow)
            .join(SessionRow, SessionRow.user_id == UserRow.id)
            .where(SessionRow.token_hash == _hash(raw), SessionRow.expires_at > datetime.now(timezone.utc))
        )


def owner_of(request: Request, Session, response: Response | None = None, create: bool = False) -> tuple[int | None, str | None]:
    """Who is playing: (user id, None) when signed in, otherwise (None, guest id) from the guest cookie.

    With create=True a guest with no cookie yet is given one. (None, None) means nobody has played yet.
    """
    user = session_user(request, Session)
    if user is not None:
        return user.id, None
    gid = request.cookies.get(GUEST_COOKIE)
    if gid and 16 <= len(gid) <= 32:
        return None, gid
    if not create:
        return None, None
    gid = secrets.token_urlsafe(16)
    if response is not None:
        response.set_cookie(GUEST_COOKIE, gid, max_age=400 * 86400, httponly=True, secure=_cookie_secure(request), samesite="lax", path="/")
    return None, gid


def _game_query(owner: tuple[int | None, str | None], mode: str, puzzle: int):
    uid, gid = owner
    who = GameRow.user_id == uid if uid is not None else GameRow.guest_id == gid
    return select(GameRow).where(who, GameRow.game_key == GAME_KEYS[mode], GameRow.puzzle_date == pz.date_for_puzzle(puzzle))


def locked_game(request: Request, Session, mode: str, puzzle: int | None) -> tuple[int, bool] | None:
    """The server's own record of this player's game: (guesses counted, game over).

    None means the request isn't about a daily or photo game that's currently playable. Callers
    use this instead of any count the client claims.
    """
    today = pz.puzzle_number(pz.today_on_campus())
    if mode not in GAME_KEYS or puzzle not in (today, today - 1):
        return None
    owner = owner_of(request, Session)
    if owner == (None, None):
        return 0, False
    with Session() as s:
        game = s.scalar(_game_query(owner, mode, puzzle))
        if game is None:
            return 0, False
        n = len(s.scalars(select(GuessRow.id).where(GuessRow.game_id == game.id)).all())
        return n, game.status != "playing"


def check_origin(request: Request) -> None:
    """Reject browser requests that come from another site (a second guard on top of SameSite=Lax)."""
    origin = request.headers.get("origin")
    if origin and urlparse(origin).netloc != request.headers.get("host"):
        raise HTTPException(403, "cross-site request refused")


def _cookie_secure(request: Request) -> bool:
    override = os.environ.get("WESTERNDLE_COOKIE_SECURE")
    if override in ("0", "1"):
        return override == "1"
    return request.url.scheme == "https" or request.headers.get("x-forwarded-proto", "").split(",")[0].strip() == "https"


def is_admin(request: Request, user: UserRow | None) -> bool:
    """Admins are the Google emails listed in ADMIN_EMAILS (the feedback inbox is theirs alone)."""
    return user is not None and user.email.lower() in request.app.state.admin_emails


def _user_json(u: UserRow) -> dict:
    return {"name": u.name, "email": u.email, "picture": u.picture}


def points_for(won: bool, used: int, max_guesses: int) -> int:
    """1 to max points for a win (more for fewer guesses), 0 for a loss."""
    return max_guesses - used + 1 if won else 0


# --- routes ------------------------------------------------------------------------


def register_accounts(app, *, Session, client_id: str | None, verify, h) -> None:
    """Add the account routes. `h` bundles the game helpers that live in main.py."""

    def require_user(request: Request) -> UserRow:
        check_origin(request)
        user = session_user(request, Session)
        if user is None:
            raise HTTPException(401, "sign in first")
        return user

    def check_playable(puzzle: int, existing: GameRow | None) -> None:
        """Today's puzzle is open. Yesterday's is too, but only to finish a game begun before midnight."""
        today = pz.puzzle_number(pz.today_on_campus())
        if puzzle == today or (puzzle == today - 1 and existing is not None and existing.status == "playing"):
            return
        raise HTTPException(409, "that puzzle is over")

    def state(request: Request, s, game: GameRow) -> dict:
        mode = MODE_OF[game.game_key]
        answer = h.buildings(request).get(game.answer_id)
        if answer is None:
            raise HTTPException(409, "that puzzle's building was removed")
        ids = list(s.scalars(select(GuessRow.building_id).where(GuessRow.game_id == game.id).order_by(GuessRow.seq)))
        out = {
            "mode": mode,
            "puzzle": game.puzzle,
            "status": game.status,
            "scored": game.scored,
            "maxGuesses": h.max_guesses(mode),
            "hintAfter": h.hint_after(mode),
            "guesses": [h.feedback(request, h.buildings(request)[i], answer) for i in ids if i in h.buildings(request)],
            "hint": answer.name[0].upper() if game.hint_used else None,
        }
        if game.status == "playing":
            out["clues"] = h.clues(answer, len(ids), mode) if mode == "daily" else []
        else:
            out["answer"] = h.reveal(request, answer)
        return out

    def conflict(request: Request, owner, mode: str, puzzle: int, message: str) -> JSONResponse:
        with Session() as s:
            game = s.scalar(_game_query(owner, mode, puzzle))
            body = {"detail": message, "game": state(request, s, game) if game else None}
        return JSONResponse(body, status_code=409)

    def finish(s, game: GameRow, won: bool, used: int, mode: str) -> None:
        game.status = "won" if won else "lost"
        game.finished_at = datetime.now(timezone.utc)
        mx = h.max_guesses(mode)
        s.add(PlayRow(puzzle=game.puzzle, mode=mode, won=won, guesses=used))  # the shared "how everyone did" stats
        if game.scored and game.user_id is not None:  # only a signed-in player's own first game scores
            s.add(ScoreRow(
                user_id=game.user_id, game_key=game.game_key, puzzle_date=game.puzzle_date,
                points=points_for(won, used, mx), details={"puzzle": game.puzzle, "guesses": used, "max": mx, "won": won},
            ))

    # -- auth

    @app.get("/api/auth/config")
    def auth_config():
        return {"googleClientId": client_id}

    @app.post("/api/auth/google")
    def sign_in(body: CredentialIn, request: Request, response: Response):
        check_origin(request)
        if not client_id:
            raise HTTPException(503, "sign-in isn't set up on this server")
        try:
            claims = verify(body.credential)
        except Exception:
            raise HTTPException(401, "couldn't verify that Google sign-in")
        sub, email = str(claims.get("sub") or ""), str(claims.get("email") or "")
        if not sub or not email or claims.get("email_verified") is False:
            raise HTTPException(401, "couldn't verify that Google sign-in")
        raw = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc)
        for attempt in (1, 2):  # a first sign-in from two tabs at once can collide on the unique id
            try:
                with Session() as s, s.begin():
                    user = s.scalar(select(UserRow).where(UserRow.google_sub == sub))
                    if user is None:
                        user = UserRow(google_sub=sub, email=email, name=claims.get("name"), picture=claims.get("picture"))
                        s.add(user)
                        s.flush()
                    else:
                        user.email, user.name, user.picture, user.last_login_at = email, claims.get("name"), claims.get("picture"), now
                    s.add(SessionRow(token_hash=_hash(raw), user_id=user.id, expires_at=now + timedelta(days=SESSION_DAYS)))
                    # Games this browser played as a guest become the account's, but unscored: the puzzle was already seen.
                    gid = request.cookies.get(GUEST_COOKIE)
                    if gid:
                        have = {(g.game_key, g.puzzle_date) for g in s.scalars(select(GameRow).where(GameRow.user_id == user.id))}
                        for g in s.scalars(select(GameRow).where(GameRow.guest_id == gid)):
                            if (g.game_key, g.puzzle_date) not in have:
                                g.user_id, g.guest_id, g.scored = user.id, None, False
                    for old in s.scalars(select(SessionRow).where(SessionRow.expires_at < now)):
                        s.delete(old)
                    out = {"user": _user_json(user), "imported": s.scalar(select(ImportedStatsRow.id).where(ImportedStatsRow.user_id == user.id)) is not None, "isAdmin": is_admin(request, user)}
                break
            except IntegrityError:
                if attempt == 2:
                    raise
        response.set_cookie(COOKIE, raw, max_age=SESSION_DAYS * 86400, httponly=True, secure=_cookie_secure(request), samesite="lax", path="/")
        return out

    @app.post("/api/auth/logout")
    def sign_out(request: Request, response: Response):
        check_origin(request)
        raw = request.cookies.get(COOKIE)
        if raw:
            with Session() as s, s.begin():
                for row in s.scalars(select(SessionRow).where(SessionRow.token_hash == _hash(raw))):
                    s.delete(row)
        response.delete_cookie(COOKIE, path="/")
        return {"ok": True}

    @app.get("/api/me")
    def me(request: Request):
        user = session_user(request, Session)
        if user is None:
            return {"user": None, "imported": False, "isAdmin": False}
        with Session() as s:
            imported = s.scalar(select(ImportedStatsRow.id).where(ImportedStatsRow.user_id == user.id)) is not None
        return {"user": _user_json(user), "imported": imported, "isAdmin": is_admin(request, user)}

    # -- games (guests and signed-in players alike)

    @app.get("/api/games")
    def my_games(request: Request):
        owner = owner_of(request, Session)
        today = pz.puzzle_number(pz.today_on_campus())
        games = {}
        if owner != (None, None):
            with Session() as s:
                for mode in GAME_KEYS:
                    # A game begun yesterday and not finished stays open until it is; otherwise today's.
                    game = s.scalar(_game_query(owner, mode, today - 1))
                    if game is None or game.status != "playing":
                        game = s.scalar(_game_query(owner, mode, today))
                    if game is not None:
                        games[mode] = state(request, s, game)
        return {"puzzle": today, "games": games}

    @app.post("/api/games/{mode}/guess")
    def play_guess(mode: Mode, body: GuessIn, request: Request, response: Response):
        check_origin(request)
        guess = h.building_or_404(request, body.buildingId)
        owner = owner_of(request, Session, response, create=True)
        with Session() as s:
            game = s.scalar(_game_query(owner, mode, body.puzzle))
            check_playable(body.puzzle, game)
            if game is None:
                answer = h.resolve_answer(request, mode, body.puzzle)
                uid, gid = owner
                game = GameRow(
                    user_id=uid, guest_id=gid, game_key=GAME_KEYS[mode], puzzle_date=pz.date_for_puzzle(body.puzzle),
                    puzzle=body.puzzle, answer_id=answer.id, scored=uid is not None,
                )
                s.add(game)
                try:
                    s.flush()
                except IntegrityError:  # another request made it first
                    s.rollback()
                    game = s.scalar(_game_query(owner, mode, body.puzzle))
            if game.status != "playing":
                return conflict(request, owner, mode, body.puzzle, "that game is already over")
            ids = list(s.scalars(select(GuessRow.building_id).where(GuessRow.game_id == game.id)))
            if guess.id in ids:
                return conflict(request, owner, mode, body.puzzle, "you already guessed that building")
            used = len(ids) + 1
            s.add(GuessRow(game_id=game.id, seq=used, building_id=guess.id))
            if guess.id == game.answer_id:
                finish(s, game, True, used, mode)
            elif used >= h.max_guesses(mode):
                finish(s, game, False, used, mode)
            try:
                s.commit()
            except IntegrityError:  # a second device guessed at the same moment
                s.rollback()
                return conflict(request, owner, mode, body.puzzle, "your game changed on another device")
            s.refresh(game)
            report_finished(request, game, used)  # no-op unless the player came from Arcadia and the game just ended
            return state(request, s, game)

    @app.post("/api/games/{mode}/hint")
    def play_hint(mode: Mode, body: PuzzleIn, request: Request):
        check_origin(request)
        owner = owner_of(request, Session)
        after = h.hint_after(mode)
        with Session() as s:
            game = s.scalar(_game_query(owner, mode, body.puzzle)) if owner != (None, None) else None
            n = len(s.scalars(select(GuessRow.id).where(GuessRow.game_id == game.id)).all()) if game else 0
            if game is None or game.status != "playing" or after is None or n < after:
                raise HTTPException(403, "the hint isn't available yet")
            game.hint_used = True
            s.commit()
            return state(request, s, game)

    # -- stats

    def mode_stats(s, user_id: int, mode: str, imported: dict | None) -> dict:
        rows = s.execute(
            select(ScoreRow.puzzle_date, ScoreRow.details).where(ScoreRow.user_id == user_id, ScoreRow.game_key == GAME_KEYS[mode]).order_by(ScoreRow.puzzle_date)
        ).all()
        base = (imported or {}).get(mode) or {}
        dist = list(base.get("distribution", []))
        dist += [0] * (max(len(dist), h.max_guesses(mode)) - len(dist))
        streak, best = base.get("streak", 0), base.get("maxStreak", 0)
        prev = pz.date_for_puzzle(base["lastPuzzle"]) if base.get("lastPuzzle") else None
        for day, d in rows:
            if d.get("won"):
                if 1 <= d.get("guesses", 0) <= len(dist):
                    dist[d["guesses"] - 1] += 1
                streak = streak + 1 if prev is not None and (day - prev).days == 1 else 1
            else:
                streak = 0
            best, prev = max(best, streak), day
        if prev is None or (pz.today_on_campus() - prev).days > 1:
            streak = 0
        return {
            "played": base.get("played", 0) + len(rows),
            "wins": base.get("wins", 0) + sum(1 for _, d in rows if d.get("won")),
            "streak": streak, "maxStreak": best, "distribution": dist, "importedPlayed": base.get("played", 0),
        }

    @app.get("/api/me/stats")
    def my_stats(request: Request):
        user = require_user(request)
        with Session() as s:
            row = s.scalar(select(ImportedStatsRow).where(ImportedStatsRow.user_id == user.id))
            imported = row.payload if row else None
            return {
                "daily": mode_stats(s, user.id, "daily", imported),
                "photo": mode_stats(s, user.id, "photo", imported),
                "endlessBest": (imported or {}).get("streakBest", 0),
                "imported": row is not None,
            }

    @app.post("/api/me/import")
    def import_stats(body: ImportIn, request: Request):
        """One-time import of the stats a player had saved in this browser. Browser data is untrusted,
        so impossible numbers are clamped, and it lands in its own table, never in scores."""
        user = require_user(request)
        today = pz.puzzle_number(pz.today_on_campus())

        def clean(st: StatsIn | None) -> dict | None:
            if st is None:
                return None
            wins = min(st.wins, st.played)
            dist = [max(0, min(x, wins)) for x in st.distribution]
            if sum(dist) > wins:
                dist = [0] * len(dist)
            last = st.lastPuzzle if st.lastPuzzle is not None and 1 <= st.lastPuzzle <= today else None
            streak = min(st.streak, wins) if last is not None else 0
            return {"played": st.played, "wins": wins, "streak": streak, "maxStreak": max(streak, min(st.maxStreak, wins)), "lastPuzzle": last, "distribution": dist}

        payload = {"daily": clean(body.daily), "photo": clean(body.photo), "streakBest": body.streakBest}
        with Session() as s:
            try:
                s.add(ImportedStatsRow(user_id=user.id, payload=payload))
                s.commit()
            except IntegrityError:
                raise HTTPException(409, "your stats were already imported")
        return {"ok": True}
