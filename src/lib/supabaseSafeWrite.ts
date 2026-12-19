import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildDeterministicReservationId,
  unpackShiftComandasRows,
} from "@/lib/closureNormalizer";
import { sanitizeOfficialDessertBoard } from "@/lib/dessertBoard";
import type { DessertBoardState, ShiftComanda } from "@/types/ops";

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
  {
    expectedVersion,
    dessertBoard,
    updatedBy,
    updatedByName,
    cancelledComandas,
  }: {
    expectedVersion: string | null;
    dessertBoard?: Record<string, unknown> | null;
    updatedBy?: string | null;
    updatedByName?: string | null;
    cancelledComandas?: unknown[] | null;
  }
): Promise<{ data: unknown; error: string | null; conflict?: boolean }> {
  if (!fecha) return { data: null, error: "Fecha requerida." };

  const { data: existing, error: selectError } = await supabase
    .from("shift_comandas")
    .select("id, dessert_board, table_timers, cancelled_comandas, updated_at")
    .or(`fecha.eq.${fecha},service_date.eq.${fecha}`)
    .maybeSingle();

  if (selectError) {
    return { data: null, error: selectError.message };
  }
  if (existing && typeof existing.updated_at !== "string") {
    return { data: null, error: "El turno no tiene una versión válida; no se puede actualizar." };
  }
  if ((existing?.updated_at ?? null) !== expectedVersion) {
    return { data: null, error: "El turno cambió en otro dispositivo. Actualiza e intenta de nuevo.", conflict: true };
  }

  const usedRowIds = new Set<string>();
  const sanitizedBoardsFromRows: Record<string, DessertBoardState> = {};
  const rows = comandasArray
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const rec = { ...(item as Record<string, unknown>) };
      const existingId =
        typeof rec.id === "string" && rec.id.trim()
          ? rec.id.trim()
          : typeof rec.reservation_id === "string" && rec.reservation_id.trim()
            ? rec.reservation_id.trim()
            : "";
      const horaVal = String(rec.hora ?? rec.reservation_time ?? "18:00");
      const mesaVal = String(rec.mesa ?? rec.table_number ?? "");
      const nameVal = String(rec.huesped ?? rec.guest_name ?? rec.nombre ?? "Mesa");
      let finalId =
        existingId ||
        buildDeterministicReservationId(fecha, horaVal, mesaVal, nameVal);
      if (usedRowIds.has(finalId)) {
        let counter = 2;
        while (
          usedRowIds.has(
            buildDeterministicReservationId(fecha, horaVal, mesaVal, nameVal, counter)
          )
        ) {
          counter += 1;
        }
        finalId = buildDeterministicReservationId(
          fecha,
          horaVal,
          mesaVal,
          nameVal,
          counter
        );
      }
      usedRowIds.add(finalId);
      rec.id = finalId;

      const detectedCeleb = Boolean(
        typeof rec.celebraciones === "string" && rec.celebraciones.trim().length > 0
      );
      if (rec.dessert_board && typeof rec.dessert_board === "object" && !Array.isArray(rec.dessert_board)) {
        const rawB = rec.dessert_board as DessertBoardState;
        const hasCeleb =
          typeof rawB.has_celebration === "boolean"
            ? rawB.has_celebration
            : detectedCeleb;
        const cleanBoard = sanitizeOfficialDessertBoard(rawB, hasCeleb, {
          comandaId: finalId,
          defaultServerName: typeof rec.mesero === "string" ? rec.mesero : null,
        });
        rec.dessert_board = cleanBoard;
        sanitizedBoardsFromRows[finalId] = cleanBoard;
      }
      return rec;
    });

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

  const payload: Record<string, unknown> = {
    fecha,
    service_date: fecha,
    turno,
    comandas: rows,
    comandas_data: rows,
    reservas: rows,
    cancelled_comandas: Array.isArray(cancelledComandas)
      ? cancelledComandas
      : (Array.isArray(existing?.cancelled_comandas)
          ? existing.cancelled_comandas
          : []),
    updated_by: updatedBy ?? null,
    updated_by_name: updatedByName ?? null,
    updated_at: new Date(Math.max(Date.now(), existing?.updated_at ? Date.parse(existing.updated_at) + 1 : 0)).toISOString(),
  };
  const existingBoardsRaw =
    existing?.dessert_board &&
    typeof existing.dessert_board === "object" &&
    !Array.isArray(existing.dessert_board)
      ? (existing.dessert_board as Record<string, unknown>)
      : null;

  if (existingBoardsRaw || (dessertBoard && typeof dessertBoard === "object" && !Array.isArray(dessertBoard))) {
    const combinedRaw: Record<string, unknown> = {
      ...(existingBoardsRaw ?? {}),
      ...(dessertBoard && typeof dessertBoard === "object" && !Array.isArray(dessertBoard)
        ? dessertBoard
        : {}),
    };
    const sanitizedAggregate: Record<string, DessertBoardState> = {};
    for (const [boardKey, rawVal] of Object.entries(combinedRaw)) {
      if (!rawVal || typeof rawVal !== "object" || Array.isArray(rawVal)) continue;
      const typedVal = rawVal as DessertBoardState;
      const matchingRow = rows.find((r) => r.id === boardKey);
      const rowCeleb = Boolean(
        matchingRow &&
          typeof matchingRow.celebraciones === "string" &&
          matchingRow.celebraciones.trim().length > 0
      );
      const hasCeleb =
        typeof typedVal.has_celebration === "boolean"
          ? typedVal.has_celebration
          : rowCeleb;
      sanitizedAggregate[boardKey] = sanitizeOfficialDessertBoard(typedVal, hasCeleb, {
        comandaId: boardKey,
        defaultServerName:
          matchingRow && typeof matchingRow.mesero === "string"
            ? matchingRow.mesero
            : null,
      });
    }
    for (const [rowId, rowBoard] of Object.entries(sanitizedBoardsFromRows)) {
      if (!sanitizedAggregate[rowId]) {
        sanitizedAggregate[rowId] = rowBoard;
      }
    }
    payload.dessert_board = sanitizedAggregate;
  }

  if (
    existing?.table_timers &&
    typeof existing.table_timers === "object" &&
    !Array.isArray(existing.table_timers)
  ) {
    const existingTimers = {
      ...(existing.table_timers as Record<string, Record<string, unknown>>),
    };
    const activeRowIds = new Set(rows.map((r) => String(r.id ?? "")));
    const orphanKeys = Object.keys(existingTimers).filter((k) => {
      const st = existingTimers[k]?.status;
      return (
        !activeRowIds.has(k) &&
        (st === "EN_CURSO" || st === "PAUSADA" || st === "FINALIZADA")
      );
    });
    let migratedAnyTimer = false;
    for (const r of rows) {
      const rid = String(r.id ?? "");
      if (!rid || existingTimers[rid]?.status) continue;
      const guestTokens = String(r.huesped ?? r.guest_name ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter((t) => t.length >= 4);
      const foundOrphan = orphanKeys.find((ok) =>
        guestTokens.some((tok) => ok.toLowerCase().includes(`_${tok}`))
      );
      if (foundOrphan) {
        existingTimers[rid] = existingTimers[foundOrphan];
        delete existingTimers[foundOrphan];
        orphanKeys.splice(orphanKeys.indexOf(foundOrphan), 1);
        migratedAnyTimer = true;
      }
    }
    if (migratedAnyTimer) {
      payload.table_timers = existingTimers;
    }
  }

  if (existing?.id) {
    let update = supabase
      .from("shift_comandas")
      .update(payload)
      .eq("id", existing.id);
    if (expectedVersion !== null) {
      update = update.eq("updated_at", expectedVersion);
    }
    const { data, error } = await update
      .select("id")
      .maybeSingle();
    if (error) return { data: null, error: error.message };
    if (!data) return { data: null, error: "No se pudo guardar el turno; cambió o no tienes permiso.", conflict: true };
    return { data, error: null };
  }

  const { data, error } = await supabase.rpc("create_shift_comandas", {
    p_fecha: fecha,
    p_payload: payload,
  });
  if (error) {
    if (error.code === "23505") {
      return { data: null, error: "El turno se creó en otro dispositivo. Actualiza e intenta de nuevo.", conflict: expectedVersion === null };
    }
    return { data: null, error: error.message };
  }
  if (!data) return { data: null, error: "No se pudo crear el turno." };
  return { data: { id: data }, error: null };
}

