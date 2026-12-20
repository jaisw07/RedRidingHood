import pytest
from app.precheck import precheck


@pytest.mark.parametrize("conclusion", ["failure", "timed_out", "cancelled", "startup_failure"])
def test_failed_runs_go_ahead(conclusion):
    assert precheck({"status": "completed", "conclusion": conclusion}) is None


def test_passed_run_stops_early():
    code, msg = precheck({"status": "completed", "conclusion": "success"})
    assert code == "RUN_PASSED"
    assert "passed" in msg


@pytest.mark.parametrize("status", ["queued", "in_progress", "waiting", "requested", "pending"])
def test_unfinished_run_stops_early(status):
    code, msg = precheck({"status": status, "conclusion": None})
    assert code == "RUN_NOT_DONE"
    assert "still" in msg


@pytest.mark.parametrize("conclusion", ["skipped", "neutral"])
def test_nothing_failed(conclusion):
    code, _ = precheck({"status": "completed", "conclusion": conclusion})
    assert code == "NOTHING_FAILED"


def test_unknown_conclusion_goes_ahead():
    # A new GitHub value should not block a hunt: let the agent look.
    assert precheck({"status": "completed", "conclusion": "something_new"}) is None
