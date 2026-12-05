ARG TYPESCRIPT_NODE_VARIANT
FROM mcr.microsoft.com/devcontainers/typescript-node:${TYPESCRIPT_NODE_VARIANT}

COPY --from=ampersandtarski/prototype-framework:main /usr/local/bin/ampersand /usr/local/bin/ampersand
RUN chmod +x /usr/local/bin/ampersand \
    && apt-get update \
    && apt-get install -y --no-install-recommends graphviz \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global --engine-strict npm@12.2.3 \
    && hash -r \
    && npm --version \
    && npm install --global --allow-scripts=esbuild esbuild@0.28.2

ENV DEVCONTAINER=true
