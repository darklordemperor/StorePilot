/** Browsers do not send the part after # to servers, so it stays out of logs. */
export function frontendLink(path: string, token: string) {
  const origin = process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000';
  return `${origin.replace(/\/+$/, '')}${path}#token=${token}`;
}
