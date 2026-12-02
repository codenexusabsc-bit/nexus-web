"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { safeNextPath } from "@/lib/auth";
import { IDLE_COOKIE, idleCookieOptions } from "@/lib/inactividad";
import { createClient } from "@/lib/supabase/server";

export interface LoginState {
  error?: string;
  email?: string;
}

const loginSchema = z.object({
  email: z.email({ error: "Ingresa un correo electrónico válido." }),
  password: z.string().min(1, { error: "Ingresa tu contraseña." }),
});

export async function signIn(
  _prevState: LoginState,
  formData: FormData
): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  const email = typeof formData.get("email") === "string"
    ? String(formData.get("email"))
    : "";

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message, email };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    // Mensaje genérico: no revela si el correo existe.
    return { error: "Correo o contraseña incorrectos.", email };
  }

  // Sesión nueva: la marca de inactividad de una sesión anterior no cuenta.
  (await cookies()).set(IDLE_COOKIE, String(Date.now()), idleCookieOptions());

  const next = safeNextPath(formData.get("next"));

  // Con TOTP activado hace falta el código antes de entrar al panel.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    redirect(`/login/verificar?next=${encodeURIComponent(next)}`);
  }

  redirect(next);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  (await cookies()).delete(IDLE_COOKIE);
  redirect("/login");
}

/** Cierre automático tras 30 minutos sin actividad (temporizador del panel). */
export async function signOutIdle() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  (await cookies()).delete(IDLE_COOKIE);
  redirect("/login?expirada=1");
}