export type ShiftComandasChange =
  | { kind: "add"; rows: ShiftComanda[] }
  | { kind: "update"; id: string; patch: Partial<ShiftComanda> }
  | { kind: "delete"; id: string };

export async function modifyShiftComandasInCloud(
  supabase: SupabaseClient,
  fecha: string,
  change: ShiftComandasChange,
  updatedBy: string,
  updatedByName: string | null
): Promise<{ rows: ShiftComanda[]; error: string | null }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await supabase.from("shift_comandas").select("*")
      .or(`fecha.eq.${fecha},service_date.eq.${fecha}`).maybeSingle();
    if (error) return { rows: [], error: error.message };
    if (data && typeof data.updated_at !== "string") {
      return { rows: [], error: "El turno no tiene una versión válida; no se puede actualizar." };
    }

    const current = unpackShiftComandasRows(data ? [data] : [], fecha)
      .filter((row) => (row.fecha || row.service_date) === fecha);
    let rows: ShiftComanda[];
    if (change.kind === "add") {
      const merged = [...current, ...change.rows];
      rows = merged.filter((item, index) => merged.findIndex((other) =>
        other.id === item.id || (
          other.huesped.toLowerCase().trim() === item.huesped.toLowerCase().trim() &&
          other.hora === item.hora && other.mesa === item.mesa
        )
      ) === index);
    } else {
      if (!current.some((item) => item.id === change.id)) {
        return { rows: [], error: "La comanda ya no existe en el turno; actualiza la pantalla." };
      }
      rows = change.kind === "update"
        ? current.map((item) => item.id === change.id ? { ...item, ...change.patch } : item)
        : current.filter((item) => item.id !== change.id);
    }

    const result = await saveShiftComandasToCloud(
      supabase, fecha, rows, { expectedVersion: data?.updated_at ?? null, updatedBy, updatedByName }
    );
    if (!result.error) return { rows, error: null };
    if (!result.conflict) return { rows: [], error: result.error };
  }
  return { rows: [], error: "No se pudo guardar: el turno cambió repetidamente o no tienes permiso. Actualiza e intenta de nuevo." };
}
