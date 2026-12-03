"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Cloud,
  Download,
  Minus,
  Plus,
  Radio,
  Save,
  Trash2,
} from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { TURNO_LABELS } from "@/lib/roles";
import {
  TURNOS,
  type CashExtraItem,
  type CashMesaRow,
  type DailyCashReport,
  type ShiftComanda,
  type Turno,
  type UserProfile,
} from "@/types/ops";

interface ReporteCajaViewProps {
  profile: UserProfile;
  fecha: string;
  comandas: ShiftComanda[];
  onNotify: (type: "info" | "error", message: string) => void;
  onAudit: (
    action: string,
    entityId: string | null,
    details: Record<string, unknown>
  ) => Promise<void>;
}

function emptyReport(fecha: string, turno: Turno): DailyCashReport {
  return {
    fecha,
    turno,
    mesas_data: [],
    maridajes: [],
    botellas: [],
    bar_premium: [],
    cargos_extra: { privado: 0, mesa_chef: 0, no_show: 0 },
    cortesias: [],
    pax_total: 0,
    total_alimentos: 0,
    total_bebidas: 0,
    total_general: 0,
  };
}

export function ReporteCajaView({
  profile,
  fecha,
  comandas,
  onNotify,
  onAudit,
}: ReporteCajaViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [turno, setTurno] = useState<Turno>("cena");
  const [report, setReport] = useState<DailyCashReport>(() =>
    emptyReport(fecha, "cena")
  );
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle"
  );
  const loadedRef = useRef(false);

  const totals = useMemo(() => {
    const paxTotal = report.mesas_data.reduce(
      (sum, r) => sum + (Number(r.pax) || 0),
      0
    );
    const alimentosMesas = report.mesas_data.reduce(
      (sum, r) => sum + (Number(r.precio_manual) || 0),
      0
    );
    const cargosTotal =
      (report.cargos_extra.privado || 0) * 500 +
      (report.cargos_extra.mesa_chef || 0) * 600 +
      (report.cargos_extra.no_show || 0) * 3900;

    const totalAlimentos = alimentosMesas + cargosTotal;

    const vinoMesas = report.mesas_data.reduce(
      (sum, r) => sum + (Number(r.total_vino) || 0),
      0
    );
    const maridajesSum = report.maridajes.reduce(
      (sum, i) => sum + (Number(i.monto) || 0),
      0
    );
    const botellasSum = report.botellas.reduce(
      (sum, i) => sum + (Number(i.monto) || 0),
      0
    );
    const barSum = report.bar_premium.reduce(
      (sum, i) => sum + (Number(i.monto) || 0),
      0
    );

    const totalBebidas = vinoMesas + maridajesSum + botellasSum + barSum;
    const totalGeneral = totalAlimentos + totalBebidas;

    return { paxTotal, totalAlimentos, totalBebidas, totalGeneral };
  }, [report]);

  useEffect(() => {
    let active = true;
    loadedRef.current = false;
    async function run() {
      const { data, error } = await supabase
        .from("daily_cash_reports")
        .select("*")
        .eq("fecha", fecha)
        .eq("turno", turno)
        .maybeSingle();

      if (!active) return;
      if (error) {
        setReport(emptyReport(fecha, turno));
      } else if (data) {
        setReport(data as DailyCashReport);
      } else {
        setReport(emptyReport(fecha, turno));
      }
      loadedRef.current = true;
    }
    void run();
    return () => {
      active = false;
    };
  }, [fecha, turno, supabase]);

  const persistReport = useCallback(
    async (nextReport: DailyCashReport, manualSave = false) => {
      setSaveState("saving");
      const payload = {
        fecha: nextReport.fecha,
        turno: nextReport.turno,
        mesas_data: nextReport.mesas_data,
        maridajes: nextReport.maridajes,
        botellas: nextReport.botellas,
        bar_premium: nextReport.bar_premium,
        cargos_extra: nextReport.cargos_extra,
        cortesias: nextReport.cortesias,
        pax_total: totals.paxTotal,
        total_alimentos: totals.totalAlimentos,
        total_bebidas: totals.totalBebidas,
        total_general: totals.totalGeneral,
        updated_by: profile.id,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from("daily_cash_reports")
        .upsert(payload, { onConflict: "fecha,turno" });

      if (error) {
        setSaveState("idle");
        if (manualSave) onNotify("error", error.message);
        return;
      }

      setSaveState("saved");
      if (manualSave) {
        await onAudit("daily_cash_report.saved", null, {
          fecha: nextReport.fecha,
          turno: nextReport.turno,
          pax_total: totals.paxTotal,
          total_general: totals.totalGeneral,
        });
        onNotify(
          "info",
          `Reporte de Caja (${nextReport.fecha} · ${TURNO_LABELS[nextReport.turno]}) guardado en la nube.`
        );
      }
    },
    [
      onAudit,
      onNotify,
      profile.id,
      supabase,
      totals.paxTotal,
      totals.totalAlimentos,
      totals.totalBebidas,
      totals.totalGeneral,
    ]
  );

  // Auto-guardado en vivo
  useEffect(() => {
    if (!loadedRef.current) return;
    const timer = setTimeout(() => {
      void persistReport(report, false);
    }, 900);
    return () => clearTimeout(timer);
  }, [report, persistReport]);

  function handlePreloadFromComandas() {
    const source = comandas.filter(
      (c) => c.fecha === fecha && (turno === c.turno || comandas.length > 0)
    );
    if (source.length === 0) {
      onNotify("error", "No hay comandas cargadas para precargar en Caja.");
      return;
    }

    const mapped: CashMesaRow[] = source.map((c) => ({
      id: c.id,
      categoria:
        c.categoria === "PREFERENTE" ? "PREFERENTE" : "HUESPED XCARET",
      nombre_huesped: c.huesped,
      hab: "",
      mesa: c.mesa,
      pax: c.pax,
      precio_manual: 0,
      total_vino: 0,
      concepto_bebida: "",
      mesero: "",
    }));

    setReport((prev) => ({ ...prev, mesas_data: mapped }));
    onNotify(
      "info",
      `Se precargaron ${mapped.length} mesas desde OpenTable / shift_comandas.`
    );
  }

  function addMesaRow() {
    const row: CashMesaRow = {
      id: crypto.randomUUID(),
      categoria: "HUESPED XCARET",
      nombre_huesped: "",
      hab: "",
      mesa: "",
      pax: 2,
      precio_manual: 0,
      total_vino: 0,
      concepto_bebida: "",
      mesero: "",
    };
    setReport((prev) => ({ ...prev, mesas_data: [...prev.mesas_data, row] }));
  }

  function updateMesaRow(id: string, patch: Partial<CashMesaRow>) {
    setReport((prev) => ({
      ...prev,
      mesas_data: prev.mesas_data.map((r) =>
        r.id === id ? { ...r, ...patch } : r
      ),
    }));
  }

  function removeMesaRow(id: string) {
    setReport((prev) => ({
      ...prev,
      mesas_data: prev.mesas_data.filter((r) => r.id !== id),
    }));
  }

  function addExtraItem(
    key: "maridajes" | "botellas" | "bar_premium" | "cortesias",
    defaultConcepto = ""
  ) {
    const item: CashExtraItem = {
      id: crypto.randomUUID(),
      huesped_mesa: "",
      concepto: defaultConcepto,
      monto: 0,
    };
    setReport((prev) => ({ ...prev, [key]: [...prev[key], item] }));
  }

  function updateExtraItem(
    key: "maridajes" | "botellas" | "bar_premium" | "cortesias",
    id: string,
    patch: Partial<CashExtraItem>
  ) {
    setReport((prev) => ({
      ...prev,
      [key]: prev[key].map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    }));
  }

  function removeExtraItem(
    key: "maridajes" | "botellas" | "bar_premium" | "cortesias",
    id: string
  ) {
    setReport((prev) => ({
      ...prev,
      [key]: prev[key].filter((item) => item.id !== id),
    }));
  }

  return (
    <div className="space-y-6 pb-20">
      {/* Cabecera Turno en Vivo */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 border border-black bg-black text-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em]">
            <Radio className="h-3 w-3 animate-pulse" />
            <span>Turno en Vivo · {fecha}</span>
          </div>

          <div className="flex items-center border border-neutral-300 bg-white divide-x divide-neutral-200">
            {TURNOS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTurno(t)}
                className={`px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
                  turno === t
                    ? "bg-black text-white"
                    : "bg-white text-black hover:bg-neutral-100"
                }`}
              >
                {TURNO_LABELS[t]}
              </button>
            ))}
          </div>

          <span className="font-mono text-[10px] uppercase tracking-wider text-neutral-500">
            {saveState === "saving"
              ? "Auto-guardando..."
              : saveState === "saved"
                ? "✓ Guardado en nube"
                : "Listo"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePreloadFromComandas}
            className="border border-black bg-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-100 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Precargar Mesas desde OpenTable (PDF)</span>
          </button>

          <button
            type="button"
            onClick={addMesaRow}
            className="bg-black text-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Agregar Mesa</span>
          </button>
        </div>
      </div>

      {/* Tabla: Mesas y Alimentos por Categoría */}
      <section className="space-y-2">
        <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
          Mesas y Alimentos por Categoría
        </h2>

        <div className="border border-neutral-300 overflow-x-auto bg-white">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-[0.14em] text-neutral-600">
                <th className="py-2 px-2">Categoría</th>
                <th className="py-2 px-2">Nombre Huésped</th>
                <th className="py-2 px-2">Hab</th>
                <th className="py-2 px-2">Mesa</th>
                <th className="py-2 px-2">PAX</th>
                <th className="py-2 px-2">Precio Manual ($)</th>
                <th className="py-2 px-2">Total Vino ($)</th>
                <th className="py-2 px-2">Concepto Bebida</th>
                <th className="py-2 px-2">Mesero</th>
                <th className="py-2 px-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {report.mesas_data.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="py-8 text-center text-neutral-500"
                  >
                    Sin mesas en caja. Usa &quot;Precargar Mesas desde
                    OpenTable (PDF)&quot; o &quot;Agregar Mesa&quot;.
                  </td>
                </tr>
              ) : (
                report.mesas_data.map((row) => (
                  <tr key={row.id}>
                    <td className="p-1.5">
                      <select
                        value={row.categoria}
                        onChange={(e) =>
                          updateMesaRow(row.id, {
                            categoria: e.target
                              .value as CashMesaRow["categoria"],
                          })
                        }
                        className="border border-neutral-300 px-2 py-1 font-mono text-[10px] uppercase bg-white"
                      >
                        <option value="HUESPED XCARET">HUÉSPED XCARET</option>
                        <option value="PREFERENTE">PREFERENTE</option>
                      </select>
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.nombre_huesped}
                        onChange={(e) =>
                          updateMesaRow(row.id, {
                            nombre_huesped: e.target.value,
                          })
                        }
                        className="w-36 border border-neutral-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.hab}
                        onChange={(e) =>
                          updateMesaRow(row.id, { hab: e.target.value })
                        }
                        className="w-16 border border-neutral-300 px-2 py-1 text-xs font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.mesa}
                        onChange={(e) =>
                          updateMesaRow(row.id, { mesa: e.target.value })
                        }
                        className="w-16 border border-neutral-300 px-2 py-1 text-xs font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={1}
                        value={row.pax}
                        onChange={(e) =>
                          updateMesaRow(row.id, {
                            pax: Number(e.target.value) || 0,
                          })
                        }
                        className="w-14 border border-neutral-300 px-2 py-1 text-xs font-mono text-right"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={row.precio_manual}
                        onChange={(e) =>
                          updateMesaRow(row.id, {
                            precio_manual: Number(e.target.value) || 0,
                          })
                        }
                        className="w-24 border border-neutral-300 px-2 py-1 text-xs font-mono text-right"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={row.total_vino}
                        onChange={(e) =>
                          updateMesaRow(row.id, {
                            total_vino: Number(e.target.value) || 0,
                          })
                        }
                        className="w-24 border border-neutral-300 px-2 py-1 text-xs font-mono text-right"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.concepto_bebida}
                        onChange={(e) =>
                          updateMesaRow(row.id, {
                            concepto_bebida: e.target.value,
                          })
                        }
                        className="w-32 border border-neutral-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.mesero}
                        onChange={(e) =>
                          updateMesaRow(row.id, { mesero: e.target.value })
                        }
                        className="w-24 border border-neutral-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="p-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => removeMesaRow(row.id)}
                        className="p-1 text-neutral-500 hover:text-black cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Secciones vinculadas: Maridajes, Botellas, Bar Premium, Cortesías */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {(
          [
            {
              key: "maridajes",
              title: "Maridajes por Huésped (ej. SAASIL)",
              defaultConcepto: "SAASIL",
            },
            {
              key: "botellas",
              title: "Botellas de Vino",
              defaultConcepto: "Botella",
            },
            {
              key: "bar_premium",
              title: "Bar Premium",
              defaultConcepto: "Cóctel / Destilado",
            },
            {
              key: "cortesias",
              title: "Cortesías (Opcional)",
              defaultConcepto: "Cortesía",
            },
          ] as const
        ).map((section) => (
          <div
            key={section.key}
            className="border border-neutral-300 bg-white p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
              <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] font-semibold">
                {section.title}
              </h3>
              <button
                type="button"
                onClick={() => addExtraItem(section.key, section.defaultConcepto)}
                className="border border-black px-2 py-1 font-mono text-[10px] uppercase tracking-wider hover:bg-black hover:text-white cursor-pointer"
              >
                + Añadir
              </button>
            </div>

            {report[section.key].length === 0 ? (
              <p className="text-xs text-neutral-500">Sin registros.</p>
            ) : (
              <div className="space-y-2">
                {report[section.key].map((item) => (
                  <div
                    key={item.id}
                    className="grid grid-cols-12 gap-2 items-center"
                  >
                    <input
                      type="text"
                      value={item.huesped_mesa}
                      onChange={(e) =>
                        updateExtraItem(section.key, item.id, {
                          huesped_mesa: e.target.value,
                        })
                      }
                      placeholder="Huésped / Mesa"
                      className="col-span-4 border border-neutral-300 px-2 py-1 text-xs"
                    />
                    <input
                      type="text"
                      value={item.concepto}
                      onChange={(e) =>
                        updateExtraItem(section.key, item.id, {
                          concepto: e.target.value,
                        })
                      }
                      placeholder="Concepto"
                      className="col-span-4 border border-neutral-300 px-2 py-1 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      value={item.monto}
                      onChange={(e) =>
                        updateExtraItem(section.key, item.id, {
                          monto: Number(e.target.value) || 0,
                        })
                      }
                      className="col-span-3 border border-neutral-300 px-2 py-1 text-xs font-mono text-right"
                    />
                    <button
                      type="button"
                      onClick={() => removeExtraItem(section.key, item.id)}
                      className="col-span-1 text-neutral-500 hover:text-black cursor-pointer flex justify-center"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Cargos Extra y Penalizaciones */}
      <section className="border border-neutral-300 bg-neutral-50 p-4 space-y-3">
        <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] font-semibold">
          Cargos Extra y Penalizaciones
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {(
            [
              { key: "privado", label: "Privado", unitPrice: 500 },
              { key: "mesa_chef", label: "Mesa Chef", unitPrice: 600 },
              { key: "no_show", label: "No Show", unitPrice: 3900 },
            ] as const
          ).map((cargo) => {
            const count = report.cargos_extra[cargo.key] ?? 0;
            return (
              <div
                key={cargo.key}
                className="border border-neutral-300 bg-white p-3 flex items-center justify-between"
              >
                <div>
                  <p className="font-mono text-xs font-semibold uppercase">
                    {cargo.label}
                  </p>
                  <p className="font-mono text-[10px] text-neutral-500">
                    ${cargo.unitPrice.toLocaleString("es-MX")} c/u · Subtotal $
                    {(count * cargo.unitPrice).toLocaleString("es-MX")}
                  </p>
                </div>
                <div className="flex items-center border border-black">
                  <button
                    type="button"
                    onClick={() =>
                      setReport((prev) => ({
                        ...prev,
                        cargos_extra: {
                          ...prev.cargos_extra,
                          [cargo.key]: Math.max(0, count - 1),
                        },
                      }))
                    }
                    className="p-1.5 hover:bg-neutral-100 cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="px-3 font-mono text-xs font-semibold tabular-nums">
                    {count}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setReport((prev) => ({
                        ...prev,
                        cargos_extra: {
                          ...prev.cargos_extra,
                          [cargo.key]: count + 1,
                        },
                      }))
                    }
                    className="p-1.5 hover:bg-neutral-100 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Resumen inferior fijo */}
      <div className="sticky bottom-0 z-20 border border-black bg-black text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6 font-mono">
          <div>
            <p className="text-[10px] uppercase text-neutral-400">PAX Total</p>
            <p className="text-base font-semibold tabular-nums">
              {totals.paxTotal}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase text-neutral-400">Alimentos</p>
            <p className="text-base font-semibold tabular-nums">
              ${totals.totalAlimentos.toLocaleString("es-MX")}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase text-neutral-400">Bebidas</p>
            <p className="text-base font-semibold tabular-nums">
              ${totals.totalBebidas.toLocaleString("es-MX")}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase text-neutral-400">
              Total General
            </p>
            <p className="text-lg font-semibold tabular-nums">
              ${totals.totalGeneral.toLocaleString("es-MX")}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void persistReport(report, true)}
          className="bg-white text-black px-4 py-2 font-mono text-[11px] uppercase tracking-wider font-semibold hover:bg-neutral-200 flex items-center gap-2 cursor-pointer"
        >
          <Cloud className="h-3.5 w-3.5" />
          <Save className="h-3.5 w-3.5" />
          <span>Generar Reporte de Caja y Guardar en Nube</span>
        </button>
      </div>
    </div>
  );
}
