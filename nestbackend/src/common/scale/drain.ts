import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';

// Stop accepting connections before tearing down Prisma and any active consumers.
export async function drain(app: INestApplication, graceMs = 15000) {
  const server = app.getHttpServer() as Server;
  const timer = setTimeout(() => server.closeAllConnections(), graceMs);
  try {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  } finally {
    clearTimeout(timer);
    await app.close();
  }
}

export function installDrain(app: INestApplication) {
  const stop = () => {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    void drain(app);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
