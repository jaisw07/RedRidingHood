"""The fix loop wired as a real LangGraph graph, with a fake model and a fake sandbox (no quota, no GitHub)."""

import asyncio
from typing import ClassVar

import app.fixer as fixer_mod
import pytest
from app.graph import State
from app.schemas import Edit, FixProposal
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph

SRC = "def mean(xs):\n    return sum(xs) / len(xs)\n"


class FakeModel:
    def __init__(self, proposals):
        self.proposals = list(proposals)

    async def ainvoke(self, msgs):
        return {"parsed": self.proposals.pop(0), "raw": None}


class FakeSandbox:
    """CI results in order: each entry is (conclusion, log lines)."""

    results: ClassVar[list] = []
    commits: ClassVar[list] = []
    resets: ClassVar[list] = []

    def __init__(self):
        self.read = None

    async def aclose(self):
        pass

    async def commit(self, fork, branch, parent, changes, message):
        FakeSandbox.commits.append((parent, [c.path for c in changes]))
        return f"sha{len(FakeSandbox.commits)}"

    async def start_ci(self, fork, wf, branch):
        return "workflow_dispatch"

    async def find_run(self, fork, sha):
        return {"id": len(FakeSandbox.commits), "html_url": f"https://ci/{sha}"}

    async def run_status(self, fork, run_id):
        concl, _ = FakeSandbox.results[run_id - 1]
        return {"status": "completed", "conclusion": concl}, [{"name": "test", "id": run_id, "conclusion": concl, "steps": []}]

    async def failed_log(self, fork, jobs):
        return "test", FakeSandbox.results[jobs[0]["id"] - 1][1]

    async def cancel_run(self, fork, run_id):
        pass

    async def reset_branch(self, fork, branch, sha):
        FakeSandbox.resets.append(sha)


def build(proposals, monkeypatch):
    monkeypatch.setattr(fixer_mod, "Sandbox", FakeSandbox)

    async def no_review(*a, **k):
        return []

    monkeypatch.setattr(fixer_mod, "review", no_review)
    model = FakeModel(proposals)
    fx = fixer_mod.make_fix_nodes(lambda schema=None: model, lambda raw: 100)
    g = StateGraph(State)
    for n in ("fixer", "policy", "patch_approval", "push", "wait_ci", "judge", "review_patch", "finish", "paused"):
        g.add_node(n, fx[n])
    g.add_edge(START, "fixer")
    g.add_conditional_edges("fixer", fx["route_fixer"], ["policy", "judge", "paused"])
    g.add_conditional_edges("paused", fx["route_paused"], ["fixer", "finish"])
    g.add_conditional_edges("policy", fx["route_policy"], ["fixer", "judge", "patch_approval", "push"])
    g.add_conditional_edges("patch_approval", fx["route_patch_approval"], ["push", "judge", "finish"])
    g.add_conditional_edges("push", fx["route_push"], ["wait_ci", "finish"])
    g.add_edge("wait_ci", "judge")
    g.add_conditional_edges("judge", fx["route_judge"], ["fixer", "review_patch", "finish"])
    g.add_conditional_edges("review_patch", fx["route_review"], ["fixer", "finish"])
    g.add_edge("finish", END)
    return g.compile(checkpointer=MemorySaver())


START_STATE = {
    "run_url": "https://github.com/o/r/actions/runs/1",
    "verdict": {"category": "regression", "confidence": "high", "summary": "s", "root_cause": "r", "evidence_ids": []},
    "fix_plan": {"summary": "guard empty input", "steps": ["fix mean"], "files": ["pkg/calc.py"]},
    "fix_files": {"pkg/calc.py": SRC},
    "fix_base": {"pkg/calc.py": SRC},
    "fix_started_at": 10**12,  # far future: the clock never runs out in the test
    "attempts": [],
    "sandbox": {"upstream": "o/r", "fork": "bot/r", "branch": "rrh/j1", "failing_sha": "f0", "head": "f0",
                "workflow": ".github/workflows/ci.yml", "user_branch": "feat"},
}

