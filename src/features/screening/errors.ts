import Anthropic from "@anthropic-ai/sdk";
import { ZodError } from "zod";
import { AiError } from "@/lib/adapters/ai";

/** A problem whose message is already clear enough to show to a recruiter. */
export class ScreeningError extends Error {}

/** Turns an AI failure into a message a recruiter can act on. The original stays in `cause`. */
export function explainAiError(error: unknown, subject: "resume" | "research" | "interview"): Error {
  const say = (message: string) => new ScreeningError(message, { cause: error });
  if (error instanceof ScreeningError) return error;
  if (error instanceof AiError) {
    if (error.message.includes("(refusal)"))
      return say(`Claude declined to process this ${subject}. A person should review it.`);
    return say(`Claude did not finish its answer for this ${subject}. Try again.`);
  }
  if (error instanceof Anthropic.APIConnectionError) return say("Could not reach Claude. Try again.");
  if (error instanceof Anthropic.APIError) {
    if (error.status === 400 && /pdf|document/i.test(error.message))
      return say("The PDF could not be read. It may be damaged or password protected.");
    if (error.status === 401 || error.status === 403) return say("Claude refused the API key. Check the setup.");
    if (error.status === 429 || (error.status ?? 0) >= 500) return say("Claude is busy. Try again in a few minutes.");
    return say(`Claude rejected the request (${error.status}).`);
  }
  // The SDK throws a plain AnthropicError when the answer does not match the schema.
  if (error instanceof ZodError || error instanceof SyntaxError || error instanceof Anthropic.AnthropicError)
    return say("Claude returned an answer in the wrong format. Try again.");
  return error instanceof Error ? error : new Error(String(error));
}
