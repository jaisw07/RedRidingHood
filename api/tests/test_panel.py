"""Reviewer panel rules (PLAN.md §3): majority of valid votes, unsafe veto, quorum, retry-then-drop."""

import json

import pytest
from app.panel import Member, cap_confidence, decide, pick_members, review
from app.schemas import MemberResult, PanelVote, Verdict


def r(vote: str | None, unsafe: bool = False, name: str | None = None) -> MemberResult:
    n = name or f"m{id(object())}"
    if vote is None:
        return MemberResult(member=n, family=n, model=n, error="TIMEOUT")
    return MemberResult(member=n, family=n, model=n, vote=PanelVote(vote=vote, unsafe=unsafe, reason="because"))


# ------------------------------------------------------------------ decide


def test_unanimous_approve_passes():
    assert decide([r("approve"), r("approve"), r("approve")], 3).outcome == "pass"


def test_two_of_three_approve_passes():
    d = decide([r("approve"), r("approve"), r("reject")], 3)
    assert d.outcome == "pass" and (d.approve, d.reject, d.valid) == (2, 1, 3)


def test_single_unsafe_vetoes_unanimous_approval():
    d = decide([r("approve"), r("approve"), r("approve", unsafe=True, name="cautious")], 3)
    assert d.outcome == "veto"
    assert "cautious" in d.reason


def test_unsafe_on_a_reject_also_vetoes():
    assert decide([r("approve"), r("approve"), r("reject", unsafe=True)], 3).outcome == "veto"


def test_tie_is_split():
    assert decide([r("approve"), r("reject")], 2).outcome == "split"


def test_unsure_counts_against_majority():
    assert decide([r("approve"), r("unsure"), r("reject")], 3).outcome == "split"


def test_majority_reject_is_split_not_pass():
    assert decide([r("reject"), r("reject"), r("approve")], 3).outcome == "split"


def test_majority_counts_valid_votes_only():
    # One broken judge does not block the panel.
    d = decide([r("approve"), r("approve"), r(None)], 3)
    assert d.outcome == "pass" and d.valid == 2


def test_below_quorum_is_inconclusive():
    d = decide([r("approve"), r(None), r(None)], 3)
    assert d.outcome == "inconclusive" and d.quorum == 2
    assert "TIMEOUT" in d.reason


def test_no_votes_at_all_is_inconclusive():
    assert decide([r(None), r(None)], 2).outcome == "inconclusive"


def test_failed_member_cannot_veto():
    bad = MemberResult(member="x", family="x", model="x", error="BAD_JSON")
    assert decide([r("approve"), r("approve"), bad], 3).outcome == "pass"


def test_panel_of_one_has_quorum_one():
    d = decide([r("approve")], 1)
    assert d.outcome == "pass" and d.quorum == 1


def test_panel_of_one_reject_is_split():
    assert decide([r("reject")], 1).outcome == "split"


# ------------------------------------------------------------------ pick_members

ROSTER = [
    Member("gpt-oss", "groq", "openai/gpt-oss-120b", "gpt-oss"),
    Member("qwen", "groq", "qwen/qwen3.8-27b", "qwen"),
    Member("gpt-oss-small", "groq", "openai/gpt-oss-20b", "gpt-oss"),  # repeats a family
    Member("nemotron", "openrouter", "nvidia/nemotron", "nemotron"),
    Member("gemini", "gemini", "gemini-3.1-flash-lite", "gemini"),
]


def test_pick_skips_repeated_family():
    got = pick_members(ROSTER, 3, {"groq", "openrouter", "gemini"})
    assert [m.name for m in got] == ["gpt-oss", "qwen", "nemotron"]


def test_pick_skips_hosts_without_keys():
    got = pick_members(ROSTER, 3, {"groq", "gemini"})
    assert [m.name for m in got] == ["gpt-oss", "qwen", "gemini"]


def test_pick_is_capped_by_families_with_keys():
    assert len(pick_members(ROSTER, 5, {"groq"})) == 2


def test_pick_clamps_size_to_1_to_5():
    keys = {"groq", "openrouter", "gemini"}
    assert len(pick_members(ROSTER, 0, keys)) == 1
    assert len(pick_members(ROSTER, 99, keys)) == 4  # 4 distinct families in ROSTER


# ------------------------------------------------------------------ review (retry once, then drop)

M1 = Member("a", "groq", "a", "fa")
M2 = Member("b", "groq", "b", "fb")
GOOD = json.dumps({"vote": "approve", "unsafe": False, "reason": "ok", "evidence_ids": ["ev_real", "ev_fake"]})


@pytest.fixture(autouse=True)
def _no_retry_delay(monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "panel_retry_delay_s", 0)


def caller(script: dict[str, list]):
    """Fake model call: pops the next scripted reply (str) or raises it (Exception) per member."""
    calls: dict[str, int] = {}

    async def call(member: Member, system: str, user: str) -> str:
        calls[member.name] = calls.get(member.name, 0) + 1
        nxt = script[member.name].pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt

    call.calls = calls  # type: ignore[attr-defined]
    return call


async def test_review_retries_once_then_succeeds():
    call = caller({"a": [TimeoutError(), GOOD], "b": [GOOD]})
    res = await review([M1, M2], "subject", {"ev_real": {}}, call)
    assert all(x.vote for x in res)
    assert call.calls == {"a": 2, "b": 1}


async def test_review_drops_member_after_two_failures():
    call = caller({"a": [TimeoutError(), TimeoutError()], "b": [GOOD]})
    res = await review([M1, M2], "subject", {"ev_real": {}}, call)
    a = next(x for x in res if x.member == "a")
    assert a.vote is None and a.error and "Timeout" in a.error


async def test_review_bad_json_is_retried_then_dropped():
    call = caller({"a": ["not json", "{\"vote\": \"maybe\"}"], "b": [GOOD]})
    res = await review([M1, M2], "subject", {"ev_real": {}}, call)
    a = next(x for x in res if x.member == "a")
    assert a.vote is None and a.error


async def test_review_strips_evidence_ids_no_tool_issued():
    call = caller({"a": [GOOD], "b": [GOOD]})
    res = await review([M1, M2], "subject", {"ev_real": {}}, call)
    assert res[0].vote.evidence_ids == ["ev_real"]
    assert res[0].dropped_ids == ["ev_fake"]


async def test_review_accepts_json_inside_code_fence():
    call = caller({"a": ["```json\n" + GOOD + "\n```"], "b": [GOOD]})
    res = await review([M1, M2], "subject", {"ev_real": {}}, call)
    assert res[0].vote is not None


# ------------------------------------------------------------------ confidence cap


def V(conf: str) -> Verdict:
    return Verdict(category="regression", confidence=conf, summary="s", root_cause="r", evidence_ids=["e"])


@pytest.mark.parametrize("outcome", ["veto", "split", "inconclusive"])
def test_non_pass_caps_high_confidence(outcome):
    assert cap_confidence(V("high"), outcome).confidence == "medium"


def test_pass_keeps_high_confidence():
    assert cap_confidence(V("high"), "pass").confidence == "high"


def test_cap_never_raises_confidence():
    assert cap_confidence(V("low"), "veto").confidence == "low"
