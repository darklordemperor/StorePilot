import type { INestApplication } from '@nestjs/common';
import { drain, installDrain } from './drain';

it('stops accepting traffic, bounds an open stream and closes the app last', async () => {
  let finish!: () => void;
  const server = {
    close: (callback: () => void) => {
      finish = callback;
    },
    closeAllConnections: jest.fn(() => finish()),
  };
  const app = { getHttpServer: () => server, close: jest.fn() };
  const done = drain(app as unknown as INestApplication, 1);
  expect(app.close).not.toHaveBeenCalled();
  await done;
  expect(server.closeAllConnections).toHaveBeenCalledTimes(1);
  expect(app.close).toHaveBeenCalledTimes(1);
});

it('uses a single shutdown handler and detaches both signals', async () => {
  const app = {
    getHttpServer: () => ({ close: (done: () => void) => done() }),
    close: jest.fn(),
  };
  const count = process.listenerCount('SIGINT');
  installDrain(app as unknown as INestApplication);
  const stop = process.listeners('SIGTERM').at(-1) as () => void;
  stop();
  await Promise.resolve();
  expect(process.listenerCount('SIGINT')).toBe(count);
  expect(app.close).toHaveBeenCalledTimes(1);
});
