"""Policy gate on fixer patches (PLAN.md §5): what may leave the sandbox, what needs a human, what never may."""

import pytest
from app.gates import check_patch
from app.schemas import FileChange


def edit(path: str, before: str = "a = 1\n", after: str = "a = 2\n", reason: str = "fix") -> FileChange:
    return FileChange(path=path, before=before, after=after, reason=reason)


def test_editing_a_source_file_is_allowed():
    res = check_patch([edit("wolfpack/pricing.py")])
    assert res.blocked == [] and res.needs_approval == []


def test_editing_a_test_file_is_blocked_by_default():
    res = check_patch([edit("tests/test_pricing.py")])
    assert len(res.blocked) == 1 and "tests/test_pricing.py" in res.blocked[0]


def test_test_edits_allowed_when_the_user_unlocked_them_for_this_job():
    res = check_patch([edit("tests/test_pricing.py")], allow_test_edits=True)
    assert res.blocked == [] and res.needs_approval == []


def test_workflow_files_are_blocked_even_with_the_test_unlock():
    res = check_patch([edit(".github/workflows/ci.yml")], allow_test_edits=True)
    assert len(res.blocked) == 1 and ".github/workflows/ci.yml" in res.blocked[0]


def test_a_diff_over_200_changed_lines_needs_approval_with_the_fixers_reason():
    big = "".join(f"x{i} = {i}\n" for i in range(201))
    res = check_patch([edit("wolfpack/pricing.py", before="", after=big, reason="rewrite the rounding table")])
    assert res.blocked == []
    assert len(res.needs_approval) == 1
    assert "201" in res.needs_approval[0] and "rewrite the rounding table" in res.needs_approval[0]


def test_a_200_line_diff_is_still_allowed():
    ok = "".join(f"x{i} = {i}\n" for i in range(200))
    assert check_patch([edit("wolfpack/pricing.py", before="", after=ok)]).needs_approval == []


def test_more_than_5_files_needs_approval():
    res = check_patch([edit(f"wolfpack/m{i}.py") for i in range(6)])
    assert res.blocked == []
    assert len(res.needs_approval) == 1 and "6 files" in res.needs_approval[0]
    assert check_patch([edit(f"wolfpack/m{i}.py") for i in range(5)]).needs_approval == []


def test_deleting_a_file_needs_approval_with_the_fixers_reason():
    gone = FileChange(path="wolfpack/legacy.py", before="x = 1\n", after=None, reason="dead module shadows pricing")
    res = check_patch([gone])
    assert res.blocked == []
    assert len(res.needs_approval) == 1
    msg = res.needs_approval[0]
    assert "wolfpack/legacy.py" in msg and "dead module shadows pricing" in msg


@pytest.mark.parametrize(
    "path",
    ["../outside.py", "/etc/passwd", "wolfpack/../../x.py", "./.github/workflows/ci.yml",
     "wolfpack\\pricing.py", ".env", "config/.env.production", ""],
)
def test_sneaky_paths_are_blocked(path):
    assert check_patch([edit(path)], allow_test_edits=True).blocked


def test_env_example_is_an_ordinary_file():
    assert check_patch([edit(".env.example")]).blocked == []


def test_removed_lines_that_look_like_diff_headers_still_count():
    before = "".join(f"-- note {i}\n" for i in range(201))
    assert check_patch([edit("db/schema.sql", before=before, after="")]).needs_approval
