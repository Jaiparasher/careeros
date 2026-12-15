/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Local loopback TCP gateway bridging host requests to the offline dsa-runner-worker.
 */
const net = require('net');

const LISTEN_PORT = Number(process.env.GATEWAY_PORT || 8090);
const TARGET_HOST = process.env.WORKER_TARGET_HOST || 'dsa-runner-worker';
const TARGET_PORT = Number(process.env.WORKER_TARGET_PORT || 8090);

const server = net.createServer((clientSocket) => {
  const upstream = net.createConnection({ host: TARGET_HOST, port: TARGET_PORT });
  clientSocket.pipe(upstream);
  upstream.pipe(clientSocket);

  const cleanup = () => {
    clientSocket.destroy();
    upstream.destroy();
  };
  clientSocket.on('error', cleanup);
  upstream.on('error', cleanup);
});

server.listen(LISTEN_PORT, '0.0.0.0', () => {
  console.log(`[dsa-worker-gateway] Forwarding 0.0.0.0:${LISTEN_PORT} -> ${TARGET_HOST}:${TARGET_PORT}`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
