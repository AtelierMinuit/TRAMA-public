import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalRepository } from "../src/infrastructure/repository";
import { createFictitiousFixture } from "./fixtures";

afterEach(() => vi.unstubAllGlobals());

describe("conservación del almacenamiento web", () => {
  it("preserva el JSON original corrupto y notifica el fallo", async () => {
    const store = { getItem: vi.fn(() => "{corrupt"), removeItem: vi.fn(), setItem: vi.fn() };
    vi.stubGlobal("localStorage", store);
    await expect(new LocalRepository().loadState()).rejects.toThrow(/conservó el original/);
    expect(store.removeItem).not.toHaveBeenCalled();
    expect(store.setItem).not.toHaveBeenCalled();
  });
  it("no confirma un guardado en almacenamiento no inicializado", async () => {
    const store = { getItem: vi.fn(() => null), removeItem: vi.fn(), setItem: vi.fn() };
    vi.stubGlobal("localStorage", store);
    await expect(new LocalRepository().saveDocument(createFictitiousFixture().document)).rejects.toThrow(/no está inicializado/);
    expect(store.setItem).not.toHaveBeenCalled();
  });
});

describe("importación atómica web", () => {
  function storage() {
    let raw: string | null = null;
    const store = {
      getItem: vi.fn(() => raw),
      setItem: vi.fn((_key: string, value: string) => { raw = value; }),
      removeItem: vi.fn(),
    };
    vi.stubGlobal("localStorage", store);
    return store;
  }
  it("persiste el documento y snapshots en una sola escritura", async () => {
    const store = storage();
    const repository = new LocalRepository();
    const state = await repository.loadState();
    const document = { ...createFictitiousFixture().document, workspaceId: state.workspace.id };
    const snapshot = {
      id: "synthetic-snapshot", ecomapId: document.id,
      snapshotAt: document.createdAt, name: "Fixture", reason: "",
      state: { center: document.center, systems: document.systems, connections: document.connections, notes: document.notes },
      createdAt: document.createdAt, updatedAt: document.updatedAt,
    };
    store.setItem.mockClear();
    await repository.importDocument(document, [snapshot]);
    expect(store.setItem).toHaveBeenCalledTimes(1);
    const reopened = await repository.loadState();
    expect(reopened.ecomaps.find(item => item.id === document.id)).toEqual(document);
    expect(reopened.snapshots.find(item => item.id === snapshot.id)).toEqual(snapshot);
  });
  it("un snapshot inválido no deja un documento parcial", async () => {
    const store = storage();
    const repository = new LocalRepository();
    const state = await repository.loadState();
    const document = { ...createFictitiousFixture().document, workspaceId: state.workspace.id };
    const snapshot = {
      id: "bad-snapshot", ecomapId: "missing",
      snapshotAt: document.createdAt, name: "Fixture", reason: "",
      state: { center: document.center, systems: [], connections: [], notes: [] },
      createdAt: document.createdAt, updatedAt: document.updatedAt,
    };
    const before = store.getItem();
    await expect(repository.importDocument(document, [snapshot])).rejects.toThrow(/snapshot/);
    expect(store.getItem()).toBe(before);
  });
  it("rechaza una importación que sobrescribiría un documento", async () => {
    const store = storage();
    const repository = new LocalRepository();
    const state = await repository.loadState();
    const existing = state.ecomaps[0];
    const before = store.getItem();
    await expect(repository.importDocument({ ...existing, title: "replacement" }, [])).rejects.toThrow(/Conflicto/);
    expect(store.getItem()).toBe(before);
  });
  it("serializa guardados desde instancias distintas y captura cada revisión", async () => {
    storage();
    const first = new LocalRepository();
    const second = new LocalRepository();
    const state = await first.loadState();
    const document = { ...state.ecomaps[0], title: "first" };
    const saveA = first.saveDocument(document);
    document.title = "second";
    const saveB = second.saveDocument(document);
    document.title = "not submitted";
    await Promise.all([saveA, saveB]);
    expect((await first.loadState()).ecomaps[0].title).toBe("second");
  });
});

describe("validación de almacenamiento persistido", () => {
  it("no reemplaza JSON sintácticamente válido pero estructuralmente inválido", async () => {
    const store = { getItem: vi.fn(() => '{"workspace":{}}'), removeItem: vi.fn(), setItem: vi.fn() };
    vi.stubGlobal("localStorage", store);
    await expect(new LocalRepository().loadState()).rejects.toThrow(/conservó el original/);
    expect(store.removeItem).not.toHaveBeenCalled();
    expect(store.setItem).not.toHaveBeenCalled();
  });
  it("la inicialización concurrente comparte el mismo espacio local", async () => {
    let raw: string | null = null;
    const store = { getItem: vi.fn(() => raw), setItem: vi.fn((_key: string, value: string) => { raw = value; }) };
    vi.stubGlobal("localStorage", store);
    const [a, b] = await Promise.all([new LocalRepository().loadState(), new LocalRepository().loadState()]);
    expect(a.workspace.id).toBe(b.workspace.id);
    expect(store.setItem).toHaveBeenCalledTimes(1);
  });
});
