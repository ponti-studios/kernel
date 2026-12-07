// studio-imagegen's ledger entry point. The bridge itself lives in studio-core.
import { recordImageCall as record } from "../../../studio-core/scripts/lib/ledger-bridge.mjs";

export const recordImageCall = (call) => record({ tool: "studio-imagegen", ...call });
