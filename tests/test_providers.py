"""Provider failover with mocked APIs: no network, no credits spent."""
import json
import os

import pytest

from server import agent as A
from server import providers as PV

RULES = {"ok": True, "state": "GHZ", "n": 3, "topo": "line", "goal": "cnot", "debug": False, "notes": []}
NOISE = {"p1": .001, "p2": .02, "ro": .02}


class FakeAPIError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.message, self.status = code, msg, ""


def good_report(self):
    """What a well-behaved model would do, through the real tool handlers (so Qiskit still checks it)."""
    self.t_set_task({"supported": True, "state": "GHZ", "qubits": 3, "chip": "line", "goal": "cnot", "debug": False,
                     "assumptions": "", "reason": ""})
    chain = [{"t": "h", "q": [0]}, {"t": "cx", "q": [0, 1]}, {"t": "cx", "q": [1, 2]}]
    self.t_test_circuit({"gates": chain, "purpose": "draft"})
    self.t_submit_report({"circuit": chain, "rewrites": [], "diagnosis": "", "mitigation": "readout",
                          "mitigation_reason": "readout dominates", "notes": {"plan": "p", "generate": "g", "analyze": "a", "refine": "r"}})


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    PV.HEALTH.__init__()
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setenv("XAI_API_KEY", "test-xai-key")
    monkeypatch.setenv("XAI_MODEL", "grok-test")
    monkeypatch.setenv("LLM_PRIMARY_PROVIDER", "gemini")   # these tests exercise Gemini-first failover; the shipped default is Grok first
    monkeypatch.setenv("LLM_FALLBACK_PROVIDER", "grok")
    monkeypatch.setattr(A.time, "sleep", lambda s: None)
    yield


def run():
    return A.solve("3-qubit GHZ on a line", RULES, NOISE, 512, None, 1000, None, True)


def test_classify_http():
    assert PV.classify_http(429, "Resource exhausted, quota per minute") == "rate_limit"
    assert PV.classify_http(429, "quota exceeded per day") == "quota"
    assert PV.classify_http(401, "bad key") == "auth"
    assert PV.classify_http(403, "insufficient credits on team") == "credits"
    assert PV.classify_http(503, "") == "server"
    assert PV.classify_http(404, "") == "model"
    assert PV.classify(TimeoutError("x")).kind == "timeout"
    assert PV.classify(json.JSONDecodeError("x", "y", 0)).kind == "bad_output"


def test_gemini_success(monkeypatch):
    monkeypatch.setattr(A.GeminiAgent, "run", good_report)
    o = run()
    assert o["ok"] and o["via"] == "gemini" and o["llm"]["provider"] == "gemini" and o["draft_by"] == "Gemini"


def test_gemini_rate_limit_fails_over_to_grok(monkeypatch):
    calls = {"g": 0}

    def gem(self):
        calls["g"] += 1
        raise FakeAPIError(429, "RESOURCE_EXHAUSTED quota per minute")
    monkeypatch.setattr(A.GeminiAgent, "run", gem)
    monkeypatch.setattr(A.GrokAgent, "run", lambda self: (setattr(self, "model", "grok-test"), good_report(self)))
    o = run()
    assert o["via"] == "grok" and o["llm"]["provider"] == "grok" and o["llm"]["fallback_from"] == ["gemini"]
    assert o["draft_by"] == "Grok" and calls["g"] == 1  # rate limit: switch at once, no retry on the same provider
    assert o["llm"]["attempts"][0]["error_kind"] == "rate_limit"
    # breaker: the next run skips Gemini without calling it
    o2 = run()
    assert calls["g"] == 1 and o2["via"] == "grok" and o2["llm"]["attempts"][0]["status"] == "skipped"


def test_invalid_key_not_retried(monkeypatch):
    calls = {"g": 0}

    def gem(self):
        calls["g"] += 1
        raise FakeAPIError(401, "API key not valid")
    monkeypatch.setattr(A.GeminiAgent, "run", gem)
    monkeypatch.setattr(A.GrokAgent, "run", good_report)
    o = run()
    assert calls["g"] == 1 and o["via"] == "grok" and o["llm"]["attempts"][0]["error_kind"] == "auth"


