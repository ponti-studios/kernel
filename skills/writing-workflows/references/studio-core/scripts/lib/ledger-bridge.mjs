// Bridge from a generating skill to the shared ledger (~/.studio).
//
// The ledger sits beside this file in studio-core, so every bundled skill reaches it
// the same way and no skill reaches across folders. The ledger is loaded lazily and
// inside the try: a missing or broken ledger is reported, and the render goes on.
// Set STUDIO_LEDGER_LIB to point at another copy (tests use this).
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";

const libDir = () => process.env.STUDIO_LEDGER_LIB ?? import.meta.dirname;

async function loadLedger() {
  const base = libDir();
  const { appendEvent, registerAsset } = await import(join(base, "ledger.mjs"));
  const { PRICE_BOOK } = await import(join(base, "prices.mjs"));
  return { appendEvent, registerAsset, PRICE_BOOK };
}

const costFor = (costUsd, priceBook, basis = "provider generation record") =>
  typeof costUsd === "number"
    ? { usd: costUsd, source: "reported", price_book: priceBook, basis }
    : { usd: null, source: "unknown", price_book: priceBook, basis: "provider did not report a price" };

/**
 * Record one paid model call, whether or not it worked: a failed or filtered call
 * can still be billed. Cost is only ever what the provider reported. `outputPath`
 * is the file to hash and keep; `displayPath` is where it will live if that
 * differs. Never throws: returns null when the event could not be written.
 */
export async function recordCall({
  tool,
  stage,
  model,
  ok = true,
  error,
  latencyMs,
  costUsd,
  costBasis,
  tokens,
  units,
  prompt,
  promptSha256,
  params,
  requestId,
  idempotencyKey,
  tags,
  outputPath,
  displayPath,
  assetKind,
}) {
  try {
    const { appendEvent, registerAsset, PRICE_BOOK } = await loadLedger();
    const cost = costFor(costUsd, PRICE_BOOK, costBasis);
    const hash =
      promptSha256 ?? (typeof prompt === "string" ? createHash("sha256").update(prompt).digest("hex") : null);
    const { event } = appendEvent({
      tool,
      surface: "cli",
      stage,
      provider: "openrouter",
      model,
      status: ok ? "succeeded" : "failed",
      error: ok ? null : String(error?.message ?? error ?? "unknown error"),
      latency_ms: latencyMs ?? null,
      prompt_sha256: hash,
      params,
      units,
      tokens,
      cost,
      // every call is its own spend, so never let two share a key
      idem: idempotencyKey ?? `call-${randomUUID()}`,
      provider_request_id: requestId ?? null,
      tags,
    });
    let assetSha = null;
    if (ok && outputPath) {
      try {
        const { asset } = registerAsset(
          { path: outputPath, display_path: displayPath, run_id: event.id, kind: assetKind, model, prompt_sha256: hash },
          { copyBlob: true },
        );
        assetSha = asset.sha256;
      } catch (err) {
        console.error(`ledger: the call was recorded but its ${assetKind ?? "file"} was not: ${err instanceof Error ? err.message : err}`);
      }
    }
    return { eventId: event.id, assetSha, cost };
  } catch (err) {
    console.error(`ledger: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** One image generation call. */
export function recordImageCall({ costBasis = "provider response usage.cost", ...call }) {
  return recordCall({
    ...call,
    stage: "render",
    units: { count: call.ok === false ? 0 : 1, unit: "image" },
    costBasis,
    assetKind: "image",
  });
}

/**
 * One speech call: characters spoken, what it cost, and the audio file. The dedupe
 * key is the provider request id, so two identical lines are two spends.
 */
export function recordSpeech({ voice, text, generationId, ...call }) {
  return recordCall({
    ...call,
    stage: "speech",
    params: { voice },
    prompt: text,
    units: { count: text.length, unit: "character" },
    requestId: generationId,
    idempotencyKey: generationId,
    assetKind: "audio",
  });
}

/**
 * Wrap a text model so every call it makes lands in the ledger, including the ones
 * whose reply is thrown away later. `eventIds` lists what was written.
 */
export function ledgeredTextModel(inner, { tool, stage, model }) {
  const eventIds = [];
  const record = async (input, started, call) => {
    const recorded = await recordCall({
      tool,
      stage,
      model: input.model ?? model,
      latencyMs: Date.now() - started,
      prompt: JSON.stringify([input.system ?? null, input.user ?? null]),
      costBasis: "provider usage.cost",
      ...call,
    });
    if (recorded) eventIds.push(recorded.eventId);
  };
  return {
    eventIds,
    async generate(input) {
      const started = Date.now();
      let result;
      try {
        result = await inner.generate(input);
      } catch (error) {
        await record(input, started, { ok: false, error, requestId: error?.providerRequestId });
        throw error;
      }
      const usage = result.usage ?? {};
      await record(input, started, {
        ok: true,
        requestId: result.providerRequestId,
        costUsd: usage.costUsd,
        tokens: { in: usage.promptTokens ?? 0, out: usage.completionTokens ?? 0 },
      });
      return result;
    },
  };
}
