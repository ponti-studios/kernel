// Draft validation for this skill. Combinators come from the runtime.

import { array, object, string } from "../validate.mjs";

export const socialClipDraftSchema = object({
  tiktok_clips: array(
    object({
      hook: string({ min: 1 }),
      timestamp: string({ min: 1 }),
      visual: string({ min: 1 }),
      caption: string({ min: 1 }),
    }),
    { min: 0 },
  ),
});
