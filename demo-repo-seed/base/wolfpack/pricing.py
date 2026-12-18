"""Order pricing."""


def apply_discount(price: float, percent: float) -> float:
    """Return price after a percent discount, rounded to cents."""
    if not 0 <= percent <= 100:
        raise ValueError("percent must be 0..100")
    return round(price * (1 - percent / 100), 2)


def basket_total(prices: list[float], tax_rate: float = 0.18) -> float:
    """Sum prices and add tax, rounded to cents."""
    subtotal = sum(prices)
    return round(subtotal * (1 + tax_rate), 2)
