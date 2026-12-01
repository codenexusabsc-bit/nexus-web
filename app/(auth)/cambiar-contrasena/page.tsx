import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/AuthCard";
import { ChangePasswordForm } from "@/components/seguridad/ChangePasswordForm";
import { getPartnerForPasswordChange } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Cambia tu contraseña",
  robots: { index: false, follow: false },
};

/** Primer ingreso con contraseña temporal: getCurrentUser redirige aquí hasta cambiarla. */
export default function ChangePasswordPage() {
  return (
    <AuthCard title="Cambia tu contraseña temporal">
      <Suspense fallback={null}>
        <Content />
      </Suspense>
    </AuthCard>
  );
}

async function Content() {
  const user = await getPartnerForPasswordChange();
  if (!user.mustChangePassword) {
    redirect("/panel/seguridad");
  }
  return <ChangePasswordForm firstLogin />;
}
