# Multi-stage Dockerfile for @bazaarlink/probe-engine (Node.js 22 Alpine)
# Stage 1: Build TypeScript sources
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
RUN npm ci

COPY src ./src
RUN npm run build && npm prune --omit=dev

# Stage 2: Minimal production runtime
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

RUN addgroup -S probe && adduser -S probe -G probe \
  && mkdir -p /reports && chown -R probe:probe /app /reports

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

USER probe
EXPOSE 3000

ENTRYPOINT ["node", "dist/cli.js"]
CMD ["web", "--host", "0.0.0.0", "--port", "3000"]
