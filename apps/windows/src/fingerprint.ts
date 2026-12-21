import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';

// Keep the same IDs in both runtimes and across upgrades of the anonymous cache.
export function fingerprint(value: string, digits: 16 | 32) {
  return bytesToHex(sha256(value)).slice(0, digits);
}
