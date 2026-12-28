import { after } from "next/server";
import { submitApplication } from "@/features/portal/applications";
import { readForm } from "@/features/portal/read-form";
import { startScreening } from "@/lib/start-screening";

export async function POST(request: Request) {
  const form = await readForm(request, "submit");
  if (form instanceof Response) return form;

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
