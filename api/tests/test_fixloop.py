"""Fix loop pure parts (PLAN.md §5, §20): edits the fixer proposes are applied by code, checked, and the
loop stops on code rules, not on the model's say-so."""

from app.fixloop import apply_edits, fingerprint, off_plan, stop_reason, syntax_errors
from app.schemas import Edit, FileChange

SRC = "def total(xs):\n    return sum(xs)\n\n\ndef mean(xs):\n    return total(xs) / len(xs)\n"


def e(path="pkg/calc.py", old="return sum(xs)", new="return sum(xs) + 0", reason="fix"):
    return Edit(path=path, old=old, new=new, reason=reason)


# ---------------------------------------------------------------- apply_edits


def test_a_unique_exact_match_is_replaced_and_reported_as_a_file_change():
    res = apply_edits({"pkg/calc.py": SRC}, [e()])
    assert res.errors == []
    [c] = res.changes
    assert c.path == "pkg/calc.py" and c.before == SRC
    assert c.after == SRC.replace("return sum(xs)", "return sum(xs) + 0") and c.reason == "fix"


def test_old_text_found_twice_is_rejected_not_guessed():
    res = apply_edits({"pkg/calc.py": SRC}, [e(old="return ", new="return  ")])
    assert res.changes == []
    assert "2 times" in res.errors[0] and "pkg/calc.py" in res.errors[0]


def test_old_text_not_found_is_rejected():
    res = apply_edits({"pkg/calc.py": SRC}, [e(old="return max(xs)")])
    assert res.changes == [] and "not found" in res.errors[0]


def test_whitespace_drift_falls_back_to_a_unique_line_match():
    # The model dropped the indentation and added trailing spaces; the block is still unique.
    res = apply_edits({"pkg/calc.py": SRC}, [e(old="return total(xs) / len(xs)  ", new="    return total(xs) / max(len(xs), 1)")])
    assert res.errors == []
    assert "    return total(xs) / max(len(xs), 1)\n" in res.changes[0].after
    assert "len(xs)\n" not in res.changes[0].after.replace("max(len(xs), 1)", "")


def test_two_edits_on_one_file_chain_into_one_change():
    res = apply_edits(
        {"pkg/calc.py": SRC},
        [e(reason="first"), e(old="return total(xs) / len(xs)", new="return total(xs) / max(len(xs), 1)", reason="second")],
    )
    assert res.errors == []
    [c] = res.changes
    assert "sum(xs) + 0" in c.after and "max(len(xs), 1)" in c.after
    assert c.before == SRC and "first" in c.reason and "second" in c.reason


def test_empty_old_text_creates_a_new_file():
    res = apply_edits({}, [e(path="pkg/new.py", old="", new="X = 1\n")])
    assert res.errors == []
    assert res.changes == [FileChange(path="pkg/new.py", before=None, after="X = 1\n", reason="fix")]


def test_empty_old_text_on_an_existing_file_is_rejected():
    res = apply_edits({"pkg/calc.py": SRC}, [e(old="", new="X = 1\n")])
    assert res.changes == [] and "already exists" in res.errors[0]


def test_editing_a_file_that_was_not_loaded_is_rejected():
    res = apply_edits({}, [e(path="pkg/other.py")])
    assert res.changes == [] and "pkg/other.py" in res.errors[0]


def test_a_no_op_edit_is_rejected():
    res = apply_edits({"pkg/calc.py": SRC}, [e(new="return sum(xs)")])
    assert res.changes == [] and "changes nothing" in res.errors[0]


def test_one_bad_edit_rejects_the_whole_patch():
    res = apply_edits({"pkg/calc.py": SRC}, [e(), e(old="nope")])
    assert res.changes == [] and len(res.errors) == 1


# ---------------------------------------------------------------- syntax_errors


def test_broken_python_is_caught_before_any_push():
    errs = syntax_errors([FileChange(path="pkg/calc.py", before=SRC, after="def total(xs)\n    return 1\n")])
    assert len(errs) == 1 and "pkg/calc.py" in errs[0] and "line 1" in errs[0]


def test_valid_python_and_non_python_files_pass():
    ok = [
        FileChange(path="pkg/calc.py", before=SRC, after=SRC + "\nX = 1\n"),
        FileChange(path="requirements.txt", before="a\n", after="a<2 {\n"),
    ]
    assert syntax_errors(ok) == []


