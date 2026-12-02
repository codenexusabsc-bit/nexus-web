/**
 * Cierre de sesión por inactividad. Compartido por el proxy (servidor) y el
 * temporizador del panel (navegador), así que no importa nada de servidor.
 *
 * La cookie guarda el último momento de actividad (ms desde epoch). La escribe
 * el navegador al moverse o teclear y el proxy en cada petición del panel.
 */
export const IDLE_LIMIT_MS = 30 * 60 * 1000;
export const IDLE_COOKIE = "nx_last_activity";
/** Larga a propósito: si la cookie caducara, una sesión vieja parecería recién usada. */
export const IDLE_COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;

/** El navegador también la escribe (temporizador del panel): no puede ser httpOnly. */
export function idleCookieOptions() {
  return {
    path: "/",
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    maxAge: IDLE_COOKIE_MAX_AGE_S,
  };
}

/** true si la marca de actividad existe y es más vieja que el límite. */
export function isIdleExpired(lastActivity: string | undefined, now = Date.now()): boolean {
  const last = Number(lastActivity);
  return Number.isFinite(last) && last > 0 && now - last > IDLE_LIMIT_MS;
}
