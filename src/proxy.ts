import { NextResponse, type NextRequest } from "next/server";
import { isAdmin, isAdminSetUp } from "@/lib/auth";

export function proxy(request: NextRequest) {
  if (isAdmin(request.headers.get("authorization"))) return NextResponse.next();
  // No password prompt here: nothing typed into it could work.
  if (!isAdminSetUp()) {
    return new NextResponse("Sign-in is not set up. Set ADMIN_PASSWORD and restart the app.", { status: 403 });
  }
  return new NextResponse("Sign in to see this page", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Hiring admin"' },
  });
}

export const config = { matcher: ["/admin/:path*", "/api/admin/:path*"] };