FAIL_A = ["E   AssertionError: assert 1 == 2", "##[error]Process completed with exit code 1."]
FAIL_B = ["E   ZeroDivisionError: division by zero", "##[error]Process completed with exit code 1."]


def edit(old, new):
    return FixProposal(edits=[Edit(path="pkg/calc.py", old=old, new=new, reason="fix")], note=new)


async def run(graph, state=START_STATE):
    events = []
    cfg = {"configurable": {"thread_id": "t"}, "recursion_limit": 60}
    async for ch in graph.astream(state, cfg, stream_mode="custom"):
        events.append(ch)
    return events, (await graph.aget_state(cfg))


@pytest.fixture(autouse=True)
def reset():
    FakeSandbox.results, FakeSandbox.commits, FakeSandbox.resets = [], [], []


def test_a_failed_attempt_replans_on_top_of_it_and_a_pass_gives_a_compare_link(monkeypatch):
    FakeSandbox.results = [("failure", FAIL_A), ("success", [])]
    g = build([edit("sum(xs) / len(xs)", "sum(xs) / max(len(xs), 1)"), edit("max(len(xs), 1)", "(len(xs) or 1)")], monkeypatch)
    events, _ = asyncio.run(run(g))
    res = next(e for e in events if e["type"] == "fix_result")
    assert res["status"] == "passed"
    assert res["compare_url"] == "https://github.com/o/r/compare/feat...bot:r:rrh/j1"
    # attempt 2 is committed on top of attempt 1 (restore points stack)
    assert FakeSandbox.commits == [("f0", ["pkg/calc.py"]), ("sha1", ["pkg/calc.py"])]
    assert "(len(xs) or 1)" in res["diff"] and [a["passed"] for a in res["attempts"]] == [False, True]


def test_the_same_error_twice_in_a_row_stops_the_loop(monkeypatch):
    FakeSandbox.results = [("failure", FAIL_A), ("failure", FAIL_A)]
    g = build([edit("sum(xs)", "sum(list(xs))"), edit("len(xs)", "len(list(xs))")], monkeypatch)
    events, _ = asyncio.run(run(g))
    res = next(e for e in events if e["type"] == "fix_result")
    assert res["status"] == "stopped" and "same error" in res["reason"] and "compare_url" not in res


def test_a_patch_touching_a_test_file_is_sent_back_then_stopped_never_pushed(monkeypatch):
    bad = FixProposal(edits=[Edit(path="tests/test_calc.py", old="", new="x = 1\n", reason="cheat")])
    g = build([bad, bad, bad, bad, bad, bad], monkeypatch)
    events, _ = asyncio.run(run(g))
    assert FakeSandbox.commits == []
    assert any(e["type"] == "policy" and e["blocked"] for e in events)
    assert next(e for e in events if e["type"] == "fix_result")["status"] == "stopped"


def test_a_file_outside_the_plan_waits_for_a_human(monkeypatch):
    off = FixProposal(edits=[Edit(path="pkg/other.py", old="", new="X = 1\n", reason="helper")])
    g = build([off], monkeypatch)
    _, st = asyncio.run(run(g))
    assert st.interrupts and st.interrupts[0].value["proposal"]["kind"] == "patch"
    assert "pkg/other.py" in st.interrupts[0].value["proposal"]["detail"]
    assert FakeSandbox.commits == []


def test_switching_to_each_push_mid_run_asks_before_the_next_push(monkeypatch):
    from app.modes import MODES

    FakeSandbox.results = [("success", [])]
    g = build([edit("sum(xs) / len(xs)", "sum(xs) / max(len(xs), 1)")], monkeypatch)
    monkeypatch.setitem(MODES, "j1", "each_push")  # the state still says "plan"
    _, st = asyncio.run(run(g, {**START_STATE, "job_id": "j1", "approval_mode": "plan"}))
    assert st.interrupts and "approve each push" in st.interrupts[0].value["proposal"]["detail"]
    assert FakeSandbox.commits == []


