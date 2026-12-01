import { invoke } from "@tauri-apps/api/core";
import {
  Category,
  Ecomap,
  RepositoryState,
  Snapshot,
  Template,
  Workspace,
} from "../domain/model";
import { createBuiltInTemplates, createDefaultCategories, documentFromTemplate } from "../domain/defaults";
import { isTauriRuntime } from "./platform";
import { SerialWriteQueue } from "./writeQueue";
import { parseEcomap, parseSnapshot, validateState } from "./portable";
const writeQueue = new SerialWriteQueue();

const BROWSER_STORAGE_KEY = "trama.local.state.v1";

// Validate persisted records before rendering. Never replace damaged data with defaults.
function validateRepository(value: unknown): RepositoryState {
  if (!isRecord(value) || !isRecord(value.workspace) ||
      !["categories", "ecomaps", "templates", "snapshots"].every(key => Array.isArray(value[key]))) {
    throw new Error("Estructura de almacenamiento inválida.");
  }
  const state = value as unknown as RepositoryState;
  const ws = state.workspace;
  if (![ws.id, ws.name, ws.description, ws.createdAt, ws.updatedAt].every(v => typeof v === "string") || !ws.id) throw new Error("Espacio local inválido.");
  const unique = (items: {id: string}[]) => new Set(items.map(item => item.id)).size === items.length;
  for (const category of state.categories) {
    if (!isRecord(category) || category.workspaceId !== ws.id ||
      ![category.id, category.key, category.label, category.schematexCategory, category.icon, category.visualStyle, category.accent, category.createdAt, category.updatedAt].every(v => typeof v === "string") ||
      typeof category.hidden !== "boolean" || !Number.isSafeInteger(category.orderIndex)) throw new Error("Categoría inválida.");
  }
  for (const doc of state.ecomaps) {
    parseEcomap(doc);
    if (doc.workspaceId !== ws.id) throw new Error("Documento fuera del espacio local.");
  }
  for (const template of state.templates) {
    if (!isRecord(template) || template.workspaceId !== ws.id ||
      ![template.id, template.name, template.description, template.createdAt, template.updatedAt].every(v => typeof v === "string") ||
      !["built_in", "custom"].includes(template.kind) || !isRecord(template.state) || !isRecord(template.state.center) ||
      typeof template.state.center.ecomapId !== "string") throw new Error("Plantilla inválida.");
    validateState(template.state, template.state.center.ecomapId);
  }
  const documentIds = new Set(state.ecomaps.map(doc => doc.id));
  for (const snapshot of state.snapshots) {
    parseSnapshot(snapshot);
    if (!documentIds.has(snapshot.ecomapId)) throw new Error("Snapshot sin documento asociado.");
  }
  if (![state.categories, state.ecomaps, state.templates, state.snapshots].every(unique)) throw new Error("Identificadores duplicados.");
  return state;
}

function getBrowserState(): RepositoryState | null {
  if (typeof localStorage === "undefined") return null;
  const raw = localStorage.getItem(BROWSER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return validateRepository(JSON.parse(raw));
  } catch {
    throw new Error("El almacenamiento local está dañado. Se conservó el original para recuperación.");
  }
}

function setBrowserState(state: RepositoryState): void {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(state));
  }
}

function createWorkspace(): Workspace {
  const now = new Date().toISOString();
  const id = globalThis.crypto?.randomUUID?.() ?? `workspace-${Date.now()}`;
  return {
    id,
    createdAt: now,
    updatedAt: now,
    name: "Espacio local",
    description: "Documentos TRAMA almacenados en este dispositivo.",
  };
}

function createInitialState(): RepositoryState {
  const workspace = createWorkspace();
  const categories = createDefaultCategories(workspace.id);
  const templates = createBuiltInTemplates(workspace.id, categories);
  const initialDoc = documentFromTemplate(templates[0], workspace.id);
  initialDoc.title = "Familia Torres";
  return { workspace, categories, ecomaps: [initialDoc], templates, snapshots: [] };
}

export class LocalRepository {
  loadState(): Promise<RepositoryState> {
    return writeQueue.run(async () => {
      if (isTauriRuntime()) {
        const state = await invoke<unknown>("load_workspace");
        if (state !== null) return validateRepository(state);
        const initial = createInitialState();
        await invoke("initialize_workspace", { state: initial });
        return initial;
      }
      const browserState = getBrowserState();
      if (browserState) return browserState;
      const initial = createInitialState();
      setBrowserState(initial);
      return initial;
    });
  }

  saveDocument(document: Ecomap): Promise<void> {
    return this.saveBundle(document, [], false);
  }

  importDocument(document: Ecomap, snapshots: Snapshot[]): Promise<void> {
    return this.saveBundle(document, snapshots, true);
  }

  private saveBundle(document: Ecomap | null, snapshots: Snapshot[], createOnly: boolean): Promise<void> {
    const captured = structuredClone({ document, snapshots });
    return writeQueue.run(async () => {
      if (isTauriRuntime()) {
        await invoke("persist_bundle", { ...captured, createOnly });
        return;
      }
      const state = getBrowserState();
      if (!state) throw new Error("El almacenamiento local no está inicializado.");
      const doc = captured.document;
      if (doc && (doc.workspaceId !== state.workspace.id || (createOnly && state.ecomaps.some(item => item.id === doc.id)))) {
        throw new Error("Conflicto de identificador o espacio de trabajo.");
      }
      const ecomaps = doc
        ? [doc, ...state.ecomaps.filter(item => item.id !== doc.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        : state.ecomaps;
      const documentIds = new Set(ecomaps.map(item => item.id));
      const snapshotIds = new Set(state.snapshots.map(item => item.id));
      for (const snapshot of captured.snapshots) {
        if (!documentIds.has(snapshot.ecomapId) || snapshotIds.has(snapshot.id) || (doc && snapshot.ecomapId !== doc.id)) {
          throw new Error("Conflicto de snapshot.");
        }
        snapshotIds.add(snapshot.id);
      }
      setBrowserState({ ...state, ecomaps, snapshots: [...captured.snapshots, ...state.snapshots] });
    });
  }

  saveCategories(categories: Category[]): Promise<void> {
    const captured = structuredClone(categories);
    return writeQueue.run(async () => {
      if (isTauriRuntime()) {
        await invoke("save_categories", { categories: captured });
        return;
      }
      const state = getBrowserState();
      if (!state) throw new Error("El almacenamiento local no está inicializado.");
      setBrowserState({ ...state, categories: captured });
    });
  }

  saveSnapshot(snapshot: Snapshot): Promise<void> {
    return this.saveBundle(null, [snapshot], false);
  }

  saveTemplate(template: Template): Promise<void> {
    const captured = structuredClone(template);
    return writeQueue.run(async () => {
      if (isTauriRuntime()) {
        await invoke("save_template", { value: captured });
        return;
      }
      const state = getBrowserState();
      if (!state) throw new Error("El almacenamiento local no está inicializado.");
      setBrowserState({ ...state, templates: [captured, ...state.templates.filter(item => item.id !== captured.id)] });
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
