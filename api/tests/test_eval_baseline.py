"""Rule baseline (PLAN.md §10) and eval scoring: pure functions, no network."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "evals"))

from baseline import Signals, classify
from score import score


def sig(**kw) -> Signals:
    base = {"failed_steps": ["Run tests"], "log": [], "base_red": False, "changed": []}
    return Signals(**{**base, **kw})


def test_pre_existing_when_base_branch_is_red():
    assert classify(sig(base_red=True, log=["TimeoutError"])) == ("pre_existing", "base branch already red")


def test_infra_needs_setup_step_and_network_error():
    s = sig(failed_steps=["Install dependencies"], log=["ERROR: HTTP error 503 while getting https://pypi.org/x"])
    assert classify(s)[0] == "infra"
    # a network error in the test step is not infra by this rule
    assert classify(sig(log=["ECONNRESET"]))[0] != "infra"


def test_flaky_on_timing_or_randomness():
    assert classify(sig(log=["E   TimeoutError: took 2.1s"]))[0] == "flaky"
    assert classify(sig(log=['  File "x.py", line 3, in f', "    random.choice(xs)"]))[0] == "flaky"


def test_regression_when_a_failing_test_file_was_changed():
    s = sig(log=["FAILED tests/test_cart.py::test_discount - assert 90 == 81"], changed=["tests/test_cart.py", "cart.py"])
    assert classify(s)[0] == "regression"


def test_otherwise_inconclusive():
    s = sig(log=["FAILED tests/test_cart.py::test_discount"], changed=["cart.py"])
    assert classify(s)[0] == "inconclusive"


def _row(label, agent, conf="high", capped=None, base="inconclusive"):
    return {
        "label": label,
        "agent": {"category": agent, "confidence": conf, "confidence_after_panel": capped or conf,
                  "steps": 2, "tokens": 1000, "latency_s": 10.0},
        "baseline": {"category": base},
    }


def test_score_counts_raw():
    rows = [
        _row("regression", "regression"),                              # right
        _row("flaky", "regression", capped="medium"),                  # wrong, high, panel caps it
        _row("infra", "inconclusive", conf="low", base="infra"),       # abstain; baseline right
    ]
    s = score(rows)
    assert s["n"] == 3
    assert s["agent"]["correct"] == 1
    assert s["agent"]["confident_wrong"] == 1          # panel on (after cap): 0
    assert s["agent_panel_on"]["confident_wrong"] == 0
    assert s["agent"]["abstain"] == 1
    assert s["baseline"]["correct"] == 1
    assert s["baseline"]["abstain"] == 2
