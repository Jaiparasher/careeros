/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Optional local-dev TCP loopback gateway bridging localhost:8080 to the
 * network-isolated tectonic-worker inside the internal Docker network.
 * Holds zero secrets and executes zero LaTeX/shell workloads.
 */
const net = require('net');

const LISTEN_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const TARGET_HOST = process.env.WORKER_TARGET_HOST || 'tectonic-worker';
const TARGET_PORT = parseInt(process.env.WORKER_TARGET_PORT || '8080', 10);

const server = net.createServer((clientSocket) => {
  const upstreamSocket = net.createConnection({
    host: TARGET_HOST,
    port: TARGET_PORT,
  });

  clientSocket.pipe(upstreamSocket);
  upstreamSocket.pipe(clientSocket);

  const cleanup = () => {
    if (!clientSocket.destroyed) clientSocket.destroy();
    if (!upstreamSocket.destroyed) upstreamSocket.destroy();
  };

  clientSocket.on('error', cleanup);
  upstreamSocket.on('error', cleanup);
});

server.listen(LISTEN_PORT, '0.0.0.0', () => {
  console.log(`[CareerOS Worker Gateway] Forwarding 0.0.0.0:${LISTEN_PORT} -> ${TARGET_HOST}:${TARGET_PORT}`);
});
