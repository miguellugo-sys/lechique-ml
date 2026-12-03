import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Le Chique Ops — GuestCenter & Comandas",
  description:
    "Sistema operativo interno de alta gastronomía conectado a lechique-ops (Supabase).",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-[#F6F5F0] text-[#18181B] selection:bg-[#18181B]/10 selection:text-[#18181B]">
        {children}
      </body>
    </html>
  );
}
