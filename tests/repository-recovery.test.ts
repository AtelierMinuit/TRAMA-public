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
