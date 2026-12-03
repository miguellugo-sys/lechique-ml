import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

async function HomeRedirect() {
  const supabase = await createClient();

  if (!supabase) {
    redirect("/login");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect("/comandas");
  }

  redirect("/login");
  return null;
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-white text-black flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
          LE CHIQUE // OPS
        </div>
      }
    >
      <HomeRedirect />
    </Suspense>
  );
}
