"""SQLAlchemy models. PostgreSQL in production; SQLite works for quick local runs and tests."""

from __future__ import annotations

import json
import os
from datetime import date, datetime, timezone
from pathlib import Path

from sqlalchemy import JSON, Boolean, CheckConstraint, Date, DateTime, Float, ForeignKey, Index, Integer, String, UniqueConstraint, create_engine, func, inspect, select, text
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "buildings.json"
PHOTO_DIR = DATA_FILE.parent / "photos"
FACTS_FILE = DATA_FILE.parent / "facts.json"


class Base(DeclarativeBase):
    pass


class BuildingRow(Base):
    __tablename__ = "buildings"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    aliases: Mapped[list[str]] = mapped_column(JSON, default=list)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    zone: Mapped[str] = mapped_column(String(32))
    category: Mapped[str] = mapped_column(String(32))
    year_built: Mapped[int | None] = mapped_column(Integer, nullable=True)
    size_sqft: Mapped[int | None] = mapped_column(Integer, nullable=True)
    photo: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Photographer and licence, shown under the photo (required by CC licences).
    photo_credit: Mapped[str | None] = mapped_column(String(255), nullable=True)
    photo_source: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Where photo mode's first close-up is centred, as [x, y] fractions of the photo.
    photo_focus: Mapped[list[float] | None] = mapped_column(JSON, nullable=True)
    # False keeps the photo out of photo mode (it still shows on the end screen).
    photo_mode: Mapped[bool] = mapped_column(Boolean, default=True)


class DailyAnswerRow(Base):
    """The answer a daily puzzle was given, fixed the first time it was needed.

    The schedule is worked out from the building list, so editing that list
    would otherwise change today's answer for players already partway through.
    """

    __tablename__ = "daily_answers"

    puzzle: Mapped[int] = mapped_column(Integer, primary_key=True)
    mode: Mapped[str] = mapped_column(String(16), primary_key=True)
    building_id: Mapped[str] = mapped_column(String(32))


