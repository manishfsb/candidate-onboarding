import { NextResponse, type NextRequest } from "next/server";
import { INTERVIEWER_HOME, isAdmin, profileOf } from "@/lib/auth";

export function proxy(request: NextRequest) {
  if (isAdmin(request.headers)) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) {
    return new NextResponse("Sign in to see this page", { status: 401 });
  }
  if (profileOf(request.headers)) return NextResponse.redirect(new URL(INTERVIEWER_HOME, request.url));
  const login = new URL("/login", request.url);
  if (pathname !== "/admin" || search) login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/admin/:path*", "/api/admin/:path*"] };
