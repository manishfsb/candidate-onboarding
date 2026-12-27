import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { config, isLive } from "../config";

type Effort = "low" | "medium" | "high";

export interface AiResult<T> {
  data: T;
  model: string;
  isMock: boolean;
}

export class AiError extends Error {}

const client = () => new Anthropic({ timeout: 4 * 60_000, maxRetries: 2 });

/**
 * If a safety check declines a request, the API retries it on a suitable model. Haiku does not support
 * this, so a declined request fails there and goes to a person.
 */
const fallback = config.claudeModel.startsWith("claude-haiku")
  ? {}
  : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const };

/**
 * Asks Claude for data in a fixed shape. `mock` supplies the answer when there is no API key.
 * Put untrusted text (resumes, transcripts, web pages) in `prompt`, never in `system`.
 */
export async function generateObject<T extends z.ZodType>(input: {
  schema: T;
  system: string;
  prompt: string;
  pdf?: Buffer;
  effort?: Effort;
  mock: () => z.infer<T>;
}): Promise<AiResult<z.infer<T>>> {
  if (!isLive.ai()) return { data: input.schema.parse(input.mock()), model: "mock", isMock: true };

  const response = await client().beta.messages.parse({
    ...fallback,
    model: config.claudeModel,
    max_tokens: 16000,
    system: input.system,
    messages: [
      {
        role: "user",
        content: [
          ...(input.pdf
            ? [{
                type: "document" as const,
                source: {
                  type: "base64" as const,
                  media_type: "application/pdf" as const,
                  data: input.pdf.toString("base64"),
                },
              }]
            : []),
          { type: "text" as const, text: input.prompt },
        ],
      },
    ],
    output_config: { format: betaZodOutputFormat(input.schema), effort: input.effort ?? "medium" },
  });
  if (response.stop_reason !== "end_turn" || response.parsed_output == null)
    throw new AiError(`Claude returned no usable answer (${response.stop_reason})`);
  // Checked again here: some limits, such as score ranges, are not enforced by the API.
  return { data: input.schema.parse(response.parsed_output), model: response.model, isMock: false };
}

/** Asks Claude for text. `web` lets it search and read pages, and returns the pages it found. */
export async function generateText(input: {
  system: string;
  prompt: string;
  effort?: Effort;
  web?: { maxSearches: number };
  mock: () => string;
}): Promise<AiResult<string> & { sources: string[] }> {
  if (!isLive.ai()) return { data: input.mock(), model: "mock", isMock: true, sources: [] };

  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: input.prompt }];
  const text: string[] = [];
  const sources = new Set<string>();
  // Long searches can pause. Sending the reply back lets Claude continue.
  for (let turn = 0; turn < 5; turn++) {
    const response = await client()
      .beta.messages.stream({
        ...fallback,
        model: config.claudeModel,
        max_tokens: 32000,
        system: input.system,
        messages,
        output_config: { effort: input.effort ?? "medium" },
        ...(input.web && {
          tools: [
            // "direct" stops Claude from searching through code it writes. When that code failed, it paid for the same searches twice.
            { type: "web_search_20260318" as const, name: "web_search" as const, max_uses: input.web.maxSearches, allowed_callers: ["direct" as const] },
            {
              type: "web_fetch_20260318" as const,
              name: "web_fetch" as const,
              max_uses: input.web.maxSearches,
              max_content_tokens: 10000,
              allowed_callers: ["direct" as const],
            },
          ],
        }),
      })
      .finalMessage();

    for (const block of response.content) {
      if (block.type === "text") text.push(block.text);
      if (block.type === "web_search_tool_result" && Array.isArray(block.content))
        for (const result of block.content) sources.add(result.url);
      if (block.type === "web_fetch_tool_result" && block.content.type === "web_fetch_result") sources.add(block.content.url);
    }
    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });
      continue;
    }
    if (response.stop_reason !== "end_turn" || !text.join("").trim())
      throw new AiError(`Claude returned no usable answer (${response.stop_reason})`);
    return { data: text.join(""), model: response.model, isMock: false, sources: [...sources] };
  }
  throw new AiError("Claude did not finish in time");
}
