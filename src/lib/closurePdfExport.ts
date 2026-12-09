import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeAllergyList, sanitizeAllergyText } from "@/lib/allergyResolver";
import type { NormalizedClosure } from "@/lib/closureNormalizer";
import { unpackShiftComandasRows } from "@/lib/closureNormalizer";
import { capitalizeWaiterName, normalizeMatchKey } from "@/lib/waiterSync";
import { getSingleSurname } from "@/lib/printTickets";
import { formatTableDuration, readTableTimingsSummary } from "@/lib/tableTimings";
import { waitForPrintImages } from "@/lib/waitForPrintImages";
import { fetchWarehouseClosureCost, warehouseCostBudget } from "@/lib/warehouseClosureCost";
import type { CancelledComanda, CashMesaRow, ShiftComanda } from "@/types/ops";

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDmy(isoDate: string): string {
  const [y, m, d] = (isoDate ?? "").slice(0, 10).split("-");
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

export async function renderLogoAsDarkDataUrl(): Promise<string> {
  if (typeof window === "undefined") return "/logos/lechique.png";
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || 400;
        canvas.height = img.naturalHeight || 160;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve("/logos/lechique.png");
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] > 20) {
            d[i] = 24;
            d[i + 1] = 24;
            d[i + 2] = 27;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve("/logos/lechique.png");
      }
    };
    img.onerror = () => resolve("/logos/lechique.png");
    img.src = "/logos/lechique.png";
  });
}

async function resolveSignedPhotoUrls(
  supabase: SupabaseClient,
  paths: string[]
): Promise<string[]> {
  const resolved: string[] = [];
  for (const p of paths) {
    if (!p) continue;
    if (p.startsWith("http://") || p.startsWith("https://")) {
      resolved.push(p);
      continue;
    }
    const { data, error } = await supabase.storage
      .from("comandas-pdfs")
      .createSignedUrl(p, 3600);
    if (error || !data?.signedUrl) throw new Error("No se pudo preparar una fotografía del reporte.");
    resolved.push(data.signedUrl);
  }
  return resolved;
}

function chunkPhotosBy4(items: string[]): string[][] {
  const res: string[][] = [];
  for (let i = 0; i < items.length; i += 4) {
    res.push(items.slice(i, i + 4));
  }
  return res;
}

