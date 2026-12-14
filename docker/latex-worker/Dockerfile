# CareerOS Isolated Tectonic LaTeX Compiler Worker
# Hardened Alpine container executing Tectonic as an unprivileged non-root user.
# Network is restricted, shell escape is disabled, and filesystem operations
# are constrained to a per-job temporary workspace.

FROM alpine:3.19

# Install tectonic, nodejs, and minimal runtime dependencies
RUN apk add --no-cache \
    tectonic \
    nodejs \
    ca-certificates

# Create unprivileged non-root group and user
RUN addgroup -S -g 1001 tectonic && \
    adduser -S -u 1001 -G tectonic -s /sbin/nologin tectonic

# Pre-seed Tectonic LaTeX format and standard Overleaf resume packages during build time so runtime requires ZERO network access
ENV TECTONIC_CACHE_DIR=/opt/tectonic-cache
RUN mkdir -p /opt/tectonic-cache && chown -R tectonic:tectonic /opt/tectonic-cache
COPY --chown=tectonic:tectonic seed.tex seed-extras.tex seed-cm-fonts.tex seed-runner.js /tmp/
RUN node -e "const fs=require('fs'); fs.writeFileSync('/tmp/seed.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=','base64'));" && \
    chown tectonic:tectonic /tmp/seed.png && \
    su tectonic -s /bin/sh -c "node /tmp/seed-runner.js && rm -f /tmp/seed*"

WORKDIR /app

# Copy isolated HTTP server script and optional local loopback gateway
COPY server.js gateway.js /app/

# Ensure non-root ownership
RUN chown -R tectonic:tectonic /app

USER tectonic

ENV PORT=8080
ENV NODE_ENV=production

EXPOSE 8080

CMD ["node", "/app/server.js"]