class PlayRow(Base):
    """One finished daily game (classic or photo). Powers the 'how did everyone else do' stats."""

    __tablename__ = "plays"
    __table_args__ = (Index("ix_plays_puzzle", "puzzle"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    puzzle: Mapped[int] = mapped_column(Integer)
    mode: Mapped[str] = mapped_column(String(16), default="daily", server_default="daily")
    won: Mapped[bool] = mapped_column(Boolean)
    guesses: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


def _now() -> datetime:
    return datetime.now(timezone.utc)


# --- accounts ----------------------------------------------------------------
# These tables are only ever added to. They don't reference `buildings`, which is rebuilt
# on every start, so building ids are stored as plain strings.


class UserRow(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    google_sub: Mapped[str] = mapped_column(String(64), unique=True)  # Google's stable account id
    email: Mapped[str] = mapped_column(String(255))
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    picture: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    last_login_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class SessionRow(Base):
    """A login. Only a hash of the cookie's random token is stored, so a database leak can't be replayed."""

    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class GameRow(Base):
    """One player's game on one day. The server holds the guesses and counts them itself, for guests too."""

    __tablename__ = "games"
    __table_args__ = (
        UniqueConstraint("user_id", "game_key", "puzzle_date", name="uq_one_game_per_user_key_day"),
        UniqueConstraint("guest_id", "game_key", "puzzle_date", name="uq_one_game_per_guest_key_day"),
        CheckConstraint("(user_id IS NULL) <> (guest_id IS NULL)", name="ck_game_has_one_owner"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # A game belongs to a signed-in user, or to a guest (a random id in a cookie) until they sign in.
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True, nullable=True)
    guest_id: Mapped[str | None] = mapped_column(String(32), index=True, nullable=True)
    game_key: Mapped[str] = mapped_column(String(64))
    puzzle_date: Mapped[date] = mapped_column(Date)
    puzzle: Mapped[int] = mapped_column(Integer)
    answer_id: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), default="playing")  # playing | won | lost
    # False for guest games, and for a guest game claimed by an account at sign-in: they never score.
    scored: Mapped[bool] = mapped_column(Boolean, default=True)
    hint_used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class GuessRow(Base):
    __tablename__ = "game_guesses"
    __table_args__ = (
        UniqueConstraint("game_id", "seq", name="uq_guess_seq"),
        UniqueConstraint("game_id", "building_id", name="uq_guess_building"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[int] = mapped_column(ForeignKey("games.id"), index=True)
    seq: Mapped[int] = mapped_column(Integer)
    building_id: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class ScoreRow(Base):
    """A result for any game, not just Westerndle: who, which game, which day, points, and free-form details.

    Real scores only. Stats imported from a browser live in imported_stats, so a leaderboard
    built on this table can never include them.
    """

    __tablename__ = "scores"
    __table_args__ = (
        UniqueConstraint("user_id", "game_key", "puzzle_date", name="uq_one_score_per_user_key_day"),
        Index("ix_scores_key_date", "game_key", "puzzle_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    game_key: Mapped[str] = mapped_column(String(64))
    puzzle_date: Mapped[date] = mapped_column(Date)
    points: Mapped[int] = mapped_column(Integer)
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class FeedbackRow(Base):
    """A message from a player through the in-app feedback form."""

    __tablename__ = "feedback"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    category: Mapped[str] = mapped_column(String(16))  # bug | data | idea | other
    message: Mapped[str] = mapped_column(String(2000))
    contact: Mapped[str | None] = mapped_column(String(255), nullable=True)  # only if the player offered one
    context: Mapped[dict] = mapped_column(JSON, default=dict)  # which screen and puzzle they were on
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class ImportedStatsRow(Base):
    """Streaks and stats a player had saved in their browser before signing in. One import per user."""

    __tablename__ = "imported_stats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    payload: Mapped[dict] = mapped_column(JSON)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


def make_engine(url: str | None = None):
    url = url or os.environ.get("DATABASE_URL", "sqlite:///./westerndle.db")
    # Accept the plain postgres:// URLs most hosts hand out.
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://"):]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    kwargs = {"connect_args": {"check_same_thread": False}} if url.startswith("sqlite") else {"pool_pre_ping": True}
    return create_engine(url, **kwargs)


def init_db(engine, data_file: Path = DATA_FILE) -> None:
    """Create tables and load the building list from the JSON file.

    The buildings table is only a copy of the file, so it is dropped and rebuilt
    on every start: schema changes and removed buildings need no migration.
    The plays table holds real player results and is never dropped.
    """
    buildings = json.loads(data_file.read_text())["buildings"]
    BuildingRow.__table__.drop(engine, checkfirst=True)
    Base.metadata.create_all(engine)
    _add_missing_columns(engine)
    with Session(engine) as s, s.begin():
        s.add_all(
            BuildingRow(
                id=b["id"],
                name=b["name"],
                aliases=b.get("aliases", []),
                lat=b["lat"],
                lon=b["lon"],
                zone=b["zone"],
                category=b["category"],
                year_built=b.get("year_built"),
                size_sqft=b.get("size_sqft"),
                photo=b.get("photo"),
                photo_credit=b.get("photo_credit"),
                photo_source=b.get("photo_source"),
                photo_focus=b.get("photo_focus"),
                photo_mode=b.get("photo_mode", True),
            )
            for b in buildings
        )


def _add_missing_columns(engine) -> None:
    """Bring an older plays table up to date. create_all() makes new tables but never adds columns."""
    columns = {c["name"] for c in inspect(engine).get_columns("plays")}
    if "mode" not in columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE plays ADD COLUMN mode VARCHAR(16) NOT NULL DEFAULT 'daily'"))


def session_factory(engine):
    return sessionmaker(engine, expire_on_commit=False)


def play_stats(s: Session, puzzle: int, max_guesses: int, mode: str = "daily") -> dict:
    rows = s.execute(
        select(PlayRow.won, PlayRow.guesses, func.count()).where(PlayRow.puzzle == puzzle, PlayRow.mode == mode).group_by(PlayRow.won, PlayRow.guesses)
    ).all()
    distribution = [0] * max_guesses
    plays = wins = 0
    for won, guesses, count in rows:
        plays += count
        if won:
            wins += count
            if 1 <= guesses <= max_guesses:
                distribution[guesses - 1] += count
    return {"puzzle": puzzle, "mode": mode, "plays": plays, "wins": wins, "distribution": distribution}
