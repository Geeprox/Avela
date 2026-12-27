ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}
WORKDIR /app
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
COPY package.json ./
COPY server/ ./server/
COPY web/ ./web/
USER node
EXPOSE 41737
CMD ["node", "server/container.mjs"]
