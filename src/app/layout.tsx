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
      <body className="min-h-full flex flex-col bg-[#0E1015] text-[#F4F1EA] selection:bg-[#D4AF37]/30 selection:text-[#F4F1EA]">
        {children}
      </body>
    </html>
  );
}
