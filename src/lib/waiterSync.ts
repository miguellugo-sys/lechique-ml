import type { SupabaseClient } from "@supabase/supabase-js";
import {
  saveShiftComandasToCloud,
} from "@/lib/supabaseSafeWrite";
import { unpackShiftComandasRows } from "@/lib/closureNormalizer";

const SPANISH_MONTHS: Record<string, string> = {
  enero: "01",
  febrero: "02",
  marzo: "03",
  abril: "04",
  mayo: "05",
  junio: "06",
  julio: "07",
  agosto: "08",
  septiembre: "09",
  setiembre: "09",
  octubre: "10",
  noviembre: "11",
  diciembre: "12",
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
  dic: "12",
  ene: "01",
  abr: "04",
  ago: "08",
};

export function parseDateFromFilename(fileName: string): string {
  if (!fileName) return "";
  const norm = fileName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const currentYear = new Date().getFullYear();

  // 1. YYYY-MM-DD o YYYY_MM_DD
  const isoMatch = norm.match(/(\d{4})[_\-/](\d{1,2})[_\-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(
      2,
      "0"
    )}`;
  }

  // 2. DD_MM_YYYY o DD-MM-YYYY o DD/MM/YYYY
  const dmyMatch = norm.match(/(\d{1,2})[_\-/](\d{1,2})[_\-/](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, "0")}-${dmyMatch[1].padStart(
      2,
      "0"
    )}`;
  }

  // 3. "03 DICIEMBRE.pdf", "3 dic", "03 de diciembre 2026"
  const dayMonthMatch = norm.match(
    /(\d{1,2})\s*(?:de\s*)?[_\-\s]*([a-z]+)(?:\s*(?:de|del)?\s*[_\-\s]*(\d{4}))?/
  );
  if (dayMonthMatch) {
    const day = dayMonthMatch[1].padStart(2, "0");
    const month = SPANISH_MONTHS[dayMonthMatch[2]];
    const year = dayMonthMatch[3] || String(currentYear);
    if (month) {
      return `${year}-${month}-${day}`;
    }
  }

  return "";
}

export function normalizeMatchKey(value?: string | null): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

export function capitalizeWaiterName(raw?: string | null): string {
  const clean = String(raw ?? "").trim();
  if (!clean) return "";
  return clean
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export interface WaiterAssignment {
  table_number?: string;
  guest_name?: string;
  waiter?: string;
}

export async function syncWaitersToShiftComandas(
  supabase: SupabaseClient,
  serviceDate: string,
  assignments: WaiterAssignment[]
): Promise<{ updated: number; error: string | null }> {
  const valid = assignments
    .map((a) => ({
      table: normalizeMatchKey(a.table_number),
      guest: normalizeMatchKey(a.guest_name),
      waiter: capitalizeWaiterName(a.waiter),
    }))
    .filter((a) => a.waiter.length > 0 && (a.table.length > 0 || a.guest.length > 0));

  if (valid.length === 0) return { updated: 0, error: null };

  const { data: rawRow, error } = await supabase
    .from("shift_comandas")
    .select("*")
    .or(`fecha.eq.${serviceDate},service_date.eq.${serviceDate}`)
    .maybeSingle();

  if (error) return { updated: 0, error: error.message };
  if (!rawRow) return { updated: 0, error: null };
  if (typeof rawRow.updated_at !== "string") {
    return { updated: 0, error: "El turno no tiene una versión válida; no se pueden sincronizar meseros." };
  }

  const rows = unpackShiftComandasRows(
    [rawRow],
    serviceDate
  ).filter((r) => (r.fecha || r.service_date || "").slice(0, 10) === serviceDate);

  let updated = 0;
  for (const row of rows) {
    const rowTable = normalizeMatchKey(row.mesa);
    const rowGuest = normalizeMatchKey(row.huesped);

    const match = valid.find(
      (a) =>
        (a.table && rowTable && a.table === rowTable) ||
        (a.guest && rowGuest && (rowGuest.includes(a.guest) || a.guest.includes(rowGuest)))
    );

    if (match && match.waiter && row.mesero !== match.waiter) {
      row.mesero = match.waiter;
      updated += 1;
    }
  }
  if (updated > 0) {
    const result = await saveShiftComandasToCloud(supabase, serviceDate, rows, {
      expectedVersion: rawRow.updated_at,
    });
    if (result.error) return { updated: 0, error: result.error };
  }

  return { updated, error: null };
}
