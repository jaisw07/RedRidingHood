from app.repomap import (
    build_repo_map,
    config_files,
    import_graph,
    imports_of,
    mermaid,
    module_name,
    tree_summary,
)


def test_module_name_handles_init_and_src_layout():
    assert module_name("pkg/mod.py") == "pkg.mod"
    assert module_name("pkg/__init__.py") == "pkg"
    assert module_name("src/pkg/sub/x.py") == "pkg.sub.x"
    assert module_name("setup.py") == "setup"
    assert module_name("README.md") is None


def test_imports_absolute_and_from():
    src = "import os\nimport pkg.a as A\nfrom pkg.b import thing\nfrom pkg import c\n"
    got = imports_of(src, "pkg.main", is_package=False)
    assert {"os", "pkg.a", "pkg.b", "pkg.b.thing", "pkg", "pkg.c"} <= got


def test_relative_imports_resolve_against_the_package():
    src = "from . import sibling\nfrom .util import f\nfrom ..top import g\n"
    got = imports_of(src, "pkg.sub.mod", is_package=False)
    assert {"pkg.sub.sibling", "pkg.sub.util", "pkg.top"} <= got
    # inside a package's __init__, "." is the package itself
    assert "pkg.sub.helpers" in imports_of("from .helpers import h\n", "pkg.sub", is_package=True)


def test_syntax_error_gives_no_imports_not_a_crash():
    assert imports_of("def broken(:\n", "pkg.x", is_package=False) == set()


def test_import_graph_keeps_only_internal_edges():
    sources = {
        "wolfpack/__init__.py": "",
        "wolfpack/pricing.py": "import math\nfrom wolfpack.models import Item\n",
        "wolfpack/models.py": "from pydantic import BaseModel\n",
        "tests/test_pricing.py": "from wolfpack.pricing import total\nimport pytest\n",
    }
    edges = import_graph(sources)
    assert ("wolfpack/pricing.py", "wolfpack/models.py") in edges
    assert ("tests/test_pricing.py", "wolfpack/pricing.py") in edges
    assert all("math" not in b and "pytest" not in b for _, b in edges)
    # "from wolfpack.pricing import total": total is a name, not a module; no self-loops or package noise
    assert ("tests/test_pricing.py", "wolfpack/__init__.py") not in edges
    assert all(a != b for a, b in edges)


def test_config_files_found():
    paths = [
        "pyproject.toml",
        "requirements-dev.txt",
        ".github/workflows/ci.yml",
        "wolfpack/pricing.py",
        "docs/conf.py",
        "Dockerfile",
        "web/package.json",
    ]
    got = config_files(paths)
    assert {"pyproject.toml", "requirements-dev.txt", ".github/workflows/ci.yml", "Dockerfile", "web/package.json"} <= set(got)
    assert "wolfpack/pricing.py" not in got


def test_tree_summary_is_bounded():
    paths = [f"pkg{i}/m{j}.py" for i in range(50) for j in range(20)]
    text = tree_summary(paths, max_lines=30)
    assert len(text.splitlines()) <= 31
    assert "more" in text


def test_mermaid_ids_are_safe_and_tests_are_marked():
    edges = [("tests/test_a.py", "pkg/a-b.py"), ("pkg/a-b.py", "pkg/c.py")]
    chart, ids = mermaid(edges)
    assert chart.startswith("flowchart LR")
    for node_id in ids.values():
        assert node_id.replace("_", "").isalnum()
    assert f"class {ids['tests/test_a.py']} test" in chart


def test_mermaid_collapses_large_graphs_to_packages():
    edges = [(f"pkg{i}/m{j}.py", f"core/x{j}.py") for i in range(10) for j in range(10)]
    chart, ids = mermaid(edges, max_nodes=40)
    assert "collapsed" in chart
    # every file still maps to a node, so the UI can highlight suspect files
    assert ids["pkg3/m4.py"] == ids["pkg3/m5.py"]
    assert chart.count("-->") <= 60


def test_build_repo_map_python_vs_other():
    py = build_repo_map(
        ["pyproject.toml", "app/x.py", "app/y.py"],
        {"app/x.py": "from app import y\n", "app/y.py": ""},
    )
    assert py["stack"] == "python"
    assert py["mermaid"] and py["edges"] == [["app/x.py", "app/y.py"]]
    assert "pyproject.toml" in py["configs"]

    js = build_repo_map(["package.json", "src/a.ts", "src/b.ts"], {})
    assert js["stack"] == "typescript"
    assert js["mermaid"] is None and js["edges"] == []
    assert "package.json" in js["text"]


def test_python_minority_still_gets_a_graph():
    from app.repomap import has_python

    mixed_paths = [f"web/src/c{i}.ts" for i in range(10)] + ["api/app/x.py", "api/app/y.py", "api/app/z.py"]
    assert has_python(mixed_paths)
    m = build_repo_map(mixed_paths, {"api/app/x.py": "from api.app import y\n", "api/app/y.py": "", "api/app/z.py": ""})
    assert m["stack"] == "typescript"
    assert m["edges"] == [["api/app/x.py", "api/app/y.py"]] and m["mermaid"]
    assert "mixed repo" in m["text"]

    # A few helper scripts don't trigger a source download.
    assert not has_python([f"src/c{i}.ts" for i in range(10)] + ["scripts/a.py", "scripts/b.py", "tools.py"])


def test_mermaid_collapses_one_folder_level_at_a_time():
    # a src/ layout: top-level folders would give one box; package folders give a real graph
    edges = [(f"src/lib/p{i}/m{j}.py", f"src/lib/core/x{j}.py") for i in range(8) for j in range(6)]
    chart, ids = mermaid(edges, max_nodes=20)
    assert "collapsed" in chart
    assert ids["src/lib/p1/m0.py"] != ids["src/lib/p2/m0.py"]
    assert '"p1/ (6)"' in chart  # the shared src/lib/ prefix is dropped from labels


def test_library_code_ranks_before_tests_and_samples():
    from app.repomap import _py_rank

    assert _py_rank("src/pkg/a.py") < _py_rank("tests/test_a.py") < _py_rank("contributing/samples/x/agent.py")
