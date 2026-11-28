import { NextResponse, type NextRequest } from "next/server";

/** Передаёт путь страницы в серверный код: по нему закрываем разделы приглашённым перекупам. */
export function middleware(req: NextRequest) {
  const h = new Headers(req.headers);
  h.set("x-path", req.nextUrl.pathname);
  return NextResponse.next({ request: { headers: h } });
}

export const config = { matcher: ["/((?!_next/|favicon.ico|api/|status/|login|register|pending).*)"] };
