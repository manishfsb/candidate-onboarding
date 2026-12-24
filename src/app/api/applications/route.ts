import { after } from "next/server";
import { submitApplication } from "@/features/portal/applications";
import { allowAttempt, busy } from "@/features/portal/submission-limits";
import { sizeError } from "@/features/portal/resume";
import { config } from "@/lib/config";
import { startScreening } from "@/lib/start-screening";

// Leave room for the text fields and multipart headers. Bound chunked requests too.
const bodyLimit = config.resume.maxBytes + 64 * 1024;

export async function POST(request: Request) {
  if (!allowAttempt(request.headers)) return Response.json({ errors: busy.errors }, { status: busy.status });
  const tooLarge = () => Response.json({ errors: { resume: sizeError } }, { status: 413 });
  if (Number(request.headers.get("content-length")) > bodyLimit) return tooLarge();

  let form: FormData;
  let size = 0;
  try {
    const body = request.body?.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > bodyLimit) throw new Error("Request too large");
        controller.enqueue(chunk);
      },
    }));
    form = await new Response(body, { headers: request.headers }).formData();
  } catch {
    if (size > bodyLimit) return tooLarge();
    return Response.json({ errors: { form: "We couldn’t read the application. Please try again." } }, { status: 400 });
  }

  const result = await submitApplication(form);
  if (result.errors) return Response.json({ errors: result.errors }, { status: result.status });

  const { saved } = result;
  if (saved) {
    after(async () => {
      await Promise.all([saved.confirm(), startScreening(saved.id)]);
    });
  }
  return Response.json(result.receipt, { status: 201 });
}
