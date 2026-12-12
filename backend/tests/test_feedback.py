"""The feedback form and the admin inbox."""

import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db import FeedbackRow
from app.main import create_app
from tests.test_accounts import fake_google, login


@pytest.fixture()
def app(tmp_path):
    url = os.environ.get("TEST_DATABASE_URL", f"sqlite:///{tmp_path}/t.db")
    application = create_app(
        url, static_dir=tmp_path / "x", photo_dir=tmp_path / "p", google_client_id="test-client",
        google_verifier=fake_google, admin_emails="Boss@Example.com, other@example.com",
    )
    with TestClient(application):
        yield application
    if url.startswith("postgresql"):
        from app.db import Base, make_engine

        Base.metadata.drop_all(make_engine(url))


def send(c, **over):
    body = {"category": "idea", "message": "Please add the Thames river.", "context": {"screen": "menu", "puzzle": 103}, **over}
    return c.post("/api/feedback", json=body)


def stored(app):
    with app.state.Session() as s:
        return s.scalars(select(FeedbackRow).order_by(FeedbackRow.id)).all()


def test_a_guest_can_send_feedback(app):
    assert send(TestClient(app)).status_code == 201
    row = stored(app)[0]
    assert (row.category, row.user_id, row.contact) == ("idea", None, None)
    assert row.message == "Please add the Thames river." and row.context == {"screen": "menu", "puzzle": 103}


def test_signed_in_feedback_is_tied_to_the_account_and_can_ask_for_a_reply(app):
    c = login(app, "alice")
    assert send(c, reply_to_account=True).status_code == 201
    assert send(c, contact="  @alice on insta ").status_code == 201
    a, b = stored(app)
    assert a.user_id == b.user_id is not None
    assert a.contact == "alice@example.com" and b.contact == "@alice on insta"


@pytest.mark.parametrize("bad", [{"message": "hi"}, {"message": "x" * 2001}, {"category": "rant"}, {"contact": "c" * 256}])
def test_bad_feedback_is_refused(app, bad):
    assert send(TestClient(app), **bad).status_code == 422
    assert stored(app) == []


def test_the_decoy_field_catches_bots_without_telling_them(app):
    assert send(TestClient(app), website="http://spam.example").status_code == 201
    assert stored(app) == []


def test_one_sender_cant_flood_the_inbox(app):
    c = TestClient(app)
    codes = [send(c, message=f"message number {i}").status_code for i in range(7)]
    assert codes == [201] * 5 + [429] * 2 and len(stored(app)) == 5
    other = TestClient(app)
    assert send(other, ).status_code == 429  # a cookie-less visitor on the same network address shares the limit
    assert other.post("/api/feedback", json={"category": "idea", "message": "from somewhere else"}, headers={"x-forwarded-for": "9.9.9.9"}).status_code == 201


def test_cross_site_posts_are_refused(app):
    assert TestClient(app).post("/api/feedback", json={"category": "bug", "message": "hello there"}, headers={"origin": "https://evil.example"}).status_code == 403


def test_only_admins_can_read_the_inbox(app):
    send(TestClient(app), message="first note"), send(login(app, "alice"), message="second note", category="bug")
    assert TestClient(app).get("/api/admin/feedback").status_code == 401
    assert login(app, "alice").get("/api/admin/feedback").status_code == 403
    boss = login(app, "boss")  # boss@example.com, matched without regard to case
    assert boss.get("/api/me").json()["isAdmin"] is True and login(app, "alice").get("/api/me").json()["isAdmin"] is False
    rows = boss.get("/api/admin/feedback").json()
    assert [r["message"] for r in rows] == ["second note", "first note"]  # newest first
    assert rows[0]["from"] == "alice@example.com" and rows[1]["from"] is None and rows[0]["category"] == "bug"


def test_nobody_is_an_admin_unless_configured(tmp_path, monkeypatch):
    monkeypatch.delenv("ADMIN_EMAILS", raising=False)
    with TestClient(create_app(f"sqlite:///{tmp_path}/n.db", static_dir=tmp_path / "x", photo_dir=tmp_path / "p", google_client_id="t", google_verifier=fake_google)) as c:
        c.post("/api/auth/google", json={"credential": "user:boss"})
        assert c.get("/api/me").json()["isAdmin"] is False and c.get("/api/admin/feedback").status_code == 403