def test_pause_then_restore_to_the_failing_commit_and_resume(monkeypatch):
    from app.modes import PAUSE
    from langgraph.types import Command

    FakeSandbox.results = [("failure", FAIL_A), ("success", [])]
    g = build([edit("sum(xs) / len(xs)", "sum(xs) / max(len(xs), 1)"), edit("sum(xs) / len(xs)", "sum(xs) / (len(xs) or 1)")],
              monkeypatch)
    cfg = {"configurable": {"thread_id": "p"}, "recursion_limit": 60}

    async def go():
        seen = []
        # attempt 1 fails; the user presses pause during its CI wait
        async for ch in g.astream({**START_STATE, "job_id": "jp"}, cfg, stream_mode="custom"):
            seen.append(ch)
            if ch["type"] == "ci_result":
                PAUSE.add("jp")
        st = await g.aget_state(cfg)
        assert st.interrupts and st.interrupts[0].value["proposal"]["kind"] == "paused"
        opts = st.interrupts[0].value["proposal"]["options"]
        assert opts == ["resume", "stop", "restore_0", "restore_1"]
        async for ch in g.astream(Command(resume={"choice": "restore_0"}), cfg, stream_mode="custom"):
            seen.append(ch)
        return seen

    events = asyncio.run(go())
    assert FakeSandbox.resets == ["f0"]
    assert any(e["type"] == "restored" and e["n"] == 0 for e in events)
    # attempt 2 starts again from the failing commit, on the original source
    assert FakeSandbox.commits[1][0] == "f0"
    res = next(e for e in events if e["type"] == "fix_result")
    assert res["status"] == "passed" and "(len(xs) or 1)" in res["diff"] and "max(" not in res["diff"]


# ------------------------------------------------------------ rejected patches go back to the fixer with the reasons


def _votes(*votes):
    from app.schemas import MemberResult, PanelVote

    return [MemberResult(member=f"m{i}", family=f"f{i}", model="x", vote=PanelVote(vote=v, unsafe=u, reason=r))
            for i, (v, u, r) in enumerate(votes)]


class SpyModel(FakeModel):
    """Also keeps the prompts, to check what the fixer was told."""

    def __init__(self, proposals):
        super().__init__(proposals)
        self.prompts = []

    async def ainvoke(self, msgs):
        self.prompts.append(msgs[-1].content)
        return await super().ainvoke(msgs)


def build_with_panel(proposals, panels, monkeypatch):
    g = build([], monkeypatch)  # patches Sandbox
    queue = list(panels)

    async def fake_review(*a, **k):
        return queue.pop(0) if queue else []

    monkeypatch.setattr(fixer_mod, "review", fake_review)
    model = SpyModel(proposals)
    fx = fixer_mod.make_fix_nodes(lambda schema=None: model, lambda raw: 100)
    g = StateGraph(State)
    for n in ("fixer", "policy", "patch_approval", "push", "wait_ci", "judge", "review_patch", "finish", "paused"):
        g.add_node(n, fx[n])
    g.add_edge(START, "fixer")
    g.add_conditional_edges("fixer", fx["route_fixer"], ["policy", "judge", "paused"])
    g.add_conditional_edges("paused", fx["route_paused"], ["fixer", "finish"])
    g.add_conditional_edges("policy", fx["route_policy"], ["fixer", "judge", "patch_approval", "push"])
    g.add_conditional_edges("patch_approval", fx["route_patch_approval"], ["push", "judge", "finish"])
    g.add_conditional_edges("push", fx["route_push"], ["wait_ci", "finish"])
    g.add_edge("wait_ci", "judge")
    g.add_conditional_edges("judge", fx["route_judge"], ["fixer", "review_patch", "finish"])
    g.add_conditional_edges("review_patch", fx["route_review"], ["fixer", "finish"])
    g.add_edge("finish", END)
    return g.compile(checkpointer=MemorySaver()), model


