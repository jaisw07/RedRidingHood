"""Order models. Written against pydantic v1."""

from pydantic import BaseModel, Field


class Order(BaseModel):
    order_id: str = Field(..., regex=r"^ORD-\d{4}$")
    prices: list[float]

    class Config:
        allow_mutation = False
