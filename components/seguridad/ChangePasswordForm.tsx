"use client";

import { useActionState } from "react";
import { KeyRound } from "lucide-react";
import { Alert, Button, Field } from "@/components/ui";
import { changePassword, type ChangePasswordState } from "@/lib/cambiar-contrasena";

/** Formulario de cambio de contraseña (obligatorio en el primer ingreso o voluntario). */
export function ChangePasswordForm({ firstLogin = false }: { firstLogin?: boolean }) {
  const [state, formAction, pending] = useActionState<ChangePasswordState, FormData>(changePassword, {});

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <p className="text-sm text-muted">
        {firstLogin
          ? "Entraste con una contraseña temporal. Crea la tuya para continuar."
          : "Usa al menos 12 caracteres."}{" "}
        Lo ideal es generarla y guardarla en Bitwarden.
      </p>
      <Field
        id="current"
        name="current"
        type="password"
        label={firstLogin ? "Contraseña temporal" : "Contraseña actual"}
        autoComplete="current-password"
        required
      />
      <Field id="password" name="password" type="password" label="Contraseña nueva" autoComplete="new-password" minLength={12} required />
      <Field id="confirm" name="confirm" type="password" label="Repite la contraseña" autoComplete="new-password" required />
      {state.error && <Alert kind="error">{state.error}</Alert>}
      {state.ok && <Alert kind="ok">Contraseña actualizada.</Alert>}
      <Button type="submit" loading={pending} className="w-full sm:w-auto">
        {!pending && <KeyRound size={16} aria-hidden="true" />}
        {pending ? "Guardando…" : "Cambiar contraseña"}
      </Button>
    </form>
  );
}
