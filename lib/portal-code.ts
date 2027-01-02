import 'server-only';
import { scrypt } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);

// The main app issues codes and the separate viewer checks them. Only the
// salted verifier and the hash of the requesting browser's secret are stored.
export async function codeVerifier(code: string, requestHash: string) {
  return (await derive(code, requestHash, 32)) as Buffer;
}
