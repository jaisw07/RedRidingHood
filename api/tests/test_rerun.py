"""Rerun to confirm: the pure outcome rule, and the node on a fake sandbox (no GitHub)."""

import asyncio
from types import SimpleNamespace
from typing import ClassVar

import app.rerun as rerun_mod
from app.graph import State
from app.rerun import rerun_outcome
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph


def test_pass_raises_confidence():
    out = rerun_outcome("flaky", "medium", [{"conclusion": "success"}])
    assert out["passed"] and out["confidence"] == "high"


def test_fail_then_pass_counts_as_pass():
    out = rerun_outcome("infra", "low", [{"conclusion": "failure"}, {"conclusion": "success"}])
    assert out["passed"] and out["confidence"] == "medium"
    assert "rerun" in out["text"]


def test_fail_keeps_confidence():
    out = rerun_outcome("flaky", "high", [{"conclusion": "failure"}, {"conclusion": "failure"}])
    assert not out["passed"] and out["confidence"] == "high"


class FakeSandbox:
    conclusions: ClassVar[list[str]] = []
    reruns: ClassVar[list] = []

    def __init__(self):
        self.i = 0

    async def aclose(self):
        pass

    async def fork_for(self, up):
        return "bot/wolfpack"

    async def reset_branch(self, fork, branch, sha):
        pass

    async def start_ci(self, fork, wf, branch):
        return "workflow_dispatch"

    async def find_run(self, fork, sha, since=None):
        return {"id": 7, "html_url": "https://ci/7"}

    async def rerun_failed(self, repo, run_id):
        FakeSandbox.reruns.append((repo, run_id))

    async def wait_run(self, repo, run_id, on_tick, min_attempt=1):
        concl = FakeSandbox.conclusions[self.i]
        self.i += 1
        on_tick({"status": "completed"}, [], 1)
        return {"conclusion": concl, "run_attempt": min_attempt, "html_url": "https://ci/7"}, []


class FakeGitHub:
    async def aclose(self):
        pass


def run_node(conclusions, monkeypatch):
    FakeSandbox.conclusions = conclusions
    FakeSandbox.reruns = []
    monkeypatch.setattr(rerun_mod, "Sandbox", FakeSandbox)
    monkeypatch.setattr(rerun_mod, "GitHub", FakeGitHub)
    ctx = SimpleNamespace(ref=SimpleNamespace(full="me/wolfpack", run_id=1), run={"head_sha": "abc1234", "path": "ci.yml"})

    async def get(gh, url):
        return ctx

    monkeypatch.setattr(rerun_mod._Ctx, "get", get)
    node, route = rerun_mod.make_rerun_node()
    g = StateGraph(State)
    g.add_node("rerun", node)
    g.add_edge(START, "rerun")
    g.add_conditional_edges("rerun", route, {"investigator": END, "end": END})
    graph = g.compile(checkpointer=MemorySaver())
    state = {
        "run_url": "https://github.com/me/wolfpack/actions/runs/1",
        "job_id": "j1",
        "decision": {"choice": "simulate_on_fork"},
        "verdict": {"category": "infra", "confidence": "medium", "evidence_ids": ["ev_1"]},
    }
    cfg = {"configurable": {"thread_id": "t"}}

    async def go():
        events = [c async for c in graph.astream(state, cfg, stream_mode="custom")]
        return events, (await graph.aget_state(cfg)).values

    return asyncio.run(go()), route


def test_fork_fail_then_rerun_pass(monkeypatch):
    (events, values), route = run_node(["failure", "success"], monkeypatch)
    assert FakeSandbox.reruns == [("bot/wolfpack", 7)]
    res = next(e for e in events if e["type"] == "rerun_result")
    assert res["passed"] and values["verdict"]["confidence"] == "high"
    assert res["evidence_id"] in values["verdict"]["evidence_ids"]
    assert res["evidence_id"] in values["evidence"]
    assert route(values) == "end"


def test_fork_fails_twice_replans(monkeypatch):
    (_, values), route = run_node(["failure", "failure"], monkeypatch)
    assert values["rerun"]["status"] == "failed"
    assert values["steps"] == 0
    assert route(values) == "investigator"


def test_first_run_passes_no_rerun(monkeypatch):
    (_, values), _ = run_node(["success"], monkeypatch)
    assert FakeSandbox.reruns == []
    assert values["rerun"]["status"] == "passed"
