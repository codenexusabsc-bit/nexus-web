import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { IDLE_COOKIE, idleCookieOptions, isIdleExpired } from "@/lib/inactividad";

/**
 * Rutas que exigen sesión iniciada. El resto del sitio es público
 * (landing, presentación, firma por enlace, verificación).
 * - "/panel"       panel privado de los socios
 * - "/restablecer" nueva contraseña (requiere la sesión del enlace de recuperación)
 * - "/cambiar-contrasena" cambio obligatorio de la contraseña temporal
 */
const PRIVATE_PATHS = ["/panel", "/restablecer", "/cambiar-contrasena"];

function isPrivatePath(pathname: string): boolean {
  return PRIVATE_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  );
}

/**
 * Refresca la sesión de Supabase en cada petición y aplica la
 * protección de rutas. Devuelve la respuesta con las cookies actualizadas.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
          Object.entries(headers).forEach(([key, value]) =>
            response.headers.set(key, value)
          );
        },
      },
    }
  );

  // getClaims() valida la firma del JWT; no confiar en getSession() en servidor.
  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (!isAuthenticated && isPrivatePath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", `${pathname}${search}`);
    return redirectWithCookies(url, response);
  }

  // Inactividad: más de 30 minutos sin usar el panel cierra la sesión.
  // No aplica a /restablecer: esa sesión la abre un enlace de recuperación.
  if (isAuthenticated && isIdleTrackedPath(pathname)) {
    if (isIdleExpired(request.cookies.get(IDLE_COOKIE)?.value)) {
      await supabase.auth.signOut({ scope: "local" });
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("expirada", "1");
      url.searchParams.set("next", `${pathname}${search}`);
      const redirect = redirectWithCookies(url, response);
      redirect.cookies.delete(IDLE_COOKIE);
      return redirect;
    }
    response.cookies.set(IDLE_COOKIE, String(Date.now()), idleCookieOptions());
  }

  if (isAuthenticated && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/panel";
    url.search = "";
    return redirectWithCookies(url, response);
  }

  return response;
}

function isIdleTrackedPath(pathname: string): boolean {
  return ["/panel", "/cambiar-contrasena"].some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  );
}

/** Redirige conservando las cookies de sesión ya refrescadas. */
function redirectWithCookies(url: URL, from: NextResponse) {
  const redirect = NextResponse.redirect(url);
  from.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return redirect;
}
