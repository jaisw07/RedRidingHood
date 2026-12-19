import time

from wolfpack.pricing import apply_discount

BUDGET_S = 0.5


def test_bulk_discount_fast():
    start = time.monotonic()
    for i in range(10_000):
        apply_discount(100.0, i % 50)
    elapsed = time.monotonic() - start
    if elapsed > BUDGET_S:
        raise TimeoutError(f"bulk pricing took {elapsed:.2f}s, budget {BUDGET_S}s")
