# Railway image for the API. Installs the pixi "prod" env from pixi.lock.
FROM ghcr.io/prefix-dev/pixi:0.80.0 AS build
WORKDIR /app
COPY pixi.toml pixi.lock ./
COPY api ./api
RUN pixi install --locked -e prod
RUN pixi shell-hook -e prod -s bash > /shell-hook && \
    echo 'exec "$@"' >> /shell-hook

FROM ubuntu:24.04
WORKDIR /app
COPY --from=build /app/.pixi/envs/prod /app/.pixi/envs/prod
COPY --from=build /app/api /app/api
COPY --from=build /shell-hook /shell-hook
WORKDIR /app/api
# Railway sets PORT at runtime
ENV PORT=8080
ENTRYPOINT ["/bin/bash", "/shell-hook"]
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