export async function exportOfficialClosurePdf({
  supabase,
  closure,
  includePhotos = true,
  fallbackComandas = [],
}: {
  supabase: SupabaseClient;
  closure: NormalizedClosure;
  includePhotos?: boolean;
  fallbackComandas?: ShiftComanda[];
}): Promise<void> {
  const targetDate = closure.date;
  const [comandasRes, cashRes, darkLogo, warehouseCost] = await Promise.all([
    supabase.from("shift_comandas").select("*").limit(500),
    supabase
      .from("daily_cash_reports")
      .select("mesas_data, fecha, service_date")
      .limit(200),
    renderLogoAsDarkDataUrl(),
    fetchWarehouseClosureCost(supabase, targetDate),
  ]);
  if (comandasRes.error) throw new Error(`No se pudieron cargar las comandas para el PDF: ${comandasRes.error.message}`);
  if (cashRes.error) throw new Error(`No se pudo cargar caja para el PDF: ${cashRes.error.message}`);

  const cashRows: CashMesaRow[] = [];
  for (const reportRow of (cashRes.data ?? []) as Array<{
    fecha?: string;
    service_date?: string;
    mesas_data?: CashMesaRow[];
  }>) {
    const rDate = (reportRow.fecha || reportRow.service_date || "").slice(0, 10);
    if (rDate === targetDate && Array.isArray(reportRow.mesas_data)) {
      cashRows.push(...reportRow.mesas_data);
    }
  }

  const shiftRows = (comandasRes.data ?? []) as Array<Record<string, unknown>>;
  const dbComandasForDate = unpackShiftComandasRows(shiftRows, targetDate).filter(
    (c) => (c.fecha || c.service_date || "").slice(0, 10) === targetDate
  );
  const cancelledComandas = shiftRows
    .filter((row) =>
      ((row.fecha || row.service_date || "") as string).slice(0, 10) === targetDate
    )
    .flatMap((row) =>
      Array.isArray(row.cancelled_comandas)
        ? row.cancelled_comandas as CancelledComanda[]
        : []
    );
  const uniqueCancelledComandas = cancelledComandas.filter((item, index, array) =>
    array.findIndex((other) =>
      `${other.nombre}|${other.hora}|${other.habitacion}`.toLowerCase() ===
      `${item.nombre}|${item.hora}|${item.habitacion}`.toLowerCase()
    ) === index
  );
  const effectiveCancelaciones =
    uniqueCancelledComandas.length > 0
      ? uniqueCancelledComandas.length
      : closure.cancelaciones;

  const baseComandas: ShiftComanda[] =
    dbComandasForDate.length > 0
      ? dbComandasForDate
      : fallbackComandas.filter(
          (c) => (c.fecha || c.service_date || "").slice(0, 10) === targetDate
        );

  const findCashMatch = (mesa?: string | null, guest?: string | null) => {
    const mKey = normalizeMatchKey(mesa);
    const gKey = normalizeMatchKey(guest);
    return cashRows.find((cr) => {
      const crM = normalizeMatchKey(cr.mesa);
      const crG = normalizeMatchKey(cr.nombre_huesped);
      return (
        (mKey && crM && mKey === crM) ||
        (gKey && crG && (gKey.includes(crG) || crG.includes(gKey)))
      );
    });
  };

  const enriched: Array<ShiftComanda & { resolvedWaiter?: string }> =
    baseComandas.map((c) => {
      const extra = c as ShiftComanda & { waiter?: string | null };
      const cashMatch = findCashMatch(c.mesa, c.huesped) as
        | (CashMesaRow & { waiter?: string | null })
        | undefined;
      const resolvedWaiter = capitalizeWaiterName(
        c.mesero ||
          extra.waiter ||
          cashMatch?.waiter ||
          cashMatch?.mesero ||
          ""
      );
      return { ...c, resolvedWaiter };
    });

  for (const cr of cashRows) {
    const crM = normalizeMatchKey(cr.mesa);
    const crG = normalizeMatchKey(cr.nombre_huesped);
    const already = enriched.some((e) => {
      const eM = normalizeMatchKey(e.mesa);
      const eG = normalizeMatchKey(e.huesped);
      return (
        (crM && eM && crM === eM) ||
        (crG && eG && (eG.includes(crG) || crG.includes(eG)))
      );
    });
    if (!already && (cr.nombre_huesped || cr.mesa)) {
      const extraCr = cr as CashMesaRow & { waiter?: string | null };
      enriched.push({
        id: cr.id,
        fecha: targetDate,
        turno: "cena",
        folio: "",
        mesa: cr.mesa || "S/M",
        hora: "",
        categoria: cr.categoria,
        habitacion: cr.hab || null,
        huesped: cr.nombre_huesped || "Huésped",
        pax: Number(cr.pax) || 2,
        mesero: capitalizeWaiterName(extraCr.waiter || cr.mesero || ""),
        resolvedWaiter: capitalizeWaiterName(extraCr.waiter || cr.mesero || ""),
        alergias_limpias: [],
        celebraciones: null,
        notas: cr.concepto_bebida || null,
        estado: "servida",
        origen: "pdf_import",
        pdf_url: null,
        pdf_nombre: null,
        created_by: null,
        updated_by: null,
        created_at: "",
        updated_at: "",
      });
    }
  }

  const photoUrls =
    includePhotos && closure.photos.length > 0
      ? await resolveSignedPhotoUrls(supabase, closure.photos)
      : [];

  const ticketPromedio =
    closure.pax > 0 ? closure.total / closure.pax : 0;
  const costBudget = warehouseCostBudget(warehouseCost, closure.pax);
  const formatCost = (value: number | null) => value === null ? "Pendiente" : `$${value.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const tablesRowsHtml =
    enriched.length === 0
      ? `<tr><td colspan="5" class="empty-cell">Sin mesas registradas para ${escapeHtml(
          formatDmy(targetDate)
        )}.</td></tr>`
      : enriched
          .map((c) => {
            const gps = (c.guest_profiles ?? []).filter(
              (gp) => sanitizeAllergyText(gp.allergy).length > 0
            );
            const cleanAlList = sanitizeAllergyList(c.alergias_limpias);
            const obsText =
              gps.length > 0
                ? gps.map((gp) => sanitizeAllergyText(gp.allergy)).join(" / ")
                : cleanAlList.join(" / ");
            const celeb = (c.celebraciones ?? "").trim();
            const waiterName = capitalizeWaiterName(
              c.resolvedWaiter || c.mesero || ""
            );
            const extraNotas = (c.notas ?? "").trim();
            return `
              <tr>
                <td class="mono center bold">${escapeHtml(c.mesa || "S/M")}</td>
                <td class="bold">${escapeHtml(c.huesped)}</td>
                <td class="mono center bold">${escapeHtml(String(c.pax))}</td>
                <td>
                  <div>Mesero: ${escapeHtml(waiterName || "—")}</div>
                  ${
                    obsText
                      ? `<div class="obs-red">Obs: ${escapeHtml(obsText)}</div>`
                      : ""
                  }
                </td>
                <td>
                  ${
                    celeb
                      ? `<div class="celeb-amber">Celeb: ${escapeHtml(celeb)}</div>`
                      : ""
                  }
                  ${
                    extraNotas
                      ? `<div>Comentarios: ${escapeHtml(extraNotas)}</div>`
                      : ""
                  }
                </td>
              </tr>
            `;
          })
          .join("");

  const photoPagesHtml =
    photoUrls.length > 0
      ? chunkPhotosBy4(photoUrls)
          .map(
            (pagePhotos, pageIdx) => `
              <div class="photo-page">
                ${
                  pageIdx === 0
                    ? `<div class="photo-header"><h2>EVIDENCIA FOTOGRÁFICA DE CIERRE</h2></div>`
                    : ""
                }
                <div class="photo-grid">
                  ${pagePhotos
                    .map(
                      (url, idx) => `
                        <div class="photo-card">
                          <img loading="eager" decoding="sync" src="${escapeHtml(url)}" alt="Evidencia ${
                            pageIdx * 4 + idx + 1
                          }" />
                        </div>
                      `
                    )
                    .join("")}
                </div>
              </div>
            `
          )
          .join("")
      : "";

  const [y, m, d] = targetDate.split("-");
  const fileTitle =
    y && m && d ? `Cierre_Le_Chique_${d}_${m}_${y}` : `Cierre_Le_Chique_${targetDate}`;
  const timings = readTableTimingsSummary(closure.raw.table_timings_summary);
  const timingHtml = timings ? `
    <h2>Tiempos de Experiencia por Mesa</h2>
    <p>Promedio: ${escapeHtml(formatTableDuration(timings.average_minutes))}</p>
    <table><thead><tr><th>Apellido</th><th>Mesa</th><th>PAX</th><th>Duración total</th></tr></thead>
      <tbody>${timings.rows.map((row) => `<tr><td>${escapeHtml(getSingleSurname(row.huesped) || row.huesped)}</td>
        <td>${escapeHtml(row.mesa)}</td><td>${row.pax}</td><td>${escapeHtml(formatTableDuration(row.total_minutes))}</td></tr>`).join("")}</tbody></table>
  ` : "";

  const html = `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(fileTitle)}</title>
    <style>
      @page { size: letter portrait; margin: 10mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #18181b;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 9pt;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .header {
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
        border-bottom: 2px solid #18181b;
        padding-bottom: 8px;
        margin-bottom: 10px;
      }
      .header img { height: 42px; width: auto; }
      .header-right { text-align: right; }
      .header-title {
        font-size: 13pt;
        font-weight: 800;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .header-sub {
        font-family: ui-monospace, monospace;
        font-size: 8.5pt;
        color: #52525b;
        margin-top: 2px;
      }
      .kpi-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 8px;
        margin-bottom: 10px;
      }
      .kpi-card {
        border: 1px solid #d4d4d8;
        border-radius: 6px;
        padding: 7px 9px;
        background: #fafafa;
      }
      .kpi-label {
        font-family: ui-monospace, monospace;
        font-size: 7pt;
        text-transform: uppercase;
        color: #71717a;
      }
      .kpi-value {
        font-family: ui-monospace, monospace;
        font-size: 12pt;
        font-weight: 700;
        margin-top: 2px;
      }
      .staff-box {
        border: 1px solid #d4d4d8;
        border-radius: 6px;
        padding: 7px 10px;
        margin-bottom: 10px;
        font-size: 8.5pt;
      }
      .staff-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
      }
      .bitacora {
        margin-top: 6px;
        padding-top: 6px;
        border-top: 1px solid #e4e4e7;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 8pt;
      }
      th {
        background: #f4f4f5;
        border: 1px solid #d4d4d8;
        padding: 5px 6px;
        text-align: left;
        font-family: ui-monospace, monospace;
        font-size: 7.5pt;
        text-transform: uppercase;
      }
      td {
        border: 1px solid #e4e4e7;
        padding: 4px 6px;
        vertical-align: top;
      }
      .mono { font-family: ui-monospace, monospace; }
      .center { text-align: center; }
      .bold { font-weight: 700; }
      .obs-red { color: #b91c1c; font-weight: 700; margin-top: 2px; }
      .celeb-amber { color: #92400e; font-weight: 700; }
      .empty-cell { text-align: center; color: #71717a; padding: 12px; }
      .photo-page {
        page-break-before: always;
        break-before: page;
        padding-top: 4px;
      }
      .photo-header {
        border-bottom: 1px solid #d4d4d8;
        padding-bottom: 6px;
        margin-bottom: 10px;
        text-align: center;
      }
      .photo-header h2 {
        margin: 0;
        font-size: 11pt;
        letter-spacing: 0.14em;
        text-transform: uppercase;
      }
      .photo-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 14px;
      }
      .photo-card {
        border: 1px solid #d4d4d8;
        border-radius: 4px;
        overflow: hidden;
        break-inside: avoid;
      }
      .photo-card img {
        width: 100%;
        height: 112mm;
        object-fit: cover;
        display: block;
      }
    </style>
  </head>
  <body>
    <div class="header">
      <img loading="eager" decoding="sync" src="${escapeHtml(darkLogo)}" alt="Le Chique" />
      <div class="header-right">
        <div class="header-title">Reporte Oficial de Cierre Diario</div>
        <div class="header-sub">FECHA: ${escapeHtml(formatDmy(targetDate))} · PAX: ${
    closure.pax
  } · CANCEL/NS: ${effectiveCancelaciones} · OCUP: ${closure.ocupacion}%</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Alimentos Neto</div>
        <div class="kpi-value">$${closure.alimentos.toLocaleString("es-MX")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Bebidas Neto</div>
        <div class="kpi-value">$${closure.bebidas.toLocaleString("es-MX")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Venta Total</div>
        <div class="kpi-value">$${closure.total.toLocaleString("es-MX")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Ticket Promedio</div>
        <div class="kpi-value">$${ticketPromedio.toFixed(2)}</div>
      </div>
    </div>

    <div class="staff-box">
      <strong>Costo real de almacén (prorrateado):</strong> ${formatCost(warehouseCost.amount)}
      · <strong>Presupuesto ($1,400 × PAX):</strong> ${formatCost(costBudget.budget)}
      · <strong>Saldo:</strong> ${formatCost(costBudget.balance)}
      ${warehouseCost.incompleteCount ? ` · ${warehouseCost.incompleteCount} pedido(s) con importe pendiente` : ""}
    </div>

    ${
      uniqueCancelledComandas.length > 0
        ? `<div class="staff-box">
            <div class="staff-grid">
              <div><strong>Cancelaciones OpenTable:</strong> ${uniqueCancelledComandas.length} mesas</div>
              <div><strong>PAX cancelados:</strong> ${uniqueCancelledComandas.reduce((sum, item) => sum + (Number(item.pax) || 0), 0)}</div>
            </div>
            <div class="bitacora"><strong>Bajas:</strong> ${uniqueCancelledComandas
              .map((item) =>
                `${escapeHtml(item.apellido)} · ${escapeHtml(item.hora || "—")} · ${item.pax} PAX${item.habitacion ? ` · Hab ${escapeHtml(item.habitacion)}` : ""}`
              )
              .join(" | ")}</div>
          </div>`
        : ""
    }

    <div class="staff-box">
      <div class="staff-grid">
        <div><strong>Chef en Turno:</strong> ${escapeHtml(closure.chef || "—")}</div>
        <div><strong>Gerente en Turno:</strong> ${escapeHtml(closure.gerente || "—")}</div>
        <div><strong>Cocineros A/B/C:</strong> ${closure.cocineros_a} / ${closure.cocineros_b} / ${closure.cocineros_c}</div>
      </div>
      ${
        closure.bitacora.trim()
          ? `<div class="bitacora"><strong>Bitácora:</strong> ${escapeHtml(
              closure.bitacora
            )}</div>`
          : ""
      }
    </div>

    <table>
      <thead>
        <tr>
          <th class="center" style="width: 48px;">Mesa</th>
          <th>Huésped</th>
          <th class="center" style="width: 44px;">PAX</th>
          <th>Mesero / Alergias</th>
          <th>Celebración / Comentarios</th>
        </tr>
      </thead>
      <tbody>
        ${tablesRowsHtml}
      </tbody>
    </table>

    ${timingHtml}
    ${photoPagesHtml}
  </body>
</html>`;

  const prevTitle = document.title;
  document.title = fileTitle;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    document.title = prevTitle;
    throw new Error("No se pudo abrir la vista de impresión.");
  }

  doc.open();
  doc.write(html);
  doc.close();

  const printWindow = iframe.contentWindow;
  let cleanupTimeout: ReturnType<typeof setTimeout>;
  const cleanup = () => {
    clearTimeout(cleanupTimeout);
    document.title = prevTitle;
    iframe.remove();
  };
  try {
    await waitForPrintImages(doc);
    printWindow.onafterprint = cleanup;
    cleanupTimeout = setTimeout(cleanup, 60000);
    printWindow.focus();
    printWindow.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
