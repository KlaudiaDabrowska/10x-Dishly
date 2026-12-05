import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import type { ApiProvider, ProviderOptions, ProviderResponse } from "promptfoo";
import { ZodError } from "zod";
import { runReview, type ReviewUsage } from "../reviewer.ts";

const models = new Set(["nvidia/nemotron-3.5-super-vl:free", "baidu/ernie-5.5-flash-preview:free"]);

export default class ReviewProvider implements ApiProvider {
  private readonly model: string;

  constructor(options: ProviderOptions) {
    const config: unknown = options.config;
    const model = config && typeof config === "object" && "model" in config ? config.model : undefined;
    if (typeof model !== "string" || !models.has(model)) {
      throw new Error("Choose one of the configured free reviewer models.");
    }
    this.model = model;
  }

  id() {
    return this.model;
  }

  async callApi(diff: string): Promise<ProviderResponse> {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) return { error: "Missing OPENROUTER_API_KEY." };

    let usage: ReviewUsage | undefined;
    try {
      const { review, model, costUsd } = await runReview(diff, this.model, apiKey, {
        onStep: (step) => {
          usage = step;
        },
      });
      return {
        output: JSON.stringify(review),
        cost: costUsd ?? undefined,
        metadata: { model, costUsd },
      };
    } catch (error) {
      if (APICallError.isInstance(error)) {
        return {
          error: `API error: HTTP ${error.statusCode ?? "unknown"}`,
          metadata: { rateLimitRetryable: false },
        };
      }
      if (
        NoOutputGeneratedError.isInstance(error) ||
        NoObjectGeneratedError.isInstance(error) ||
        error instanceof ZodError
      ) {
        const finishReason = usage?.finishReason ?? "unknown";
        return {
          error: `Invalid structured output: ${error.name} (finish: ${finishReason})`,
          cost: usage?.costUsd ?? undefined,
          metadata: usage,
        };
      }
      const cause = error instanceof Error ? error.name : "unknown";
      return { error: `Reviewer execution error: ${cause}` };
    }
  }
}
