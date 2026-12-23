import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { trustedProxyHops, UserThrottlerGuard } from './user-throttler.guard';

@Controller()
class PingController {
  @Get('ping')
  ping() {
    return 'ok';
  }
}

describe('UserThrottlerGuard', () => {
  const secret = 'throttle-test-secret';
  let app: NestExpressApplication;
  let jwtService: JwtService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 2 }]),
        JwtModule.register({ secret }),
      ],
      controllers: [PingController],
      providers: [
        { provide: APP_GUARD, useClass: UserThrottlerGuard },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === 'JWT_SECRET' ? secret : undefined),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    jwtService = module.get(JwtService);
  });

  afterEach(async () => {
    delete process.env.TRUST_PROXY_HOPS;
    await app.close();
  });

  const start = () => {
    app.set('trust proxy', trustedProxyHops());
    return app.init();
  };
  const ping = async (headers: Record<string, string>) =>
    (await request(app.getHttpServer()).get('/ping').set(headers)).status;
  const signedIn = (sub: string, key = secret) => ({
    authorization: `Bearer ${jwtService.sign({ sub }, { secret: key })}`,
  });

  it('gives each signed-in user behind one address their own limit', async () => {
    await start();
    const [anna, ben] = [signedIn('anna'), signedIn('ben')];
    expect([await ping(anna), await ping(anna), await ping(anna)]).toEqual([
      200, 200, 429,
    ]);
    expect(await ping(ben)).toBe(200);
  });

  it('does not give made-up tokens or addresses a new limit', async () => {
    await start();
    expect(await ping(signedIn('one', 'wrong-secret'))).toBe(200);
    expect(await ping({ 'x-forwarded-for': '203.0.113.1' })).toBe(200);
    expect(await ping({ 'x-forwarded-for': '203.0.113.2' })).toBe(429);
    expect(await ping(signedIn('two', 'wrong-secret'))).toBe(429);
  });

  it('counts visitors by the address that the trusted proxies saw', async () => {
    process.env.TRUST_PROXY_HOPS = '1';
    await start();
    const visitor = (address: string, faked = '198.51.100.9') =>
      ping({ 'x-forwarded-for': `${faked}, ${address}` });
    expect(await visitor('203.0.113.1')).toBe(200);
    expect(await visitor('203.0.113.1')).toBe(200);
    // What the visitor adds in front of the proxy's entry is ignored.
    expect(await visitor('203.0.113.1', '198.51.100.10')).toBe(429);
    expect(await visitor('203.0.113.2')).toBe(200);
  });
});
