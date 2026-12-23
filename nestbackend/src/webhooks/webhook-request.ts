import { lookup, type LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { BadRequestException } from '@nestjs/common';

const TIMEOUT_MS = 5_000;
const MAX_RESPONSE_CHARS = 500;

// Separate lists: in a shared one, the IPv4-mapped rule matches every IPv4 address.
const privateIpv4 = new BlockList();
const privateIpv6 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  privateIpv4.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  // IPv6 forms that carry an IPv4 address inside them.
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  privateIpv6.addSubnet(network, prefix, 'ipv6');
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return true;
  return family === 6
    ? privateIpv6.check(address, 'ipv6')
    : privateIpv4.check(address, 'ipv4');
}

/** For local development and tests, where the receiver runs on this machine. */
function privateHostsAllowed() {
  return process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS === 'true';
}

function hostOf(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, '');
}

/** Rejects addresses that are visibly internal. DNS names are checked on delivery. */
export function assertWebhookUrl(rawUrl: string): void {
  const url = new URL(rawUrl);
  const host = hostOf(url);
  const isPrivate =
    /(^|\.)localhost\.?$/i.test(host) ||
    (isIP(host) > 0 && isPrivateAddress(host));
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    (isPrivate && !privateHostsAllowed())
  ) {
    throw new BadRequestException(
      'Webhook URL must be an http(s) address on the public internet',
    );
  }
}

// Checked as part of connecting, so DNS cannot change between check and use.
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    if (addresses.some(({ address }) => isPrivateAddress(address))) {
      return callback(
        new Error('Webhook host resolves to a private network address'),
        '',
      );
    }
    if (options.all) return callback(null, addresses);
    const [first]: LookupAddress[] = addresses;
    callback(null, first.address, first.family);
  });
};

/** Sends one delivery. Redirects are not followed, as they could lead inside the network. */
export async function postWebhook(
  rawUrl: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ statusCode: number; body: string }> {
  assertWebhookUrl(rawUrl);
  const url = new URL(rawUrl);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const request = send(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(privateHostsAllowed() ? {} : { lookup: publicOnlyLookup }),
      },
      (response) => {
        let text = '';
        const finish = () =>
          resolve({
            statusCode: response.statusCode ?? 0,
            body: text.slice(0, MAX_RESPONSE_CHARS),
          });
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
          if (text.length >= MAX_RESPONSE_CHARS) {
            finish();
            response.destroy();
          }
        });
        response.on('end', finish);
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}
