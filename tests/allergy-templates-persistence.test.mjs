import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return {
        url: new URL(
          `${specifier.slice(2)}.ts`,
          new URL("../src/", import.meta.url)
        ).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const {
  cleanTemplateSubstitutionValue,
  extractNewAllergyTemplatesFromComanda,
  hydrateAllergyTemplates,
  stripGuestCountFromAllergy,
  validateAllergyTemplatesBeforeSave,
} = await import("../src/lib/allergyTemplatesPersistence.ts");

const sampleMenu = [
  {
    id: "d1",
    orden: 1,
    seccion: "1 BOTANAS",
    platillo: "Guacamaya + Acocil",
    descripcion: null,
    activo: true,
  },
  {
    id: "d2",
    orden: 2,
    seccion: "ENTRANTES",
    platillo: "Kampachi + Aguacate",
    descripcion: null,
    activo: true,
  },
  {
    id: "d3",
    orden: 3,
    seccion: "PRINCIPALES",
    platillo: "Cerdo + Pulpo + Chirmol",
    descripcion: null,
    activo: true,
  },
];

test("hydrateAllergyTemplates resuelve changes_map y cambios por nombre de platillo hacia IDs de menuItems", () => {
  const hydrated = hydrateAllergyTemplates(
    [
      {
        id: "11111111-1111-4111-8111-111111111111",
        keyword: "no cerdo",
        sustituciones_por_tiempo: {},
        changes_map: {
          "Guacamaya + Acocil": "* sin castacan",
          "Cerdo + Pulpo + Chirmol": "* solo pulpo",
        },
        activo: true,
      },
    ],
    sampleMenu
  );

  assert.equal(hydrated.length, 1);
  assert.deepEqual(hydrated[0].sustituciones_por_tiempo, {
    d1: "* sin castacan",
    d3: "* solo pulpo",
  });
});

test("validateAllergyTemplatesBeforeSave descarta filas en blanco y avisa si una fila a medias no tiene keyword", () => {
  const blankRow = {
    id: "22222222-2222-4222-8222-222222222222",
    keyword: "   ",
    alergia_limpia: "",
    sustitucion_sugerida: "",
    sustituciones_por_tiempo: {},
    activo: true,
  };
  const validRow = {
    id: "33333333-3333-4333-8333-333333333333",
    keyword: "sin aguacate",
    alergia_limpia: "Sin Aguacate",
    sustitucion_sugerida: "Omitir aguacate",
    sustituciones_por_tiempo: { d2: "* sin aguacate", d1: "   " },
    activo: true,
  };

  const ok = validateAllergyTemplatesBeforeSave([blankRow, validRow]);
  assert.equal(ok.invalidMessage, null);
  assert.equal(ok.validTemplates.length, 1);
  assert.deepEqual(ok.validTemplates[0].sustituciones_por_tiempo, {
    d2: "* sin aguacate",
  });

  const incompleteRow = {
    id: "44444444-4444-4444-8444-444444444444",
    keyword: "",
    alergia_limpia: "Sin Kiwi",
    sustitucion_sugerida: "",
    sustituciones_por_tiempo: {},
    activo: true,
  };
  const bad = validateAllergyTemplatesBeforeSave([validRow, incompleteRow]);
  assert.match(bad.invalidMessage ?? "", /plantilla #2/i);
  assert.equal(bad.invalidTemplateId, incompleteRow.id);
});

test("extractNewAllergyTemplatesFromComanda auto-guarda alergias nuevas limpiando prefijos y sin contaminar en mesas multi-alergia", () => {
  assert.equal(stripGuestCountFromAllergy("1 sin aguacate"), "sin aguacate");
  assert.equal(stripGuestCountFromAllergy("2 alergia a kiwi"), "alergia a kiwi");
  assert.equal(cleanTemplateSubstitutionValue("* 1 sin aguacate"), "* sin aguacate");

  const existingTemplates = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      keyword: "no cerdo",
      alergia_limpia: "Sin cerdo",
      sustitucion_sugerida: "",
      sustituciones_por_tiempo: {
        d1: "* s/ castacan",
        d3: "* solo pulpo",
      },
      activo: true,
    },
  ];

  // 1. Una sola alergia nueva en la mesa: toma todos los cambios limpios sin "* 1 "
  const singleNew = extractNewAllergyTemplatesFromComanda({
    alergiasLimpias: ["1 sin aguacate"],
    sustituciones: {
      d2: "* 1 sin aguacate",
    },
    existingTemplates,
    menuItems: sampleMenu,
  });
  assert.equal(singleNew.length, 1);
  assert.equal(singleNew[0].keyword, "sin aguacate");
  assert.deepEqual(singleNew[0].sustituciones_por_tiempo, {
    d2: "* sin aguacate",
  });

  // 2. Dos alergias en la misma mesa (1 existente "no cerdo" + 1 nueva "alergia a kiwi"):
  // No contamina "alergia a kiwi" con los cambios de cerdo (d1, d3), guarda únicamente d2!
  const multiNew = extractNewAllergyTemplatesFromComanda({
    alergiasLimpias: ["1 no cerdo", "2 alergia a kiwi"],
    sustituciones: {
      d1: "* 1 s/ castacan",
      d2: "* 2 sin kiwi",
      d3: "* 1 solo pulpo",
    },
    existingTemplates,
    menuItems: sampleMenu,
  });
  assert.equal(multiNew.length, 1);
  assert.equal(multiNew[0].keyword, "alergia a kiwi");
  assert.deepEqual(multiNew[0].sustituciones_por_tiempo, {
    d2: "* sin kiwi",
  });

  // 3. Alergia ya existente (con o sin acento/mayúsculas): no duplica
  const duplicateCheck = extractNewAllergyTemplatesFromComanda({
    alergiasLimpias: ["2 SIN CERDO"],
    sustituciones: { d1: "* 2 s/ castacan" },
    existingTemplates,
    menuItems: sampleMenu,
  });
  assert.equal(duplicateCheck.length, 0);
});
