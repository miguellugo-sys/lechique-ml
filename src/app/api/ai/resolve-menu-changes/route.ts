import { NextRequest, NextResponse } from "next/server";
import {
  resolveMenuChangesWithAI,
  type ResolverAllergyTemplate,
  type ResolverMenuItem,
  type ResolverReservationInput,
} from "@/lib/resolve-menu-changes";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      reservations?: ResolverReservationInput[];
      allergyTemplates?: ResolverAllergyTemplate[];
      menuItems?: ResolverMenuItem[];
    };

    const reservations = body.reservations ?? [];
    if (!Array.isArray(reservations) || reservations.length === 0) {
      return NextResponse.json({ resolved: [] });
    }

    const resolved = await resolveMenuChangesWithAI({
      reservations,
      allergyTemplates: body.allergyTemplates,
      menuItems: body.menuItems,
    });

    return NextResponse.json({ resolved });
  } catch (error) {
    console.error("Error en /api/ai/resolve-menu-changes:", error);
    const detail =
      error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json(
      { error: `No se pudieron resolver los cambios de menú: ${detail}` },
      { status: 500 }
    );
  }
}
