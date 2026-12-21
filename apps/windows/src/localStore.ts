import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// This local cache is optional. Only public hourly rates and anonymised observations
// are written. No clipboard contents, account names, trade URLs or access tokens.
export class LocalStore {
  constructor(private readonly root: string | undefined) {}
  read(name: string): unknown {
    if (!this.root) return;
    try {
      const path = join(this.root, name + '.json');
      if (statSync(path).size < 8 * 1024 * 1024)
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      /* absent / invalid local cache */
    }
  }
  write(name: string, data: unknown) {
    if (!this.root) return;
    try {
      mkdirSync(this.root, { recursive: true });
      const path = join(this.root, name + '.json');
      const temp = path + '.' + process.pid + '.tmp';
      writeFileSync(temp, JSON.stringify(data));
      renameSync(temp, path);
    } catch {
      /* stay usable in memory */
    }
  }
}
