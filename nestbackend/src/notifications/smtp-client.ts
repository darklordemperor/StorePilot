import { addAbortSignal } from 'node:stream';
import { smtpCircuit } from '../common/scale/resilience';
import { randomUUID } from 'node:crypto';
import { connect as connectTcp, isIP, type Socket } from 'node:net';
import { hostname } from 'node:os';
import { connect as connectTls } from 'node:tls';

const TIMEOUT_MS = 15_000;

export interface SmtpConfig {
  host: string;
  port: number;
  /** TLS from the first byte (port 465). Otherwise STARTTLS is used when offered. */
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
}

export function resolveSmtpConfig(
  env: NodeJS.ProcessEnv = process.env,
): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim();
  if (!host) return null;
  const secure = env.SMTP_SECURE === 'true';
  return {
    host,
    port: Number(env.SMTP_PORT) || (secure ? 465 : 587),
    secure,
    user: env.SMTP_USER?.trim() || undefined,
    password: env.SMTP_PASSWORD || undefined,
    from:
      env.SMTP_FROM?.trim() || env.SMTP_USER?.trim() || `storepilot@${host}`,
  };
}

function assertAddress(address: string) {
  // Also stops line breaks from adding commands or headers.
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(address)) {
    throw new Error('Invalid email address');
  }
  return address;
}

function encodeHeader(value: string) {
  // Encoded words are limited to 75 characters, so long subjects are split.
  const words: string[] = [];
  let chunk = '';
  for (const character of value.replace(/[\r\n]+/g, ' ')) {
    if (Buffer.byteLength(chunk + character) > 42) {
      words.push(chunk);
      chunk = '';
    }
    chunk += character;
  }
  words.push(chunk);
  return words
    .map((word) => `=?UTF-8?B?${Buffer.from(word).toString('base64')}?=`)
    .join('\r\n ');
}

export function buildEmail(from: string, message: EmailMessage): string {
  const body = Buffer.from(message.text)
    .toString('base64')
    .replace(/.{76}/g, '$&\r\n');
  return [
    `From: StorePilot <${from}>`,
    `To: ${message.to.join(', ')}`,
    `Subject: ${encodeHeader(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${from.split('@')[1]}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

function opened(socket: Socket, event: 'connect' | 'secureConnect') {
  // Keeps a late socket error from crashing the process between commands.
  socket.on('error', () => undefined);
  socket.setTimeout(TIMEOUT_MS, () =>
    socket.destroy(new Error('SMTP connection timed out')),
  );
  return new Promise<Socket>((resolve, reject) => {
    socket.once('error', reject);
    socket.once(event, () => {
      socket.off('error', reject);
      resolve(socket);
    });
  });
}

function readReply(socket: Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let reply = '';
    const stop = () => {
      socket.pause();
      socket.off('data', onData).off('error', onError).off('close', onClose);
    };
    const onData = (chunk: Buffer) => {
      reply += chunk.toString('utf8');
      // The last line of a reply has a space, not a dash, after the code.
      if (/(^|\n)\d{3} [^\n]*\n$/.test(reply)) {
        stop();
        resolve(reply);
      }
    };
    const onError = (error: Error) => {
      stop();
      reject(error);
    };
    const onClose = () =>
      onError(new Error('SMTP server closed the connection'));
    if (socket.destroyed) return onClose();
    socket.on('data', onData).on('error', onError).on('close', onClose);
    socket.resume();
  });
}

/** `step` names the command in errors, so credentials never reach a log. */
async function command(
  socket: Socket,
  step: string,
  line: string | null,
  expected: number,
) {
  if (line !== null) socket.write(`${line}\r\n`);
  const reply = await readReply(socket);
  if (!reply.startsWith(String(expected))) {
    throw new Error(`SMTP ${step} failed: ${reply.trim().slice(0, 200)}`);
  }
  return reply;
}

async function authenticate(
  socket: Socket,
  capabilities: string,
  user: string,
  password: string,
) {
  const base64 = (value: string) => Buffer.from(value).toString('base64');
  if (/^250[ -]AUTH\b.*\bPLAIN\b/im.test(capabilities)) {
    const token = base64(`\0${user}\0${password}`);
    await command(socket, 'AUTH', `AUTH PLAIN ${token}`, 235);
    return;
  }
  await command(socket, 'AUTH', 'AUTH LOGIN', 334);
  await command(socket, 'AUTH', base64(user), 334);
  await command(socket, 'AUTH', base64(password), 235);
}

export async function sendEmail(config: SmtpConfig, message: EmailMessage) {
  assertAddress(config.from);
  message.to.forEach(assertAddress);
  return smtpCircuit.run(() => deliver(config, message));
}

async function deliver(
  config: SmtpConfig,
  message: EmailMessage,
): Promise<void> {
  const from = assertAddress(config.from);
  const recipients = message.to.map(assertAddress);
  const tlsOptions = isIP(config.host) ? {} : { servername: config.host };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let socket = config.secure
    ? await opened(
        addAbortSignal(
          signal,
          connectTls({ host: config.host, port: config.port, ...tlsOptions }),
        ),
        'secureConnect',
      )
    : await opened(
        connectTcp({ port: config.port, host: config.host, signal }),
        'connect',
      );

  try {
    const hello = `EHLO ${hostname().replace(/[^a-zA-Z0-9.-]/g, '') || 'storepilot'}`;
    await command(socket, 'greeting', null, 220);
    let capabilities = await command(socket, 'EHLO', hello, 250);
    let encrypted = config.secure;
    if (!encrypted && /^250[ -]STARTTLS/im.test(capabilities)) {
      await command(socket, 'STARTTLS', 'STARTTLS', 220);
      socket = await opened(
        addAbortSignal(signal, connectTls({ socket, ...tlsOptions })),
        'secureConnect',
      );
      encrypted = true;
      capabilities = await command(socket, 'EHLO', hello, 250);
    }
    if (config.user && config.password) {
      if (!encrypted) {
        throw new Error('SMTP server offers no TLS, so the login was not sent');
      }
      await authenticate(socket, capabilities, config.user, config.password);
    }
    await command(socket, 'MAIL FROM', `MAIL FROM:<${from}>`, 250);
    for (const recipient of recipients) {
      await command(socket, 'RCPT TO', `RCPT TO:<${recipient}>`, 250);
    }
    await command(socket, 'DATA', 'DATA', 354);
    // The base64 body has no line starting with a dot, so none needs escaping.
    const email = buildEmail(from, { ...message, to: recipients });
    await command(socket, 'message', `${email}\r\n.`, 250);
    socket.end('QUIT\r\n');
  } finally {
    // Lets QUIT go out first; the socket timeout covers a server that hangs.
    if (!socket.writableEnded) socket.destroy();
    socket.resume();
  }
}
