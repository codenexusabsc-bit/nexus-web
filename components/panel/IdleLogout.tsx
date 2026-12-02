"use client";

import { startTransition, useEffect } from "react";
import { signOutIdle } from "@/app/(auth)/login/actions";
import { IDLE_COOKIE, idleCookieOptions, isIdleExpired } from "@/lib/inactividad";

const WRITE_EVERY_MS = 30_000;
const CHECK_EVERY_MS = 30_000;
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart", "wheel"] as const;

function readActivity(): string | undefined {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${IDLE_COOKIE}=`))
    ?.split("=")[1];
}

function writeActivity(now: number) {
  const o = idleCookieOptions();
  document.cookie = `${IDLE_COOKIE}=${now}; path=${o.path}; max-age=${o.maxAge}; samesite=${o.sameSite}${o.secure ? "; secure" : ""}`;
}

/**
 * Cierra la sesión tras 30 minutos sin actividad en el panel. La marca vive en
 * una cookie, así que todas las pestañas abiertas cuentan como una sola actividad
 * y el proxy aplica el mismo límite si la pestaña estuvo cerrada.
 */
export function IdleLogout() {
  useEffect(() => {
    let lastWrite = 0;
    let done = false;

    const touch = () => {
      const now = Date.now();
      if (now - lastWrite < WRITE_EVERY_MS) return;
      lastWrite = now;
      writeActivity(now);
    };

    const check = () => {
      if (done || !isIdleExpired(readActivity())) return;
      done = true;
      startTransition(() => signOutIdle());
    };

    // Al volver a la pestaña (o despertar el equipo) se revisa antes de contar actividad.
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };

    check();
    touch();
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(check, CHECK_EVERY_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);

  return null;
}
