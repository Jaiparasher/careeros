# CareerOS Isolated Multi-Language DSA Code Execution Worker
# Supports Java 17, C++17 (g++), Python 3, and Node.js offline as non-root user 1001.

FROM alpine:3.20

RUN apk add --no-cache \
    openjdk17-jdk \
    g++ \
    musl-dev \
    python3 \
    nodejs \
    libstdc++

RUN addgroup -S -g 1001 runner && \
    adduser -S -u 1001 -G runner -s /sbin/nologin runner

RUN mkdir -p /app /sandbox && \
    chown -R runner:runner /app /sandbox && \
    chmod 0700 /sandbox

WORKDIR /app
COPY server.js gateway.js /app/
RUN chown -R runner:runner /app

USER runner

ENV PORT=8090
ENV NODE_ENV=production
ENV DSA_SANDBOX_DIR=/sandbox

EXPOSE 8090

CMD ["node", "/app/server.js"]
