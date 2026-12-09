import type { SupabaseClient } from "@supabase/supabase-js";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import { getClientTimeZone, getTodayInTimeZone } from "@/lib/timezone";

export interface LoginLogRow {
  id?: string;
  user_id?: string | null;
  email: string;
  full_name?: string | null;
  role?: string | null;
  event_type: "login" | "logout";
  timezone?: string | null;
  logged_at: string;
}

const SESSION_KEY_PREFIX = "lechique_login_logged_";

export async function recordLoginEvent(
  supabase: SupabaseClient,
  params: {
    userId: string;
    email: string;
    fullName?: string | null;
    role?: string | null;
    eventType: "login" | "logout";
    deduplicateSession?: boolean;
  }
): Promise<void> {
  const {
    userId,
    email,
    fullName,
    role,
    eventType,
    deduplicateSession = false,
  } = params;

  try {
    if (typeof window !== "undefined") {
      const key = `${SESSION_KEY_PREFIX}${userId}`;
      if (eventType === "login" && deduplicateSession) {
        if (sessionStorage.getItem(key) === "1") return;
        sessionStorage.setItem(key, "1");
      } else if (eventType === "login") {
        sessionStorage.setItem(key, "1");
      } else if (eventType === "logout") {
        sessionStorage.removeItem(key);
      }
    }

    const result = await safeSupabaseWrite(supabase, {
      table: "login_logs",
      operation: "insert",
      payload: {
        user_id: userId,
        email: email.trim().toLowerCase(),
        full_name: fullName?.trim() || email.split("@")[0] || "Usuario",
        role: role ?? "pendiente",
        event_type: eventType,
        timezone: getClientTimeZone(),
        logged_at: new Date().toISOString(),
      },
    });
    if (result.error) {
      if (typeof window !== "undefined" && eventType === "login") {
        sessionStorage.removeItem(`${SESSION_KEY_PREFIX}${userId}`);
      }
      throw new Error(result.error);
    }
  } catch (error) {
    console.warn("No se pudo registrar la actividad de acceso.", error);
  }
}

export function formatCancunDateTime(isoString: string): string {
  if (!isoString) return "—";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Cancun",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function isTodayInCancun(isoString: string): boolean {
  if (!isoString) return false;
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return false;
  const dateInCancun = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Cancun",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return dateInCancun === getTodayInTimeZone("America/Cancun");
}
