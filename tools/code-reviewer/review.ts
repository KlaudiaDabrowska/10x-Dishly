import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import { text } from "node:stream/consumers";
import { runReview } from "./reviewer.ts";

export type { ReviewOutput } from "./reviewer.ts";

async function main() {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    process.stderr.write("Brakuje OPENROUTER_API_KEY.\n");
    process.exitCode = 1;
    return;
  }

  const diff = await text(process.stdin);
  if (!diff.trim()) {
    process.stderr.write("Podaj git diff przez stdin.\n");
    process.exitCode = 1;
    return;
  }

  const generate = (maxOutputTokens: number, timeoutMs: number) =>
    runReview(diff, "openrouter/free", apiKey, {
      maxOutputTokens,
      timeoutMs,
      onStep: ({ model, finishReason }) => {
        const safeModel = /^[\w./:-]+$/.test(model) ? model : "unknown";
        process.stderr.write(`Review model=${safeModel} finish=${finishReason} outputLimit=${maxOutputTokens}\n`);
      },
    });

  const { review, model, costUsd } = await generate(4096, 60_000).catch((error: unknown) => {
    if (!NoObjectGeneratedError.isInstance(error) && !NoOutputGeneratedError.isInstance(error)) throw error;
    process.stderr.write(`Ponawiam review po błędzie odpowiedzi (${error.name}).\n`);
    return generate(8192, 90_000);
  });
  process.stdout.write(JSON.stringify({ model, costUsd, ...review }, null, 2) + "\n");
}

main().catch((error: unknown) => {
  const status = APICallError.isInstance(error) ? error.statusCode : undefined;
  const cause = error instanceof Error ? error.name : "UnknownError";
  process.stderr.write(`Review nie powiodło się (${status ?? cause}).\n`);
  process.exitCode = 1;
});
