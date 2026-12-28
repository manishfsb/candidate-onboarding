import { config } from "@/lib/config";
import type { FormErrors } from "./applications";
import { sizeError } from "./resume";
import { allowAttempt, busy, type Attempt } from "./submission-limits";

// Leave room for the text fields and multipart headers. Bound chunked requests too.
const bodyLimit = config.resume.maxBytes + 64 * 1024;

const fail = (status: number, errors: FormErrors) => Response.json({ errors }, { status });

/** Reads a form upload within the limits, or returns the response that refuses it. */
export async function readForm(request: Request, kind: Attempt): Promise<FormData | Response> {
  if (!allowAttempt(request.headers, kind)) return fail(busy.status, busy.errors);
  if (Number(request.headers.get("content-length")) > bodyLimit) return fail(413, { resume: sizeError });

  let size = 0;
  try {
    const body = request.body?.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > bodyLimit) throw new Error("Request too large");
        controller.enqueue(chunk);
      },
    }));
    return await new Response(body, { headers: request.headers }).formData();
  } catch {
    if (size > bodyLimit) return fail(413, { resume: sizeError });
    return fail(400, { form: "We couldn’t read the application. Please try again." });
  }
}
