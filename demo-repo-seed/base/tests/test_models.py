import pytest

from wolfpack.models import Order


def test_order_ok():
    assert Order(order_id="ORD-0001", prices=[1.0]).order_id == "ORD-0001"


def test_order_bad_id():
    with pytest.raises(ValueError):
        Order(order_id="nope", prices=[])
