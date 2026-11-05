import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync,
  renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

/** Provider-private storage only. The gateway remains the owner of domain checkpoints. */
export interface ProviderJournal {
  load(): unknown;
  save(value: unknown): void;
  close(): void;
}

const AAD = Buffer.from("anpi.provider-journal.v1");
const MAX_PLAINTEXT = 8 * 1024 * 1024;
const unavailable = () => new Error("The private provider journal is unavailable; reconcile before continuing.");
const ownerFile = (path: string) => {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || stat.nlink !== 1
    || (stat.mode & 0o077) !== 0) throw unavailable();
  return stat;
};

/**
 * One process on one host owns this encrypted journal. A second owner is refused;
 * distributed leases and restoration of old disk snapshots are not supported.
 * No key, plaintext history or thinking signature is written to the journal.
 */
export class EncryptedProviderJournal implements ProviderJournal {
  private readonly path: string;
  private readonly lockPath: string;
  private readonly lockId = randomUUID();
  private key: Buffer | null = null;
  private owned = false;
  private poisoned = false;

  constructor(private readonly directory: string, keyFile: string) {
    this.path = join(directory, "turns.enc");
    this.lockPath = join(directory, "owner.lock");
    try {
      if (!isAbsolute(directory) || resolve(directory) !== directory || !isAbsolute(keyFile)) throw unavailable();
      const dir = lstatSync(directory);
      if (!dir.isDirectory() || dir.isSymbolicLink() || dir.uid !== process.getuid?.() || (dir.mode & 0o077) !== 0) throw unavailable();
      ownerFile(keyFile);
      const fd = openSync(keyFile, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        if (fstatSync(fd).size !== 32) throw unavailable();
        this.key = readFileSync(fd);
      } finally { closeSync(fd); }
      // Never race another process by unlinking a supposedly stale PID lock.
      // An unclean owner exit requires a bounded operator reconciliation.
      if (existsSync(this.lockPath)) throw unavailable();
      const fdLock = openSync(this.lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        this.owned = true;
        writeFileSync(fdLock, JSON.stringify({ host: hostname(), pid: process.pid, id: this.lockId }));
        fsyncSync(fdLock);
      } finally { closeSync(fdLock); }
      this.syncDirectory();
    } catch {
      this.close(); throw unavailable();
    }
  }

  private syncDirectory(): void {
    const fd = openSync(this.directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { fsyncSync(fd); } finally { closeSync(fd); }
  }
  private ready(): Buffer {
    if (!this.key || !this.owned || this.poisoned) throw unavailable();
    if (ownerFile(this.lockPath).size > 4096 || JSON.parse(readFileSync(this.lockPath, "utf8")).id !== this.lockId) throw unavailable();
    return this.key;
  }
  load(): unknown {
    try {
      const key = this.ready();
      if (!existsSync(this.path)) return null;
      if (ownerFile(this.path).size > MAX_PLAINTEXT * 2) throw unavailable();
      const fd = openSync(this.path, constants.O_RDONLY | constants.O_NOFOLLOW);
      let raw: string;
      try { raw = readFileSync(fd, "utf8"); } finally { closeSync(fd); }
      const stored = JSON.parse(raw);
      if (stored.version !== 1 || Object.keys(stored).sort().join() !== "ciphertext,iv,tag,version"
        || ![stored.iv, stored.tag, stored.ciphertext].every(v => typeof v === "string" && /^[A-Za-z0-9+/]*={0,2}$/.test(v))) throw unavailable();
      const iv = Buffer.from(stored.iv, "base64"), tag = Buffer.from(stored.tag, "base64");
      if (iv.length !== 12 || tag.length !== 16) throw unavailable();
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAAD(AAD); decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(Buffer.from(stored.ciphertext, "base64")), decipher.final()]);
      try {
        if (plain.length > MAX_PLAINTEXT) throw unavailable();
        return JSON.parse(plain.toString("utf8"));
      } finally { plain.fill(0); }
    } catch { this.poisoned = true; throw unavailable(); }
  }
  save(value: unknown): void {
    let temporary: string | null = null;
    let plain: Buffer | null = null;
    try {
      const key = this.ready();
      plain = Buffer.from(JSON.stringify(value));
      if (plain.length > MAX_PLAINTEXT) throw unavailable();
      const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(AAD);
      const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
      const stored = JSON.stringify({ version: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") });
      temporary = join(this.directory, `write-${this.lockId}-${randomUUID()}.tmp`);
      const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { writeFileSync(fd, stored); fsyncSync(fd); } finally { closeSync(fd); }
      if (existsSync(this.path)) ownerFile(this.path);
      renameSync(temporary, this.path); temporary = null;
      this.syncDirectory();
    } catch { this.poisoned = true; throw unavailable(); }
    finally {
      plain?.fill(0);
      if (temporary && existsSync(temporary)) unlinkSync(temporary);
    }
  }
  close(): void {
    this.key?.fill(0); this.key = null;
    if (this.owned) {
      try {
        ownerFile(this.lockPath);
        if (JSON.parse(readFileSync(this.lockPath, "utf8")).id === this.lockId) {
          unlinkSync(this.lockPath); this.syncDirectory();
        }
      } finally { this.owned = false; }
    }
  }
}
