import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const unavailable = () => new Error("Provider journal recovery refused; preserve evidence and reconcile the exact owner.");
const digest = (value: Buffer) => createHash("sha256").update(value).digest("hex");
function ownedBytes(path: string, maximum: number): Buffer {
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.uid !== process.getuid?.()
    || before.nlink !== 1 || (before.mode & 0o077) !== 0 || before.size > maximum) throw unavailable();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const current = fstatSync(fd);
    if (current.dev !== before.dev || current.ino !== before.ino || current.size > maximum) throw unavailable();
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

/**
 * Explicit, same-host operator action, never part of bridge startup. A dead PID
 * alone is insufficient: both owner and encrypted state must match reviewed
 * evidence. Foreign hosts, live/reused PIDs and unverifiable liveness refuse.
 * Releasing the lock does not reconcile an uncertain vendor request or refund
 * a reservation. The bridge restores IN_FLIGHT as UNKNOWN without resending.
 */
export function reconcileAbandonedProviderJournal(input: {
  directory: string; expectedOwnerDigest: string; expectedJournalDigest: string;
  acknowledgeUnknownOutcome: true;
}): { status: "OWNER_LOCK_RELEASED"; owner_digest: string; journal_digest: string; receipt_path: string } {
  try {
    if (input.acknowledgeUnknownOutcome !== true || !isAbsolute(input.directory) || resolve(input.directory) !== input.directory
      || !/^[a-f0-9]{64}$/.test(input.expectedOwnerDigest) || !/^[a-f0-9]{64}$/.test(input.expectedJournalDigest)) throw unavailable();
    const dir = lstatSync(input.directory);
    if (!dir.isDirectory() || dir.isSymbolicLink() || dir.uid !== process.getuid?.() || (dir.mode & 0o077) !== 0) throw unavailable();
    const lock = join(input.directory, "owner.lock"), journal = join(input.directory, "turns.enc");
    const ownerBytes = ownedBytes(lock, 4096), encryptedBytes = ownedBytes(journal, 16 * 1024 * 1024);
    if (digest(ownerBytes) !== input.expectedOwnerDigest || digest(encryptedBytes) !== input.expectedJournalDigest) throw unavailable();
    const owner = JSON.parse(ownerBytes.toString("utf8"));
    if (Object.keys(owner).sort().join() !== "host,id,pid" || owner.host !== hostname()
      || !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || typeof owner.id !== "string"
      || !/^[a-f0-9-]{36}$/.test(owner.id)) throw unavailable();
    try { process.kill(owner.pid, 0); throw unavailable(); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw unavailable(); }
    const receiptPath = join(input.directory, `recovery-${input.expectedOwnerDigest}.json`);
    // The receipt describes authorization, not completion, until lock removal
    // and its directory fsync have actually completed in this invocation.
    if (existsSync(receiptPath)) throw unavailable();
    const fd = openSync(receiptPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ schema_version: "anpi.provider_recovery.v1", action: "AUTHORIZE_EXACT_ABANDONED_LOCK_RELEASE",
        owner_digest: input.expectedOwnerDigest, journal_digest: input.expectedJournalDigest,
        unknown_outcome_acknowledged: true, reservations_preserved: true }) + "\n");
      fsyncSync(fd);
    } finally { closeSync(fd); }
    const directoryFd = openSync(input.directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      fsyncSync(directoryFd); // The authorization receipt must survive before lock release.
      if (digest(ownedBytes(lock, 4096)) !== input.expectedOwnerDigest
        || digest(ownedBytes(journal, 16 * 1024 * 1024)) !== input.expectedJournalDigest) throw unavailable();
      unlinkSync(lock);
      fsyncSync(directoryFd);
    } finally { closeSync(directoryFd); }
    return { status: "OWNER_LOCK_RELEASED", owner_digest: input.expectedOwnerDigest,
      journal_digest: input.expectedJournalDigest, receipt_path: receiptPath };
  } catch { throw unavailable(); }
}
