FROM node:22-bookworm-slim
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --chown=node:node backend ./
COPY --chown=node:node frontend ../frontend
COPY --chown=node:node local-search ../local-search
RUN chown node:node /app/backend
USER node
CMD ["node","server.js"]
