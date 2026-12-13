// Stage generators. Model-agnostic: each function takes the text model first, so
// tests inject a fake and the CLI injects the real client from the runtime.
// Nothing here touches the network.

import { generateJson, scriptDraftSchema } from "../drafts.mjs";
import { SCRIPT_SYSTEM_PROMPT, SCRIPT_USER_PROMPT } from "./script-prompts.mjs";

export const STAGES = ["script"];

export const generators = {
  script: (text, brief, options = {}) =>
    generateJson(text, scriptDraftSchema, {
      system: SCRIPT_SYSTEM_PROMPT,
      user: SCRIPT_USER_PROMPT(brief),
      options: { ...options },
    }),
};
