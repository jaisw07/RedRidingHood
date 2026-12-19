from app import main
from app.main import SlidingWindow, app
from fastapi.testclient import TestClient


def test_window_allows_up_to_limit_then_blocks():
    w = SlidingWindow(3600)
    assert all(w.hit("a", 2, now=t) for t in (0, 1))
    assert not w.hit("a", 2, now=2)
    assert w.hit("b", 2, now=2)  # per key


def test_window_frees_slots_after_an_hour():
    w = SlidingWindow(3600)
    w.hit("a", 1, now=0)
    assert not w.hit("a", 1, now=3599)
    assert w.hit("a", 1, now=3601)


def test_mcp_is_rate_limited_per_ip(monkeypatch):
    monkeypatch.setattr(main.settings, "mcp_requests_per_ip_per_hour", 0)
    monkeypatch.setattr(main, "_mcp_hits", SlidingWindow(3600))
    r = TestClient(app).post("/mcp/", json={}, headers={"x-forwarded-for": "9.9.9.9"})
    assert r.status_code == 429


def test_rate_limit_leaves_other_routes_alone(monkeypatch):
    monkeypatch.setattr(main.settings, "mcp_requests_per_ip_per_hour", 0)
    assert TestClient(app).get("/health").status_code == 200
