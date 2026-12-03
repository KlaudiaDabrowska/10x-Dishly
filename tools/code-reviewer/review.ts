import { APICallError } from "ai";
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

  const { review, model, costUsd } = await runReview(diff, "openrouter/free", apiKey);
  process.stdout.write(JSON.stringify({ model, costUsd, ...review }, null, 2) + "\n");
}

main().catch((error: unknown) => {
  const status = APICallError.isInstance(error) ? error.statusCode : undefined;
  const cause = error instanceof Error ? error.name : "UnknownError";
  process.stderr.write(`Review nie powiodło się (${status ?? cause}).\n`);
  process.exitCode = 1;
});
