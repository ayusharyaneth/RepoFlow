import net from 'node:net';

/**
 * Checks whether a TCP port is currently occupied on the given host.
 * Returns { occupied: boolean, error?: string }.
 */
export function isPortOccupied(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();

    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
        resolve({ occupied: true, code: err.code });
      } else {
        resolve({ occupied: false, error: err.message });
      }
    });

    server.once('listening', () => {
      server.close(() => resolve({ occupied: false }));
    });

    server.listen(port, host);
  });
}

/**
 * Finds the next available TCP port starting from `startPort`.
 */
export async function findAvailablePort(startPort = 3000, maxAttempts = 20) {
  for (let i = 0; i < maxAttempts; i++) {
    const candidate = startPort + i;
    const { occupied } = await isPortOccupied(candidate, '127.0.0.1');
    if (!occupied) return candidate;
  }
  return null;
}
