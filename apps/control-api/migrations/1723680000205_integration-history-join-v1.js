const { up } = require("./support/history-join-v1.cjs");

exports.up = (pgm) => up(pgm, __dirname);
// This is an append-only history join, not permission to reverse source DDL.
// Restore a verified pre-join backup with its matching old binary if rollback
// is required. Never run an old migrator against the joined ledger.
exports.down = false;
