"""Executor pure parts: what goes into a sandbox commit, and where the user opens the PR."""

from app.executor import compare_url, tree_entries
from app.schemas import FileChange


def test_tree_entries_carry_new_content_and_delete_with_a_null_sha():
    t = tree_entries([FileChange(path="a.py", before="x", after="y"), FileChange(path="b.py", before="x", after=None)])
    assert t[0] == {"path": "a.py", "mode": "100644", "type": "blob", "content": "y"}
    assert t[1]["path"] == "b.py" and t[1]["sha"] is None and "content" not in t[1]


def test_the_compare_link_points_from_the_bot_fork_branch_to_the_users_branch():
    url = compare_url("jaisw07/wolfpack", "feature-x", "rrh-bot/wolfpack", "rrh/abc123")
    assert url == "https://github.com/jaisw07/wolfpack/compare/feature-x...rrh-bot:wolfpack:rrh/abc123"


def test_crash_verdict_is_inconclusive():
    from app.jobs import crash_verdict

    v = crash_verdict("TIMEOUT", "Job hit the 30 min wall-clock limit.")
    assert v["category"] == "inconclusive" and v["evidence_ids"] == []
    assert v["missing_evidence"][0].startswith("TIMEOUT")
