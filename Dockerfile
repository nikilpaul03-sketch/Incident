# Multi-stage Dockerfile for Incident Intelligence AI
# Stage 1: Install locked dependencies using Bun (matches repository bun.lock)
FROM oven/bun:1.4-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Stage 2: Build frontend bundle with Node 22 + Vite
FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json vite.config.ts index.html firebase-applet-config.json ./
COPY public ./public
COPY src ./src
RUN npm run build

# Stage 3: Minimal production runtime running the existing Express + WebSocket server
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json tsconfig.json firebase-applet-config.json server.ts ./
COPY src ./src
COPY drizzle ./drizzle

# Run as non-root node user
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["./node_modules/.bin/tsx", "server.ts"]
