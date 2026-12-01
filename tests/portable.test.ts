import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { deserializePortable, serializePortable } from "../src/infrastructure/portable";
import { createFictitiousFixture } from "./fixtures";

describe("formato portable .trama", () => {
  it("serializes and validates a portable package with snapshots", () => {
    const { document } = createFictitiousFixture();
    const bytes = serializePortable(document, [{
      id: "snapshot-fixture",
      ecomapId: document.id,
      snapshotAt: "2026-02-03T00:00:00.000Z",
      name: "Primera revisión ficticia",
      reason: "Fixture reproducible",
      state: { center: document.center, systems: document.systems, connections: document.connections, notes: [] },
      createdAt: "2026-02-03T00:00:00.000Z",
      updatedAt: "2026-02-03T00:00:00.000Z",
    }]);
    const imported = deserializePortable(bytes);
    expect(imported.manifest.format).toBe("trama");
    expect(imported.document.id).toBe(document.id);
    expect(imported.snapshots).toHaveLength(1);
  });

  it("rejects path traversal entries", () => {
    const { document } = createFictitiousFixture();
    const manifest = JSON.stringify({ format: "trama", formatVersion: 1, schemaVersion: 1, appVersion: "0.1.0", createdAt: document.createdAt, modifiedAt: document.updatedAt });
    const malicious = zipSync({
      "manifest.json": strToU8(manifest),
      "ecomap.json": strToU8(JSON.stringify(document)),
      "../outside.json": strToU8("should not be accepted"),
    });
    expect(() => deserializePortable(malicious)).toThrow(/Ruta no permitida/);
  });
});

describe("regresiones de validación portable", () => {
  const fixture = () => createFictitiousFixture().document;
  it("rechaza documentos sin notas antes de llegar al editor", () => {
    const document = fixture();
    const malformed = { ...document, notes: undefined } as unknown as typeof document;
    expect(() => deserializePortable(serializePortable(malformed))).toThrow();
  });
  it("rechaza referencias a nodos inexistentes", () => {
    const document = fixture();
    document.connections[0].targetNodeId = "missing-node";
    expect(() => deserializePortable(serializePortable(document))).toThrow(/Vínculo/);
  });
  it("rechaza identificadores duplicados", () => {
    const document = fixture();
    document.systems.push({ ...document.systems[0] });
    expect(() => deserializePortable(serializePortable(document))).toThrow(/duplicado/);
  });
  it("rechaza versiones de esquema futuras", () => {
    const document = fixture();
    document.schemaVersion = 999;
    expect(() => deserializePortable(serializePortable(document))).toThrow();
  });
  it("rechaza un snapshot asociado a otro documento", () => {
    const document = fixture();
    const snapshot = {
      id: "snapshot-other", ecomapId: "another-document",
      snapshotAt: document.createdAt, name: "Ficticio", reason: "",
      state: { center: document.center, systems: document.systems, connections: document.connections, notes: [] },
      createdAt: document.createdAt, updatedAt: document.updatedAt,
    };
    expect(() => deserializePortable(serializePortable(document, [snapshot]))).toThrow();
  });
  it("rechaza versiones de esquema inconsistentes entre manifiesto y documento", () => {
    const document = fixture();
    const manifest = { format: "trama", formatVersion: 1, schemaVersion: 0, appVersion: "0.1.0", createdAt: document.createdAt, modifiedAt: document.updatedAt };
    expect(() => deserializePortable(zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest)), "ecomap.json": strToU8(JSON.stringify(document)),
    }))).toThrow();
  });
  it("rechaza demasiadas entradas pequeñas", () => {
    const document = fixture();
    const manifest = { format: "trama", formatVersion: 1, schemaVersion: 1, appVersion: "0.1.0", createdAt: document.createdAt, modifiedAt: document.updatedAt };
    const entries: Record<string, Uint8Array> = {
      "manifest.json": strToU8(JSON.stringify(manifest)), "ecomap.json": strToU8(JSON.stringify(document)),
    };
    for (let i = 0; i < 1024; i++) entries[`assets/${i}.txt`] = strToU8("synthetic");
    expect(() => deserializePortable(zipSync(entries))).toThrow(/excesivas/);
  });
  it("rechaza archivos truncados sin devolver un documento parcial", () => {
    const bytes = serializePortable(fixture());
    expect(() => deserializePortable(bytes.subarray(0, Math.floor(bytes.length / 2)))).toThrow();
  });
});

describe("límites de exportación portable", () => {
  it("rechaza snapshots duplicados en vez de sobrescribirlos", () => {
    const { document } = createFictitiousFixture();
    const snapshot = {
      id: "duplicate", ecomapId: document.id, snapshotAt: document.createdAt,
      name: "Ficticio", reason: "", createdAt: document.createdAt, updatedAt: document.updatedAt,
      state: { center: document.center, systems: document.systems, connections: document.connections, notes: document.notes },
    };
    expect(() => serializePortable(document, [snapshot, snapshot])).toThrow(/duplicado/);
  });
  it("rechaza exportaciones con un número excesivo de entradas", () => {
    const { document } = createFictitiousFixture();
    const snapshot = {
      id: "fixture", ecomapId: document.id, snapshotAt: document.createdAt,
      name: "Ficticio", reason: "", createdAt: document.createdAt, updatedAt: document.updatedAt,
      state: { center: document.center, systems: [], connections: [], notes: [] },
    };
    expect(() => serializePortable(document, Array.from({length: 1023}, (_, i) => ({...snapshot, id: String(i)})))).toThrow(/Demasiadas entradas/);
  });
});
