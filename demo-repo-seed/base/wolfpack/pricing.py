"""Order pricing."""

import json
from decimal import ROUND_HALF_EVEN, Decimal
from pathlib import Path

CACHE_DIR = Path.home() / ".cache" / "wolfpack"
_TABLE_FILE = CACHE_DIR / "rounding-v1.json"
_CENT = Decimal("0.01")

_ROUNDING: dict[int, float] | None = None


def _build_rounding_table() -> dict[int, float]:
    """Discount factors per whole percent, checked against Decimal for every price up to $500.

    Only factors whose float result agrees with banker's rounding on every cent value
    are kept; apply_discount falls back to plain arithmetic for the rest.
    """
    table: dict[int, float] = {}
    for p in range(101):
        factor = 1 - p / 100
        exact = 1 - Decimal(p) / 100
        if all(
            round(c / 100 * factor, 2)
            == float((Decimal(c) / 100 * exact).quantize(_CENT, ROUND_HALF_EVEN))
            for c in range(50_000)
        ):
            table[p] = factor
    return table


def _rounding_table() -> dict[int, float]:
    """Load the checked table from the on-disk cache, building it on a cache miss."""
    global _ROUNDING
    if _ROUNDING is None:
        try:
            _ROUNDING = {int(k): v for k, v in json.loads(_TABLE_FILE.read_text()).items()}
        except (OSError, ValueError):
            _ROUNDING = _build_rounding_table()
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            _TABLE_FILE.write_text(json.dumps(_ROUNDING))
    return _ROUNDING


def apply_discount(price: float, percent: float) -> float:
    """Return price after a percent discount, rounded to cents."""
    if not 0 <= percent <= 100:
        raise ValueError("percent must be 0..100")
    factor = _rounding_table().get(int(percent)) if float(percent).is_integer() else None
    return round(price * (factor if factor is not None else 1 - percent / 100), 2)


def basket_total(prices: list[float], tax_rate: float = 0.18) -> float:
    """Sum prices and add tax, rounded to cents."""
    subtotal = sum(prices)
    return round(subtotal * (1 + tax_rate), 2)