def test_a_panel_rejection_sends_the_reasons_to_the_next_attempt(monkeypatch):
    FakeSandbox.results = [("success", []), ("success", [])]
    reject = _votes(("reject", False, "It special-cases the test input."), ("reject", False, "Hides the error."), ("approve", False, "ok"))
    approve = _votes(("approve", False, "ok"), ("approve", False, "ok"))
    g, model = build_with_panel(
        [edit("sum(xs) / len(xs)", "sum(xs) / 2"), edit("sum(xs) / 2", "sum(xs) / max(len(xs), 1)")], [reject, approve], monkeypatch
    )
    events, _ = asyncio.run(run(g))
    res = next(e for e in events if e["type"] == "fix_result")
    assert res["status"] == "passed" and [a["passed"] for a in res["attempts"]] == [False, True]
    assert "panel rejected" in res["attempts"][0]["result"]
    assert "special-cases the test input" in model.prompts[1]  # attempt 2 was told why
    assert len(FakeSandbox.commits) == 2


def test_a_safety_veto_also_counts_as_a_rejection(monkeypatch):
    from app.panel import panel_rejected
    from app.schemas import PanelDecision

    d = PanelDecision(outcome="veto", reason="r", size=3, quorum=2, valid=3, approve=2, reject=1)
    assert panel_rejected(d)
    assert not panel_rejected(PanelDecision(outcome="split", reason="r", size=3, quorum=2, valid=3, approve=1, reject=1, unsure=1))
    assert not panel_rejected(PanelDecision(outcome="inconclusive", reason="r", size=3, quorum=2, valid=1, reject=1))


def test_two_panel_rejections_in_a_row_stop_the_loop(monkeypatch):
    FakeSandbox.results = [("success", []), ("success", [])]
    reject = _votes(("reject", False, "bad"), ("reject", False, "bad"))
    g, _ = build_with_panel(
        [edit("sum(xs) / len(xs)", "sum(xs) / 2"), edit("sum(xs) / 2", "sum(xs) / 3")], [reject, reject], monkeypatch
    )
    events, _ = asyncio.run(run(g))
    res = next(e for e in events if e["type"] == "fix_result")
    assert res["status"] == "stopped" and "rejected two patches in a row" in res["reason"]
    assert "compare_url" not in res


def test_the_user_can_reject_a_patch_with_a_reason_and_the_fixer_tries_again(monkeypatch):
    from langgraph.types import Command

    FakeSandbox.results = [("success", [])]
    off = FixProposal(edits=[Edit(path="pkg/other.py", old="", new="X = 1\n", reason="helper")], note="add helper")
    good = edit("sum(xs) / len(xs)", "sum(xs) / max(len(xs), 1)")
    g, model = build_with_panel([off, good], [], monkeypatch)
    cfg = {"configurable": {"thread_id": "u"}, "recursion_limit": 60}

    async def go():
        async for _ in g.astream(START_STATE, cfg, stream_mode="custom"):
            pass
        st = await g.aget_state(cfg)
        assert st.interrupts[0].value["proposal"]["options"] == ["approve", "retry", "reject"]
        seen = []
        async for ch in g.astream(Command(resume={"choice": "retry", "note": "Keep it inside calc.py"}), cfg, stream_mode="custom"):
            seen.append(ch)
        return seen

    events = asyncio.run(go())
    assert "Keep it inside calc.py" in model.prompts[1]
    res = next(e for e in events if e["type"] == "fix_result")
    assert res["status"] == "passed" and [a["passed"] for a in res["attempts"]] == [False, True]
    assert FakeSandbox.commits == [("f0", ["pkg/calc.py"])]  # the rejected patch was never pushed
