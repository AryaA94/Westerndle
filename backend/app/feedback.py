"""Feedback: a short form that lands in the database, and an inbox for the admins."""

from __future__ import annotations

import time
from typing import Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from .accounts import check_origin, is_admin, owner_of, session_user
from .db import FeedbackRow, UserRow

LIMIT_PER_HOUR = 5


class FeedbackIn(BaseModel):
    category: Literal["bug", "data", "idea", "other"]
    message: str = Field(min_length=3, max_length=2000)
    contact: str | None = Field(default=None, max_length=255)
    reply_to_account: bool = False  # use the signed-in player's email as the way to reply
    context: dict[str, str | int | None] = Field(default_factory=dict, max_length=12)
    website: str | None = Field(default=None, max_length=200)  # a decoy field: people leave it empty, bots fill it in


def register_feedback(app, Session) -> None:
    recent: dict[str, list[float]] = {}  # who sent what recently, to keep one person from flooding the inbox

    def sender_key(request: Request, user: UserRow | None) -> str:
        if user is not None:
            return f"u{user.id}"
        _, gid = owner_of(request, Session)
        if gid:
            return f"g{gid}"
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        return f"ip{forwarded or (request.client.host if request.client else '')}"

    def allow(key: str) -> bool:
        now = time.time()
        hits = [t for t in recent.get(key, []) if now - t < 3600]
        if len(hits) >= LIMIT_PER_HOUR:
            recent[key] = hits
            return False
        recent[key] = hits + [now]
        if len(recent) > 5000:  # forget senders who haven't written in an hour
            for k in [k for k, v in recent.items() if not v or now - v[-1] >= 3600]:
                del recent[k]
        return True

    @app.post("/api/feedback", status_code=201)
    def send_feedback(body: FeedbackIn, request: Request):
        check_origin(request)
        if body.website:  # a bot: say thanks and keep nothing
            return {"ok": True}
        user = session_user(request, Session)
        if not allow(sender_key(request, user)):
            raise HTTPException(429, "That's a lot of feedback. Please try again in a while.")
        contact = (user.email if user is not None and body.reply_to_account else (body.contact or "").strip()) or None
        # Context is for the maintainers (which screen, which puzzle): keep it small and plain.
        context = {str(k)[:32]: (v[:64] if isinstance(v, str) else v) for k, v in list(body.context.items())[:12]}
        with Session() as s, s.begin():
            s.add(FeedbackRow(
                user_id=user.id if user is not None else None,
                category=body.category,
                message=body.message.strip(),
                contact=contact,
                context=context,
                user_agent=(request.headers.get("user-agent") or "")[:255] or None,
            ))
        return {"ok": True}

    @app.get("/api/admin/feedback")
    def feedback_inbox(request: Request, limit: int = 200):
        user = session_user(request, Session)
        if user is None:
            raise HTTPException(401, "sign in first")
        if not is_admin(request, user):
            raise HTTPException(403, "this is for the site's admins")
        with Session() as s:
            rows = s.execute(
                select(FeedbackRow, UserRow.email).join(UserRow, UserRow.id == FeedbackRow.user_id, isouter=True)
                .order_by(FeedbackRow.created_at.desc(), FeedbackRow.id.desc()).limit(max(1, min(limit, 500)))
            ).all()
        return [
            {"id": r.id, "category": r.category, "message": r.message, "contact": r.contact, "context": r.context,
             "from": email, "createdAt": r.created_at.isoformat(), "userAgent": r.user_agent}
            for r, email in rows
        ]
