# BuildKit selects either the checkout or the pre-built wheel in a release.
ARG PACKAGE=source
ARG PYTHON=python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
FROM ghcr.io/astral-sh/uv:0.11.2@sha256:c4f5de312ee66d46810635ffc5df34a1973ba753e7241ce3a08ef979ddd7bea5 AS uv
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS frontend
WORKDIR /project/web
COPY web/package*.json web/install.sh ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked sh ./install.sh
COPY web/ ./
COPY quantagent/equity/factors.json /project/quantagent/equity/
RUN npm run build

FROM ${PYTHON} AS source
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /project
COPY pyproject.toml uv.lock LICENSE ./
RUN mkdir /bundle && uv export --locked --no-dev --no-emit-project --no-header --no-annotate \
    --format requirements.txt -o /bundle/requirements.txt >/dev/null
COPY quantagent/ ./quantagent/
COPY scripts/qmt_statement.py ./scripts/
COPY --from=frontend /project/web/dist ./web/dist
RUN uv build --wheel --out-dir /bundle

FROM scratch AS release
COPY dist/requirements.txt dist/quantagent-*.whl /bundle/

FROM ${PACKAGE} AS artifacts

FROM ${PYTHON}
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1 \
    QUANTAGENT_HOME=/data QUANTAGENT_CONTAINER=1
COPY --from=artifacts /bundle/requirements.txt /tmp/
RUN pip install --no-cache-dir --require-hashes --only-binary=:all: -r /tmp/requirements.txt
COPY --from=artifacts /bundle/*.whl /tmp/
RUN pip install --no-deps --no-cache-dir /tmp/quantagent-*.whl && pip check && \
    groupadd --gid 10001 qa && useradd --uid 10001 --gid qa --home-dir /home/qa --create-home qa && \
    install -o qa -g qa -m 0700 -d /data
USER 10001:10001
WORKDIR /home/qa
EXPOSE 8765
HEALTHCHECK --interval=20s --start-period=15s --timeout=5s --retries=3 \
    CMD ["python", "-c", "import os,urllib.request as h;h.build_opener(h.ProxyHandler({})).open('http://127.0.0.1:'+os.getenv('QUANTAGENT_PORT','8765')+'/healthz',timeout=4).close()"]
ENTRYPOINT ["quantagent"]
CMD ["--no-open"]
