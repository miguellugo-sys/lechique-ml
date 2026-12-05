import type { SupabaseClient } from "@supabase/supabase-js";

export type SafeWriteOperation = "insert" | "update" | "upsert";

export interface SafeSupabaseWriteOptions {
  table: string;
  operation: SafeWriteOperation;
  payload: Record<string, unknown> | Array<Record<string, unknown>>;
  onConflict?: string;
  matchColumn?: string;
  matchValue?: string | number;
  select?: string;
}

export interface SafeSupabaseWriteResult {
  data: unknown;
  count: number;
  error: string | null;
}

function stripColumn(
  target: Record<string, unknown> | Array<Record<string, unknown>>,
  columnName: string
): Record<string, unknown> | Array<Record<string, unknown>> {
  if (Array.isArray(target)) {
    return target.map((row) => {
      const copy = { ...row };
      delete copy[columnName];
      return copy;
    });
  }
  const copy = { ...target };
  delete copy[columnName];
  return copy;
}

function clonePayload(
  payload: Record<string, unknown> | Array<Record<string, unknown>>
): Record<string, unknown> | Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.map((row) => ({ ...row }));
  }
  return { ...payload };
}

/**
 * Ejecuta insert / update / upsert en Supabase descartando automáticamente
 * columnas inexistentes reportadas por PGRST204 / schema cache (hasta 10 intentos).
 */
export async function safeSupabaseWrite(
  supabase: SupabaseClient,
  options: SafeSupabaseWriteOptions
): Promise<SafeSupabaseWriteResult> {
  const {
    table,
    operation,
    payload,
    onConflict,
    matchColumn = "id",
    matchValue,
    select,
  } = options;

  let working = clonePayload(payload);
  let lastErrorMessage = "";

  for (let attempt = 0; attempt < 50; attempt += 1) {
    let data: unknown = null;
    let error: { code?: string; message: string } | null = null;

    if (operation === "insert") {
      const query = select
        ? supabase.from(table).insert(working).select(select)
        : supabase.from(table).insert(working);
      const res = await query;
      data = res.data;
      error = res.error;
    } else if (operation === "upsert") {
      const upsertTarget = onConflict
        ? supabase.from(table).upsert(working, { onConflict })
        : supabase.from(table).upsert(working);
      const query = select ? upsertTarget.select(select) : upsertTarget;
      const res = await query;
      data = res.data;
      error = res.error;
    } else {
      if (matchValue === undefined || Array.isArray(working)) {
        return {
          data: null,
          count: 0,
          error: "Operación update requiere un objeto y matchValue.",
        };
      }
      const updateTarget = supabase
        .from(table)
        .update(working)
        .eq(matchColumn, matchValue);
      const query = select ? updateTarget.select(select) : updateTarget;
      const res = await query;
      data = res.data;
      error = res.error;
    }

    if (!error) {
      const count = Array.isArray(data)
        ? data.length
        : Array.isArray(working)
          ? working.length
          : 1;
      return { data, count, error: null };
    }

    lastErrorMessage = error.message;
    const isMissingColError =
      error.code === "PGRST204" ||
      /Could not find the '([^']+)' column/i.test(error.message) ||
      /column "([^"]+)" of relation/i.test(error.message);

    if (isMissingColError) {
      const colMatch =
        error.message.match(/Could not find the '([^']+)' column/i) ||
        error.message.match(/column "([^"]+)" of relation/i);
      if (colMatch?.[1]) {
        working = stripColumn(working, colMatch[1]);
        continue;
      }
    }

    return { data: null, count: 0, error: error.message };
  }

  return {
    data: null,
    count: 0,
    error: lastErrorMessage || `Error al guardar en ${table}.`,
  };
}

/**
 * Guarda el turno completo en una sola fila agregada de shift_comandas.
 * Solo incluye columnas conocidas por el modelo operativo y hace update/insert
 * según exista una fila para fecha o service_date.
 */
export async function saveShiftComandasToCloud(
  supabase: SupabaseClient,
  fecha: string,
  comandasArray: unknown[],
  dessertBoard?: Record<string, unknown> | null,
  updatedBy?: string | null,
  updatedByName?: string | null,
  cancelledComandas?: unknown[] | null
): Promise<{ data: unknown; error: string | null }> {
  if (!fecha) return { data: null, error: "Fecha requerida." };

  const { data: existing, error: selectError } = await supabase
    .from("shift_comandas")
    .select("id, dessert_board, cancelled_comandas")
    .or(`fecha.eq.${fecha},service_date.eq.${fecha}`)
    .maybeSingle();

  if (selectError) {
    return { data: null, error: selectError.message };
  }

  const rows = comandasArray
    .filter((item) => item && typeof item === "object")
    .map((item) => item as Record<string, unknown>);

  const turnoSet = new Set(
    rows
      .map((row) => String(row.turno ?? ""))
      .filter((value) => value === "comida" || value === "cena" || value === "evento_privado")
  );
  const turno =
    turnoSet.size === 1
      ? [...turnoSet][0]
      : rows.some((row) => row.turno === "cena")
        ? "cena"
        : "comida";

  let mergedDessertBoard: Record<string, unknown> | null = null;
  if (
    dessertBoard &&
    typeof dessertBoard === "object" &&
    !Array.isArray(dessertBoard)
  ) {
    mergedDessertBoard = { ...(existing?.dessert_board as Record<string, unknown> ?? {}), ...dessertBoard };
  } else if (
    existing?.dessert_board &&
    typeof existing.dessert_board === "object"
  ) {
    mergedDessertBoard = existing.dessert_board as Record<string, unknown>;
  }

  const payload: Record<string, unknown> = {
    fecha,
    service_date: fecha,
    turno,
    comandas: rows,
    comandas_data: rows,
    reservas: rows,
    dessert_board: mergedDessertBoard,
    cancelled_comandas: Array.isArray(cancelledComandas)
      ? cancelledComandas
      : (Array.isArray(existing?.cancelled_comandas)
          ? existing.cancelled_comandas
          : []),
    updated_by: updatedBy ?? null,
    updated_by_name: updatedByName ?? null,
    updated_at: new Date().toISOString(),
  };

  if (existing?.id) {
    const { data, error } = await supabase
      .from("shift_comandas")
      .update(payload)
      .eq("id", existing.id)
      .select("id")
      .maybeSingle();
    return { data, error: error?.message ?? null };
  }

  const { data, error } = await supabase
    .from("shift_comandas")
    .insert(payload)
    .select("id")
    .maybeSingle();
  return { data, error: error?.message ?? null };
}