# ---------------------------------------------------------------- off_plan


def test_files_outside_the_approved_plan_need_approval():
    ch = [FileChange(path="pkg/calc.py", before="a", after="b"), FileChange(path="pkg/extra.py", before="a", after="b")]
    msgs = off_plan(ch, ["pkg/calc.py"])
    assert len(msgs) == 1 and "pkg/extra.py" in msgs[0] and "pkg/calc.py" not in msgs[0]


def test_a_patch_inside_the_plan_needs_nothing():
    assert off_plan([FileChange(path="pkg/calc.py", before="a", after="b")], ["pkg/calc.py", "pkg/x.py"]) == []


def test_plan_paths_are_compared_without_a_leading_slash_or_dot():
    assert off_plan([FileChange(path="pkg/calc.py", before="a", after="b")], ["./pkg/calc.py"]) == []


# ---------------------------------------------------------------- fingerprint

RUN_A = [
    "##[group]Run pytest -q",
    "tests/test_calc.py:14: in test_mean",
    "E       AssertionError: assert 2.5 == 3",
    "FAILED tests/test_calc.py::test_mean - AssertionError: assert 2.5 == 3",
    "1 failed, 9 passed in 0.42s",
    "##[error]Process completed with exit code 1.",
]


def test_the_same_failure_on_another_run_has_the_same_fingerprint():
    # Different timings, line numbers, runner paths and memory addresses: same failure.
    run_b = [
        ln.replace("0.42s", "1.97s").replace(":14:", ":15:")
        for ln in RUN_A
    ] + ["/home/runner/work/wolfpack/wolfpack/x.py at 0x7f3a2b1c"]
    assert fingerprint(RUN_A) == fingerprint(run_b)


def test_a_different_assertion_has_a_different_fingerprint():
    other = [ln.replace("test_mean", "test_total") for ln in RUN_A]
    assert fingerprint(RUN_A) != fingerprint(other)


def test_a_log_without_error_lines_still_gets_a_fingerprint():
    assert fingerprint(["building", "done"]) and fingerprint([]) != fingerprint(["building", "done"])


# ---------------------------------------------------------------- stop_reason

LIMITS = {"started_at": 1000.0, "now": 1100.0, "tokens": 10_000, "max_attempts": 3, "wall_s": 1200, "token_budget": 400_000}


def att(fp, passed=False):
    return {"fingerprint": fp, "passed": passed}


def test_keep_going_after_one_failed_attempt():
    assert stop_reason([att("a")], **LIMITS) is None


def test_stop_after_the_third_failed_attempt():
    r = stop_reason([att("a"), att("b"), att("c")], **LIMITS)
    assert r and "3" in r


def test_stop_when_the_same_error_shows_up_twice_in_a_row():
    r = stop_reason([att("a"), att("a")], **LIMITS)
    assert r and "same error" in r


def test_the_same_error_with_another_in_between_is_not_a_repeat():
    assert stop_reason([att("a"), att("b")], **LIMITS) is None


def test_stop_when_the_job_clock_runs_out():
    r = stop_reason([att("a")], **{**LIMITS, "now": 1000.0 + 1200})
    assert r and "min" in r


def test_stop_when_the_token_budget_is_spent():
    r = stop_reason([att("a")], **{**LIMITS, "tokens": 400_000})
    assert r and "token" in r


def test_a_passing_attempt_never_stops_for_a_rule():
    assert stop_reason([att("a"), att("a"), att("a", passed=True)], **LIMITS) is None


# ---------------------------------------------------------------- failure_excerpt / unified


def test_the_excerpt_starts_at_the_failed_step_and_shows_the_error():
    from app.fixloop import failure_excerpt

    lines = ["##[group]Run pip install", "ok", "##[endgroup]"] + RUN_A
    ex = failure_excerpt(lines)
    assert "pip install" not in ex and "AssertionError: assert 2.5 == 3" in ex


def test_the_unified_diff_shows_each_changed_file():
    from app.fixloop import unified

    d = unified([FileChange(path="pkg/calc.py", before="a = 1\n", after="a = 2\n"), FileChange(path="pkg/new.py", before=None, after="x\n")])
    assert "--- a/pkg/calc.py" in d and "+a = 2" in d and "-a = 1" in d
    assert "--- /dev/null" in d and "+++ b/pkg/new.py" in d
