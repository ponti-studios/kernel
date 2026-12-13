#!/usr/bin/env node
// Record one paid image call in the shared ledger, for callers that aren't JavaScript.
//
//   echo '{"tool":"…","model":"…","ok":true,"costUsd":0.018,…}' | node record-call.mjs
//
// Takes the fields of recordImageCall() as JSON on stdin and prints what was
// written. Exits 1 when nothing was recorded; the reason is on stderr.
import { recordImageCall } from "./lib/ledger-bridge.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;

try {
  const recorded = await recordImageCall(JSON.parse(input));
  if (recorded) console.log(JSON.stringify(recorded));
  else process.exitCode = 1;
} catch (err) {
  console.error(`ledger: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
}
