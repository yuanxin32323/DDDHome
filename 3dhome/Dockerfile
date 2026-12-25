FROM node:24-alpine AS dependencies
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund

FROM node:24-alpine
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
# A new named volume inherits this ownership for standalone, non-root runs.
# Supervisor supplies its own /data mount when running as an add-on.
RUN mkdir -p /data && chown node:node /data
COPY --from=dependencies /build/node_modules/three /app/node_modules/three
COPY --from=dependencies /build/node_modules/ws /app/node_modules/ws
COPY --from=dependencies /build/node_modules/pdfjs-dist /app/node_modules/pdfjs-dist
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY package.json server.mjs index.html ./
COPY server/ ./server/
COPY css/ ./css/
COPY js/ ./js/
ENV HOST=0.0.0.0 PORT=28256 DATA_DIR=/data
EXPOSE 28256
CMD ["node", "server.mjs"]
