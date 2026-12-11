"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ComandasWorkspace } from "@/components/comandas-workspace";
import { ChefExecutiveView } from "@/components/ops/chef-executive-view";
import { isActiveRole, isRestrictedPaxRole } from "@/lib/roles";
import {
  readLocalComandasForDate,
  saveLocalComandasForDate,
  selectComandasSnapshot,
  unpackShiftComandasRows,
} from "@/lib/closureNormalizer";
import {
  hydrateAllergyTemplates,
  type RawAllergyTemplateRow,
} from "@/lib/allergyTemplatesPersistence";
import { recordLoginEvent } from "@/lib/loginLogs";
import { getOperationalDateInTimeZone } from "@/lib/timezone";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import type {
  AllergyTemplate,
  AuditLog,
  MenuItem,
  ShiftComanda,
  UserProfile,
} from "@/types/ops";

export default function ComandasPage() {
  const router = useRouter();
  const supabase = useMemo(
    () => (isSupabaseConfigured ? getSupabaseClient() : null),
    []
  );

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [initialDate, setInitialDate] = useState("");
  const [initialComandas, setInitialComandas] = useState<ShiftComanda[]>([]);
  const [upcomingComandas, setUpcomingComandas] = useState<ShiftComanda[]>([]);
  const [initialAuditLogs, setInitialAuditLogs] = useState<AuditLog[]>([]);
  const [initialMenuItems, setInitialMenuItems] = useState<MenuItem[]>([]);
  const [initialAllergies, setInitialAllergies] = useState<AllergyTemplate[]>(
    []
  );
  const [schemaWarning, setSchemaWarning] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadSessionAndData() {
      if (!supabase) {
        router.replace("/login");
        return;
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        await supabase.auth.signOut();
        router.replace("/login");
        return;
      }

      const { data: profileRow, error: profileError } = await supabase
        .from("profiles")
        .select("role, nombre")
        .eq("id", user.id)
        .single();

      if (
        profileError ||
        !profileRow?.role ||
        profileRow.role === "pendiente" ||
        !isActiveRole(profileRow.role)
      ) {
        await supabase.auth.signOut();
        router.replace("/login");
        return;
      }

      const verifiedProfile: UserProfile = {
        id: user.id,
        email: user.email ?? "",
        nombre:
          typeof profileRow.nombre === "string" && profileRow.nombre.trim()
            ? profileRow.nombre
            : typeof user.user_metadata?.nombre === "string"
              ? user.user_metadata.nombre
              : null,
        role: profileRow.role,
      };

      void recordLoginEvent(supabase, {
        userId: user.id,
        email: verifiedProfile.email,
        fullName: verifiedProfile.nombre,
        role: verifiedProfile.role,
        eventType: "login",
        deduplicateSession: true,
      });

      const today = getOperationalDateInTimeZone();
      if (verifiedProfile.role === "chef_firma") {
        if (!active) return;
        setInitialDate(today);
        setProfile(verifiedProfile);
        setLoading(false);
        return;
      }
      const restricted = isRestrictedPaxRole(verifiedProfile.role);

      if (restricted) {
        const [upcomingRes, menuRes] = await Promise.all([
          supabase.from("shift_comandas").select("*").order("created_at", { ascending: false }),
          supabase.from("menu_items").select("*").order("orden", { ascending: true }),
        ]);

        if (!active) return;

        if (upcomingRes.error || menuRes.error) {
          setSchemaWarning(upcomingRes.error?.message ?? menuRes.error?.message ?? null);
        } else {
          setSchemaWarning(null);
        }

        const allRows = unpackShiftComandasRows(
          (upcomingRes.data as Array<Record<string, unknown>>) ?? [],
          today
        );
        const allUpcoming = allRows
          .filter((c) => (c.fecha || c.service_date || "") >= today)
          .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || ""));

        setInitialDate(today);
        const restrictedToday = selectComandasSnapshot(
          allUpcoming.filter((c) => (c.fecha || c.service_date) === today),
          Boolean(upcomingRes.error),
          () => readLocalComandasForDate(today)
        );
        if (upcomingRes.error) {
          if (restrictedToday.length > 0) setSchemaWarning(`${upcomingRes.error.message} Se muestra el respaldo local, que puede estar desactualizado.`);
        } else if (restrictedToday.length > 0) {
          saveLocalComandasForDate(today, restrictedToday);
        }
        setInitialComandas(restrictedToday);
        setUpcomingComandas(allUpcoming);
        setInitialMenuItems((menuRes.data as MenuItem[]) ?? []);
        setInitialAuditLogs([]);
        setProfile(verifiedProfile);
        setLoading(false);
        return;
      }

      const [comandasRes, auditRes, menuRes, allergyRes] = await Promise.all([
        supabase
          .from("shift_comandas")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase
          .from("audit_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(40),
        supabase
          .from("menu_items")
          .select("*")
          .order("orden", { ascending: true }),
        supabase.from("allergy_templates").select("*"),
      ]);

      if (!active) return;

      if (comandasRes.error || auditRes.error || menuRes.error) {
        setSchemaWarning(
          comandasRes.error?.message ?? auditRes.error?.message ?? menuRes.error?.message ?? null
        );
      } else {
        setSchemaWarning(null);
      }

      const initialRows = unpackShiftComandasRows(
        (comandasRes.data as Array<Record<string, unknown>>) ?? [],
        ""
      ).filter((c) => (c.fecha || c.service_date) === today);
      const fallbackRows = selectComandasSnapshot(initialRows, Boolean(comandasRes.error), () => readLocalComandasForDate(today));
      if (initialRows.length > 0) {
        saveLocalComandasForDate(today, initialRows);
      } else if (comandasRes.error && fallbackRows.length > 0) {
        setSchemaWarning(`${comandasRes.error.message} Se muestra el respaldo local, que puede estar desactualizado.`);
      }
      const loadedMenu = (menuRes.data as MenuItem[]) ?? [];
      const loadedAllergies = hydrateAllergyTemplates(
        (allergyRes.data as RawAllergyTemplateRow[]) ?? [],
        loadedMenu
      );
      setInitialDate(today);
      setInitialComandas(fallbackRows);
      setUpcomingComandas([]);
      setInitialAuditLogs((auditRes.data as AuditLog[]) ?? []);
      setInitialMenuItems(loadedMenu);
      setInitialAllergies(loadedAllergies);
      setProfile(verifiedProfile);
      setLoading(false);
    }

    void loadSessionAndData();

    return () => {
      active = false;
    };
  }, [router, supabase]);

  if (loading || !profile) {
    return (
      <div className="min-h-screen bg-white text-black flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
        Verificando sesión y rol...
      </div>
    );
  }

  if (profile.role === "chef_firma") {
    return <ChefExecutiveView profile={profile} initialDate={initialDate} />;
  }

  return (
    <ComandasWorkspace
      profile={profile}
      initialDate={initialDate}
      initialComandas={initialComandas}
      initialUpcomingComandas={upcomingComandas}
      initialAuditLogs={initialAuditLogs}
      initialMenuItems={initialMenuItems}
      initialAllergies={initialAllergies}
      schemaWarning={schemaWarning}
    />
  );
}
