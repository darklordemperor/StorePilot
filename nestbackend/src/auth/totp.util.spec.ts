import {
  buildOtpAuthUri,
  decodeBase32,
  encodeBase32,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from './totp.util';

describe('TOTP 2FA utilities (RFC 6238)', () => {
  it('round-trips Base32 encoding and decoding', () => {
    const raw = Buffer.from('StorePilot-TOTP-Key!', 'utf8');
    const encoded = encodeBase32(raw);
    expect(decodeBase32(encoded).toString('utf8')).toBe('StorePilot-TOTP-Key!');
  });

  it('generates and verifies 6-digit TOTP codes within +/-1 step skew window', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    const now = 1_765_900_000_000;
    const code = generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, code, now + 30_000)).toBe(true);
    expect(verifyTotpCode(secret, code, now - 30_000)).toBe(true);
    expect(verifyTotpCode(secret, code, now + 120_000)).toBe(false);
    expect(verifyTotpCode(secret, '000000', now)).toBe(code === '000000');
    expect(verifyTotpCode(secret, 'not-a-code', now)).toBe(false);
  });

  it('builds a valid otpauth:// URI for authenticator apps', () => {
    const uri = buildOtpAuthUri('owner@storepilot.local', 'JBSWY3DPEHPK3PXP');
    expect(uri).toContain(
      'otpauth://totp/StorePilot%3Aowner%40storepilot.local?',
    );
    expect(uri).toContain('secret=JBSWY3DPEHPK3PXP');
    expect(uri).toContain('issuer=StorePilot');
  });
});
