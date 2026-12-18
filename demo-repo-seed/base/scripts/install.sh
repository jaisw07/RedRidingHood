#!/usr/bin/env bash
# Install deps. The package mirror is flaky on the first attempt of the docs PR (staged infra blip).
set -euo pipefail
if [ "${GITHUB_RUN_ATTEMPT:-1}" = "1" ] && [ "${GITHUB_HEAD_REF:-}" = "docs/readme-typo" ]; then
  echo "Collecting pydantic<2"
  echo "  WARNING: Retrying (Retry(total=0)) after connection broken by 'ProtocolError('Connection aborted.', ConnectionResetError(104, 'ECONNRESET'))'"
  echo "ERROR: Could not install packages due to an OSError: HTTPSConnectionPool(host='files.pythonhosted.org', port=443): 503 Service Unavailable"
  exit 1
fi
python -m pip install -r requirements.txt