def test_timeout_retried_once_then_fallback(monkeypatch):
    calls = {"g": 0}

    def gem(self):
        calls["g"] += 1
        raise TimeoutError("read timed out")
    monkeypatch.setattr(A.GeminiAgent, "run", gem)
    monkeypatch.setattr(A.GrokAgent, "run", good_report)
    o = run()
    assert calls["g"] == 2 and o["via"] == "grok"


def test_both_fail_uses_rules_and_says_so(monkeypatch):
    monkeypatch.setattr(A.GeminiAgent, "run", lambda self: (_ for _ in ()).throw(FakeAPIError(503, "unavailable")))
    monkeypatch.setattr(A.GrokAgent, "run", lambda self: (_ for _ in ()).throw(FakeAPIError(402, "no credits")))
    o = run()
    assert o["ok"] and o["via"] == "rules" and o["llm"]["provider"] is None and o["llm"]["status"] == "failed"
    assert "deterministic rules" in o["llm"]["error"] and o["draft_by"].startswith("rules")
    assert o["mit"]["by"] == "rules"  # nothing is credited to a model that did not answer


def test_no_keys_rules_only(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY")
    monkeypatch.delenv("XAI_API_KEY")
    o = run()
    assert o["via"] == "rules" and o["llm"]["status"] == "off"


def test_grok_only_configured(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY")
    monkeypatch.setattr(A.GrokAgent, "run", good_report)
    o = run()
    assert o["via"] == "grok" and o["llm"]["attempts"][0] == {"provider": "gemini", "status": "skipped", "why": "no GEMINI_API_KEY set"}


def test_invalid_llm_circuit_is_overruled(monkeypatch):
    def liar(self):
        good_report(self)
        self.report = {**self.report, "circuit": [{"t": "x", "q": [0]}, {"t": "h", "q": [0]}, {"t": "cx", "q": [0, 1]}, {"t": "cx", "q": [1, 2]}]}
    monkeypatch.setattr(A.GeminiAgent, "run", liar)
    o = run()
    assert o["via"] == "gemini" and o["draft_by"].startswith("rules")  # wrong-phase state rejected by Qiskit


def test_grok_tool_loop_over_http_mock(monkeypatch):
    """The real GrokAgent.run against a fake OpenAI-compatible server reply sequence."""
    chain = [{"t": "h", "q": [0]}, {"t": "cx", "q": [0, 1]}, {"t": "cx", "q": [1, 2]}]
    script = [
        [("set_task", {"supported": True, "state": "GHZ", "qubits": 3, "chip": "line", "goal": "cnot", "debug": False, "assumptions": "", "reason": ""})],
        [("test_circuit", {"gates": chain, "purpose": "draft"})],
        [("submit_report", {"circuit": chain, "rewrites": [], "diagnosis": "", "mitigation": "none", "mitigation_reason": "low noise",
                            "notes": {"plan": "a", "generate": "b", "analyze": "c", "refine": "d"}})],
    ]
    seen = []

    def fake_chat(model, messages, tools, timeout):
        seen.append(messages[-1]["role"])
        step = script[len(seen) - 1]
        return {"choices": [{"message": {"role": "assistant", "content": "", "tool_calls": [
            {"id": f"c{len(seen)}{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}} for i, (n, a) in enumerate(step)]}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5}}
    monkeypatch.setattr(PV, "xai_chat", fake_chat)
    monkeypatch.setattr(A.GeminiAgent, "run", lambda self: (_ for _ in ()).throw(FakeAPIError(429, "quota exceeded per day")))
    o = run()
    assert o["via"] == "grok" and o["llm"]["model"] == "grok-test" and o["llm"]["usage"]["calls"] == 3
    assert seen == ["user", "tool", "tool"] and o["draft_by"] == "Grok"


def test_keys_never_leak_in_errors(monkeypatch):
    monkeypatch.setattr(A.GeminiAgent, "run", lambda self: (_ for _ in ()).throw(FakeAPIError(400, "bad key test-gemini-key")))
    monkeypatch.setattr(A.GrokAgent, "run", lambda self: (_ for _ in ()).throw(FakeAPIError(401, "key test-xai-key invalid")))
    o = run()
    blob = json.dumps(o)
    assert "test-gemini-key" not in blob and "test-xai-key" not in blob
