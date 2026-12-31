const hooks = jest.fn();
const create = jest.fn(() => Promise.resolve({ enableShutdownHooks: hooks }));
jest.mock('@nestjs/core', () => ({
  NestFactory: { createApplicationContext: create },
}));
jest.mock('./app.module', () => ({ AppModule: class {} }));

it('starts a worker context without an HTTP listener', async () => {
  const env = process.env;
  process.env = { ...env, JOB_PROCESSING_ENABLED: 'false' };
  try {
    jest.requireActual('./worker');
    await Promise.resolve();
    expect(create).toHaveBeenCalledTimes(1);
    expect(hooks).toHaveBeenCalledTimes(1);
    expect(process.env.DB_POOL_ROLE).toBe('worker');
    expect(process.env.JOB_PROCESSING_ENABLED).toBe('true');
  } finally {
    process.env = env;
  }
});
