import { reconcileAbandonedProviderJournal } from "./recovery";

// Explicit offline operator entry point. No provider/DB port, key or network.
const args = process.argv.slice(2);
try {
  if (args.length !== 4 || args[3] !== "--acknowledge-unknown-outcome") throw new Error("arguments");
  console.log(JSON.stringify(reconcileAbandonedProviderJournal({ directory: args[0], expectedOwnerDigest: args[1],
    expectedJournalDigest: args[2], acknowledgeUnknownOutcome: true })));
} catch {
  console.error("Provider journal recovery refused; inspect the preserved owner and state evidence.");
  process.exitCode = 1;
}
