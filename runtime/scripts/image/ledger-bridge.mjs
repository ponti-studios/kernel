// generate-image's ledger entry point. The bridge itself lives in runtime/.
import { recordImageCall as record } from "../lib/ledger-bridge.mjs";

export const recordImageCall = (call) => record({ tool: "studio-imagegen", ...call });
