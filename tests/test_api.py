"""HTTP layer: health without secrets, validation, rate limit, full rules pipeline."""
from fastapi.testclient import TestClient

from server import app as appmod

c = TestClient(appmod.app)


def test_health_no_secrets(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "SECRET-G")
    monkeypatch.setenv("XAI_API_KEY", "SECRET-X")
    r = c.get("/api/health")
    assert r.status_code == 200
    j = r.json()
    assert j["llm"]["enabled"] and j["llm"]["provider"] == "grok" and "Gemini" in j["llm"]["label"]   # shipped default: Grok first, Gemini backup
    assert "SECRET" not in r.text


def test_agent_rules_end_to_end():
    body = {"prompt": "Create a 3-qubit GHZ state optimized for linear hardware connectivity", "llm": False, "shots": 1024,
            "rules": {"ok": True, "state": "GHZ", "n": 3, "topo": "line", "goal": "cnot", "debug": False, "notes": []}}
    r = c.post("/api/agent", json=body)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["ok"] and j["via"] == "rules" and j["llm"]["provider"] is None
    assert "OPENQASM 2.0" in j["qasm"] and j["versions"]["qiskit"]
    assert j["final"]["cx"] <= j["baseline"]["cx"]


def test_agent_bad_input():
    r = c.post("/api/agent", json={"prompt": "x" * 600})
    assert r.status_code == 422
    r = c.post("/api/maxcut", json={"edges": [[0, 0, 1]], "gamma": 1, "beta": 1, "gates": [{"t": "h", "q": [0]}], "final": [0]})
    assert r.status_code == 400 and "/" not in r.json()["detail"].replace("2-6", "").replace("0..10", "")


def test_body_too_large():
    r = c.post("/api/agent", content=b"x" * 300_000, headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_rate_limit(monkeypatch):
    monkeypatch.setattr(appmod, "RL_MAX", 2)
    appmod._RL.clear()
    h = {"x-forwarded-for": "203.0.113.9"}
    codes = [c.post("/api/agent", json={"prompt": "hi", "llm": False}, headers=h).status_code for _ in range(3)]
    assert codes[-1] == 429
    appmod._RL.clear()
