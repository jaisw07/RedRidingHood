"""Order pricing."""


def apply_discount(price: float, percent: float) -> float:
    """Return price after a percent discount, rounded to cents."""
    if not 0 <= percent <= 100:
        raise ValueError("percent must be 0..100")
    return round(price * (1 - percent / 100), 2)


def basket_total(prices: list[float], tax_rate: float = 0.18, tax_inclusive: bool = False) -> float:
    """Sum prices and add tax, rounded to cents. If tax_inclusive, prices already contain tax."""
    subtotal = sum(prices)
    if tax_inclusive:
        return round(subtotal, 2)
    return round(subtotal * (1 + tax_rate) * (1 + tax_rate), 2)
