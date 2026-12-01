import { describe, expect, it } from "vitest";
import { documentFromState, documentFromTemplate } from "../src/domain/defaults";
import { cloneState, type Note, type Template } from "../src/domain/model";
import { serializePortable, deserializePortable } from "../src/infrastructure/portable";
import { createFictitiousFixture } from "./fixtures";

describe("duplicación coherente de documentos", () => {
  function fixture() {
    const { document } = createFictitiousFixture();
    const targets: [Note["targetKind"], string][] = [
      ["ecomap", document.id], ["center", document.center.id],
      ["system", document.systems[0].id], ["connection", document.connections[0].id],
    ];
    document.notes = targets.map(([targetKind, targetId], i) => ({
      id: `fixture-note-${i}`, ecomapId: document.id, targetKind, targetId, content: "Nota ficticia",
      createdAt: document.createdAt, updatedAt: document.updatedAt,
    }));
    return document;
  }
  it("remapea las cuatro clases de notas y preserva su contenido", () => {
    const original = fixture();
    const next = documentFromState(cloneState(original), original.workspaceId, "Copia");
    expect(next.id).not.toBe(original.id);
    expect(next.notes.map(note => note.targetId)).toEqual([next.id, next.center.id, next.systems[0].id, next.connections[0].id]);
    expect(next.notes.every(note => note.ecomapId === next.id && note.content === "Nota ficticia")).toBe(true);
    expect(deserializePortable(serializePortable(next)).document).toEqual(next);
  });
  it("conserva las notas al crear un documento desde una plantilla", () => {
    const original = fixture();
    const template: Template = { id: "template", workspaceId: original.workspaceId, name: "Plantilla", description: "", kind: "custom", state: cloneState(original), createdAt: original.createdAt, updatedAt: original.updatedAt };
    const next = documentFromTemplate(template, original.workspaceId);
    expect(next.notes).toHaveLength(4);
    expect(deserializePortable(serializePortable(next)).document).toEqual(next);
  });
  it("no transforma referencias inexistentes en relaciones ficticias", () => {
    const original = fixture();
    original.connections[0].targetNodeId = "missing";
    expect(() => documentFromState(cloneState(original), original.workspaceId, "Copia")).toThrow(/referencia inexistente/);
  });
});
