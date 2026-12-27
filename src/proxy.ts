import { NextResponse, type NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth";

export function proxy(request: NextRequest) {
  if (isAdmin(request.headers)) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) {
    return new NextResponse("Sign in to see this page", { status: 401 });
  }
  const login = new URL("/login", request.url);
  if (pathname !== "/admin" || search) login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/admin/:path*", "/api/admin/:path*"] };
