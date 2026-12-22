import { NextResponse, type NextRequest } from "next/server";

// Simple shared-password gate for the team. Cron calls use CRON_SECRET instead.
export function middleware(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith("/api/cron")) return NextResponse.next();
  const password = process.env.APP_PASSWORD;
  if (!password) return NextResponse.next();
  const header = req.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme === "Basic" && encoded) {
    const [, pass] = atob(encoded).split(":");
    if (pass === password) return NextResponse.next();
  }
  return new NextResponse("Authentication required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Outreach"' } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
