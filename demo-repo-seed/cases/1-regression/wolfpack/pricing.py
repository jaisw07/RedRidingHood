"""Order pricing."""

MAX_DISCOUNT = 50


def apply_discount(price: float, percent: float) -> float:
    """Return price after a percent discount, rounded to cents. Discounts cap at MAX_DISCOUNT."""
    if not 0 <= percent <= 100:
        raise ValueError("percent must be 0..100")
    percent = min(percent, MAX_DISCOUNT)
    return round(price * (1 - percent), 2)


def basket_total(prices: list[float], tax_rate: float = 0.18) -> float:
    """Sum prices and add tax, rounded to cents."""
    subtotal = sum(prices)
    return round(subtotal * (1 + tax_rate), 2)
