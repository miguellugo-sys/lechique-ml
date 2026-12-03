import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Le Chique Ops — Comandas & Auditoría",
  description:
    "Sistema operativo interno en blanco y negro conectado a lechique-ops (Supabase).",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-white text-black selection:bg-black selection:text-white">
        {children}
      </body>
    </html>
  );
}
