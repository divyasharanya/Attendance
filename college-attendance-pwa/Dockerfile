# Multi-stage build for production optimization

# Stage 1: Build frontend
FROM node:18-alpine AS frontend-builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force
COPY . .
RUN npm run build && npm run export

# Stage 2: Build backend
FROM node:18-alpine AS backend-builder
WORKDIR /app
COPY server/package*.json ./
RUN npm ci --only=production && npm cache clean --force
COPY server/ .

# Stage 3: Production runtime
FROM node:18-alpine AS production

# Install dumb-init for proper signal handling
RUN apk add --no-cache dumb-init

# Create app directory and user
RUN addgroup -g 1001 -S nodejs
RUN adduser -S nextjs -u 1001
WORKDIR /app

# Copy backend
COPY --from=backend-builder --chown=nextjs:nodejs /app ./server
COPY --from=frontend-builder --chown=nextjs:nodejs /app/out ./public

# Install only production dependencies for server
WORKDIR /app/server
RUN npm ci --only=production && npm cache clean --force

# Create necessary directories
RUN mkdir -p /app/uploads && chown nextjs:nodejs /app/uploads
RUN mkdir -p /app/logs && chown nextjs:nodejs /app/logs

# Copy database migration scripts
COPY --chown=nextjs:nodejs database/ /app/database/

USER nextjs

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node healthcheck.js

EXPOSE 5000

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "index.js"]