// Stage generators. Model-agnostic: each function takes the text model first, so
// tests inject a fake and the CLI injects the real client from the runtime.
// Nothing here touches the network.

import { generateJson } from "../drafts.mjs";
import { SOCIAL_CLIP_SYSTEM_PROMPT, SOCIAL_CLIP_USER_PROMPT } from "./clips-prompts.mjs";
import { socialClipDraftSchema } from "./clips-schema.mjs";

export const STAGES = ["social-clips"];

export const generators = {
  "social-clips": (text, script, options = {}) =>
    generateJson(text, socialClipDraftSchema, {
      system: SOCIAL_CLIP_SYSTEM_PROMPT,
      user: SOCIAL_CLIP_USER_PROMPT(script),
      options: { ...options },
    }),
};
