// studio-videogen's ledger entry point. The bridge itself lives in studio-core.
import {
  recordCall as call,
  recordImageCall as image,
  recordSpeech as speech,
} from "../../../studio-core/scripts/lib/ledger-bridge.mjs";

const tool = "studio-videogen";
export const recordCall = (args) => call({ tool, ...args });
export const recordImageCall = (args) => image({ tool, ...args });
export const recordSpeech = (args) => speech({ tool, ...args });
