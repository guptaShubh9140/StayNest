FROM node:22-bookworm-slim AS frontend
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
ENV VITE_API_URL=/api/v1
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app/server
ENV NODE_ENV=production
ENV PORT=8080
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node server/src/ ./src/
COPY --from=frontend --chown=node:node /app/client/dist /app/client/dist
USER node
EXPOSE 8080
CMD ["npm", "start"]
