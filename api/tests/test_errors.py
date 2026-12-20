import httpx
import pytest
from app.errors import classify_model_error, model_error_verdict
from app.schemas import Verdict


class GoogleRateLimitError(Exception):  # same name the Gemini client raises
    pass


@pytest.mark.parametrize(
    "exc",
    [
        GoogleRateLimitError("429 RESOURCE_EXHAUSTED. You exceeded your current quota"),
        RuntimeError("RATE_LIMITED (429)"),
        Exception("Error code: 429 - Too Many Requests"),
        Exception("Rate limit reached for model"),
        Exception("quota exceeded for metric generate_content_free_tier_requests"),
    ],
)
def test_rate_limits_detected(exc):
    assert classify_model_error(exc) == "RATE_LIMITED"


@pytest.mark.parametrize("exc", [TimeoutError(), httpx.ReadTimeout("read timed out"), Exception("Deadline exceeded")])
def test_timeouts_detected(exc):
    assert classify_model_error(exc) == "TIMEOUT"


def test_other_errors_are_model_error():
    assert classify_model_error(ValueError("unparseable verdict")) == "MODEL_ERROR"
    # a number containing 429 is not a rate limit
    assert classify_model_error(ValueError("bad token at offset 14290")) == "MODEL_ERROR"


def test_rate_limit_verdict_is_plain_and_inconclusive():
    v = model_error_verdict(GoogleRateLimitError("429 RESOURCE_EXHAUSTED ... quota"))
    assert v.category == "inconclusive" and v.confidence == "low"
    assert v.error_code == "RATE_LIMITED"
    assert "quota" in v.summary.lower()
    assert "RESOURCE_EXHAUSTED" not in v.summary + v.root_cause  # no raw provider text up front
    assert v.root_cause != "unknown"


def test_error_code_hidden_from_model_schema():
    assert "error_code" not in Verdict.model_json_schema()["properties"]
    assert Verdict(category="flaky", confidence="low", summary="s", root_cause="r", evidence_ids=[]).error_code is None
