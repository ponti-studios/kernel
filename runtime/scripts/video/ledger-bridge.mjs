// generate-video's ledger entry point. The bridge itself lives in runtime/.
import {
  recordCall as call,
  recordImageCall as image,
  recordSpeech as speech,
} from "../lib/ledger-bridge.mjs";

const tool = "studio-videogen";
export const recordCall = (args) => call({ tool, ...args });
export const recordImageCall = (args) => image({ tool, ...args });
export const recordSpeech = (args) => speech({ tool, ...args });
