"use server";

import { redirect } from "next/navigation";
import { createClient as createIsolatedClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getPartnerForPasswordChange } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export interface ChangePasswordState {
  error?: string;
  ok?: boolean;
}

const schema = z
  .object({
    current: z.string().min(1, { error: "Escribe tu contraseña actual." }),
    password: z.string().min(12, { error: "Usa al menos 12 caracteres." }),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    error: "Las contraseñas no coinciden.",
    path: ["confirm"],
  })
  .refine((v) => v.password !== v.current, {
    error: "La contraseña nueva debe ser distinta de la actual.",
    path: ["password"],
  });

/**
 * Cambia la contraseña del socio con sesión iniciada. Sirve para el cambio
 * obligatorio de la contraseña temporal y para el cambio voluntario en Seguridad.
 */
export async function changePassword(
  _prevState: ChangePasswordState,
  formData: FormData
): Promise<ChangePasswordState> {
  const user = await getPartnerForPasswordChange();

  const parsed = schema.safeParse({
    current: formData.get("current"),
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  // Comprueba la contraseña actual con un cliente aislado: no toca las cookies
  // de la sesión y evita que una sesión robada cambie la contraseña.
  const verifier = createIsolatedClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const { error: wrongCurrent } = await verifier.auth.signInWithPassword({
    email: user.email,
    password: parsed.data.current,
  });
  if (wrongCurrent) {
    return { error: "La contraseña actual no es correcta." };
  }
  // Cierra solo la sesión de comprobación, no la del navegador.
  await verifier.auth.signOut({ scope: "local" });

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    return {
      error:
        error.code === "same_password"
          ? "La contraseña nueva debe ser distinta de la actual."
          : error.code === "weak_password"
            ? "La contraseña es demasiado débil. Prueba con una más larga."
            : "No se pudo cambiar la contraseña. Inténtalo otra vez.",
    };
  }

  if (user.mustChangePassword) {
    // La columna no es editable por el usuario (ver migración 013).
    const { error: flagError } = await createAdminClient()
      .from("profiles")
      .update({ must_change_password: false })
      .eq("id", user.id);
    if (flagError) {
      return { error: "La contraseña cambió, pero no se pudo desbloquear el panel. Avisa al administrador." };
    }
    redirect("/panel");
  }

  return { ok: true };
}
