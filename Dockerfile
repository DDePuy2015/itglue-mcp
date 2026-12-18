FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# Copy source and build
COPY . .
RUN npm run build
# Keep the runtime image limited to production dependencies.
RUN npm prune --omit=dev --ignore-scripts

FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS runner

# Keep the reviewed Node base digest and require patched Alpine runtime packages.
# The BusyBox build ships these three packages in the base image.
RUN apk add --no-cache --upgrade \
    'busybox>=1.37.0-r33' \
    'busybox-binsh>=1.37.0-r33' \
    'ssl_client>=1.37.0-r33' \
    'libcrypto3>=3.5.10-r0' \
    'libssl3>=3.5.10-r0' \
    'zlib>=1.4-r0'

LABEL io.modelcontextprotocol.server.name="io.github.WYRE-AI/itglue-mcp"

WORKDIR /app

ENV NODE_ENV=production

# npm is build-time tooling only; do not ship its separate CLI dependency tree
# in the runtime image. The service starts directly with Node.js.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Create non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 mcp

# Copy built files and production dependencies
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./

USER mcp

# Expose port for HTTP transport
EXPOSE 8080

# Health check against the actual HTTP endpoint
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

# Set environment variables for HTTP transport
ENV MCP_TRANSPORT=http
ENV MCP_HTTP_PORT=8080
ENV MCP_HTTP_HOST=0.0.0.0
# Default to env mode; set to 'gateway' for hosted deployment
ENV AUTH_MODE=env

CMD ["node", "dist/index.js"]
