FROM node:26-slim AS frontend-build
WORKDIR /app/frontend
ARG VITE_API_URL=http://localhost:3001
ENV VITE_API_URL=$VITE_API_URL
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY config/certPaths.cjs /app/config/certPaths.cjs
COPY frontend/ ./
RUN npm run build

FROM node:26-slim AS backend-dependencies
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

FROM node:26-slim AS runtime
ENV NODE_ENV=production \
    PORT=3001 \
    FRONTEND_DIST=/app/frontend/dist
WORKDIR /app
RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs nodejs \
    && mkdir -p /app/backend/data \
    && chown nodejs:nodejs /app/backend/data
COPY --chown=nodejs:nodejs backend/package.json backend/package-lock.json ./backend/
COPY --chown=nodejs:nodejs --from=backend-dependencies /app/backend/node_modules ./backend/node_modules
COPY --chown=nodejs:nodejs backend/server.js ./backend/server.js
COPY --chown=nodejs:nodejs backend/src ./backend/src
COPY --chown=nodejs:nodejs config ./config
COPY --chown=nodejs:nodejs --from=frontend-build /app/frontend/dist ./frontend/dist
USER nodejs
EXPOSE 3001
CMD ["node", "backend/server.js"]
