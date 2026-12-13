import { test } from "node:test";
import assert from "node:assert/strict";

import {
  STAGES as SCRIPT_STAGES,
  generators as scriptGenerators,
} from "../scripts/lib/studio/script-generate.mjs";
import {
  STAGES as SCENES_STAGES,
  generators as scenesGenerators,
} from "../scripts/lib/studio/scenes-generate.mjs";
import {
  STAGES as CLIPS_STAGES,
  generators as clipsGenerators,
} from "../scripts/lib/studio/clips-generate.mjs";
import {
  STAGES as SOCIAL_STAGES,
  generators as socialGenerators,
} from "../scripts/lib/studio/social-generate.mjs";
import {
  STAGES as VIDEO_STAGES,
  generators as videoGenerators,
} from "../scripts/lib/studio/video-generate.mjs";

const SCRIPT = { title: "T", sections: [{ title: "S", body: "B" }] };
const fake = (content) => ({
  async generate() {
    return { content, providerRequestId: "req_1", usage: { promptTokens: 1, completionTokens: 2 } };
  },
});

// studio-script

const scriptRun = scriptGenerators["script"];

test("declares its stage", () => {
  assert.ok(SCRIPT_STAGES.includes("script"));
});

test("script returns its draft shape", async () => {
  const { draft } = await scriptRun(
    fake(JSON.stringify({ title: "T", sections: [{ title: "S", body: "B" }] })),
    "brief text",
  );
  assert.deepEqual(draft, { title: "T", sections: [{ title: "S", body: "B" }] });
});

test("rejects non-JSON model output", async () => {
  await assert.rejects(() => scriptRun(fake("not json at all"), "brief text"));
});

// studio-scenes

const scenesRun = scenesGenerators["scenes"];

test("declares its stage", () => {
  assert.ok(SCENES_STAGES.includes("scenes"));
});

test("scenes returns its draft shape", async () => {
  const { draft } = await scenesRun(fake(JSON.stringify([{ id: "s1", prompt: "P" }])), SCRIPT);
  assert.deepEqual(draft, [{ id: "s1", prompt: "P" }]);
});

test("rejects non-JSON model output", async () => {
  await assert.rejects(() => scenesRun(fake("not json at all"), SCRIPT));
});

// studio-clips

const clipsRun = clipsGenerators["social-clips"];

test("declares its stage", () => {
  assert.ok(CLIPS_STAGES.includes("social-clips"));
});

test("social-clips returns its draft shape", async () => {
  const { draft } = await clipsRun(
    fake(
      JSON.stringify({
        tiktok_clips: [{ hook: "H", timestamp: "0:12", visual: "V", caption: "C" }],
      }),
    ),
    SCRIPT,
  );
  assert.deepEqual(draft, {
    tiktok_clips: [{ hook: "H", timestamp: "0:12", visual: "V", caption: "C" }],
  });
});

test("rejects non-JSON model output", async () => {
  await assert.rejects(() => clipsRun(fake("not json at all"), SCRIPT));
});

// studio-social

const socialRun = socialGenerators["tweet"];

test("declares its stage", () => {
  assert.ok(SOCIAL_STAGES.includes("tweet"));
});

test("tweet returns its draft shape", async () => {
  const { draft } = await socialRun(fake(JSON.stringify({ tweets: ["one", "two"] })), SCRIPT);
  assert.deepEqual(draft, { tweets: ["one", "two"] });
});

test("x-posts accepts exactly five", async () => {
  const run = socialGenerators["x-posts"];
  const posts = Array.from({ length: 5 }, (_, i) => ({
    id: i + 1,
    type: "insight",
    text: `p${i}`,
  }));
  const { draft } = await run(fake(JSON.stringify({ posts })), SCRIPT);
  assert.equal(draft.posts.length, 5);
});

test("x-posts rejects a sixth post", async () => {
  const run = socialGenerators["x-posts"];
  const posts = Array.from({ length: 6 }, (_, i) => ({
    id: i + 1,
    type: "insight",
    text: `p${i}`,
  }));
  await assert.rejects(() => run(fake(JSON.stringify({ posts })), SCRIPT));
});

test("linkedin returns content", async () => {
  const { draft } = await socialGenerators.linkedin(
    fake(JSON.stringify({ content: "hello" })),
    SCRIPT,
  );
  assert.equal(draft.content, "hello");
});

test("rejects non-JSON model output", async () => {
  await assert.rejects(() => socialRun(fake("not json at all"), SCRIPT));
});

// studio-video

const videoRun = videoGenerators["youtube"];

test("declares its stage", () => {
  assert.ok(VIDEO_STAGES.includes("youtube"));
});

test("youtube returns its draft shape", async () => {
  const { draft } = await videoRun(
    fake(
      JSON.stringify({
        title: "T",
        hook: "H",
        segments: [{ heading: "A", script: "B" }],
        callToAction: "C",
      }),
    ),
    SCRIPT,
  );
  assert.deepEqual(draft, {
    title: "T",
    hook: "H",
    segments: [{ heading: "A", script: "B" }],
    callToAction: "C",
  });
});

test("short-video returns beats", async () => {
  const run = videoGenerators["short-video"];
  const { draft } = await run(
    fake(JSON.stringify({ hook: "H", beats: ["a", "b"], callToAction: "C" })),
    SCRIPT,
  );
  assert.deepEqual(draft, { hook: "H", beats: ["a", "b"], callToAction: "C" });
});

test("rejects non-JSON model output", async () => {
  await assert.rejects(() => videoRun(fake("not json at all"), SCRIPT));
});
