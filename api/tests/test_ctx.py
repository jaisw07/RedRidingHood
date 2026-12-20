"""_Ctx must ignore PRs GitHub lists from other repos (seen on google/adk-python: a fork's PR #1)."""

from types import SimpleNamespace

from app.tools import _Ctx


def _ctx(prs: list[dict]) -> _Ctx:
    run = {"repository": {"id": 100, "default_branch": "main"}, "pull_requests": prs}
    return _Ctx(SimpleNamespace(full="o/r", job_id=None), run, [])


def _pr(number: int, repo_id: int, ref: str = "main") -> dict:
    return {"number": number, "base": {"ref": ref, "sha": "abc", "repo": {"id": repo_id}}}


def test_pr_from_a_fork_is_ignored():
    c = _ctx([_pr(1, repo_id=999, ref="fork-branch")])
    assert c.pr_number is None
    assert c.base_branch == "main"
    assert c.base_sha == "main"


def test_pr_into_this_repo_is_kept():
    c = _ctx([_pr(1, repo_id=999), _pr(42, repo_id=100, ref="dev")])
    assert c.pr_number == 42
    assert c.base_branch == "dev"
    assert c.base_sha == "abc"
