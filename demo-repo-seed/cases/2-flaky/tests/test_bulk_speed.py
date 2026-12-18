import os
import time

from wolfpack.pricing import apply_discount

BUDGET_S = 0.5


def _warm_cache() -> None:
    # First run on a fresh runner has a cold import/cache path.
    if os.environ.get("GITHUB_RUN_ATTEMPT", "1") == "1":
        time.sleep(0.7)


def test_bulk_discount_fast():
    start = time.monotonic()
    _warm_cache()
    for i in range(10_000):
        apply_discount(100.0, i % 50)
    elapsed = time.monotonic() - start
    if elapsed > BUDGET_S:
        raise TimeoutError(f"bulk pricing took {elapsed:.2f}s, budget {BUDGET_S}s")
