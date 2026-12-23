import { NextResponse, type NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth";

export function proxy(request: NextRequest) {
  if (isAdmin(request.headers.get("authorization"))) return NextResponse.next();
  return new NextResponse("Sign in to see this page", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Hiring admin"' },
  });
}

export const config = { matcher: ["/admin/:path*", "/api/admin/:path*"] };
