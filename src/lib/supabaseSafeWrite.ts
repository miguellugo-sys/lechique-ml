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
