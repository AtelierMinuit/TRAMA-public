import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import {
  Category,
  Center,
  Ecomap,
  RepositoryState,
  Snapshot,
  Template,
  Workspace,
} from "../domain/model";
import { createBuiltInTemplates, createDefaultCategories, documentFromTemplate } from "../domain/defaults";
import { isTauriRuntime } from "./platform";
import { SerialWriteQueue } from "./writeQueue";
const writeQueue = new SerialWriteQueue();

const BROWSER_STORAGE_KEY = "trama.local.state.v1";

type JsonRecord = Record<string, unknown>;

interface EcomapRow {
  id: string;
  workspace_id: string;
  title: string;
  schema_version: number;
  app_version: string;
  document_json: string;
  created_at: string;
  updated_at: string;
}

interface SnapshotRow {
  id: string;
  ecomap_id: string;
  snapshot_at: string;
  name: string;
  reason: string;
  state_json: string;
  created_at: string;
  updated_at: string;
}

let databasePromise: Promise<Database | null> | undefined;

async function openDatabase(): Promise<Database | null> {
  if (!isTauriRuntime()) return null;
  databasePromise ??= Database.load("sqlite:trama.db").catch((error) => { databasePromise = undefined; throw error; });
  return databasePromise;
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function getBrowserState(): RepositoryState | null {
  if (typeof localStorage === "undefined") return null;
  const raw = localStorage.getItem(BROWSER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RepositoryState;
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

function rowsToSnapshots(rows: SnapshotRow[]): Snapshot[] {
  return rows.map((row) => ({
    id: row.id,
    ecomapId: row.ecomap_id,
    snapshotAt: row.snapshot_at,
    name: row.name,
    reason: row.reason,
    state: parseJson(row.state_json, {
      center: {} as Center,
      systems: [],
      connections: [],
      notes: [],
    }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export class LocalRepository {
  async loadState(): Promise<RepositoryState> {
    const db = await openDatabase();
    if (!db) {
      const browserState = getBrowserState();
      if (browserState) return browserState;
      const workspace = createWorkspace();
      const categories = createDefaultCategories(workspace.id);
      const templates = createBuiltInTemplates(workspace.id, categories);
      const initialDoc = documentFromTemplate(templates[0], workspace.id);
      initialDoc.title = "Familia Torres";
      const initial: RepositoryState = { workspace, categories, ecomaps: [initialDoc], templates, snapshots: [] };
      setBrowserState(initial);
      return initial;
    }

    const workspaceRows = await db.select<Workspace[]>(
      "SELECT id, name, description, created_at AS createdAt, updated_at AS updatedAt FROM workspaces ORDER BY created_at LIMIT 1",
    );
    let workspace = workspaceRows[0];
    if (!workspace) {
      workspace = createWorkspace();
      await db.execute(
        "INSERT INTO workspaces (id, name, description, created_at, updated_at) VALUES ($1, $2, $3, $4, $5)",
        [workspace.id, workspace.name, workspace.description, workspace.createdAt, workspace.updatedAt],
      );
    }

    const categoryRows = await db.select<Array<Category & { hidden: number | boolean }>>(
      "SELECT id, workspace_id AS workspaceId, key, label, schematex_category AS schematexCategory, icon, visual_style AS visualStyle, accent, hidden, order_index AS orderIndex, created_at AS createdAt, updated_at AS updatedAt FROM categories WHERE workspace_id = $1 ORDER BY order_index",
      [workspace.id],
    );
    let categories: Category[] = categoryRows.map((category) => ({ ...category, hidden: Boolean(category.hidden) }));
    if (categories.length === 0) {
      categories = createDefaultCategories(workspace.id);
      for (const category of categories) await this.persistCategory(db, category);
    }

    const ecomapRows = await db.select<EcomapRow[]>(
      "SELECT id, workspace_id, title, schema_version, app_version, document_json, created_at, updated_at FROM ecomaps WHERE workspace_id = $1 ORDER BY updated_at DESC",
      [workspace.id],
    );
    const ecomaps = ecomapRows.map((row) => {
      const document = parseJson<Ecomap | null>(row.document_json, null);
      if (!document || document.id !== row.id || document.workspaceId !== row.workspace_id) {
        throw new Error("El almacenamiento contiene un ecomapa inválido. Los datos originales se conservaron.");
      }
      return document;
    });

    const templateRows = await db.select<Array<Template & { workspace_id: string; state_json: string }>>(
      "SELECT id, workspace_id, name, description, kind, state_json, created_at AS createdAt, updated_at AS updatedAt FROM templates WHERE workspace_id = $1 ORDER BY created_at",
      [workspace.id],
    );
    let templates: Template[] = templateRows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      description: row.description,
      kind: row.kind,
      state: parseJson(row.state_json, {
        center: {} as Center,
        systems: [],
        connections: [],
        notes: [],
      }),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
    if (templates.length === 0) {
      templates = createBuiltInTemplates(workspace.id, categories);
      for (const template of templates) await this.persistTemplate(db, template);
    }

    if (ecomaps.length === 0 && templates.length > 0) {
      const initialDoc = documentFromTemplate(templates[0], workspace.id);
      initialDoc.title = "Familia Torres";
      await this.saveDocument(initialDoc);
      ecomaps.push(initialDoc);
    }

    const snapshotRows = await db.select<SnapshotRow[]>(
      "SELECT id, ecomap_id, snapshot_at, name, reason, state_json, created_at, updated_at FROM snapshots ORDER BY snapshot_at DESC",
    );
    return { workspace, categories, ecomaps, templates, snapshots: rowsToSnapshots(snapshotRows) };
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
      const db = await openDatabase();
      if (db) {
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

  async saveCategories(categories: Category[]): Promise<void> {
    return writeQueue.run(async () => {
      const db = await openDatabase();
      if (!db) {
        const state = getBrowserState();
        if (!state) throw new Error("El almacenamiento local no está inicializado.");
        setBrowserState({ ...state, categories });
        return;
      }
      for (const category of categories) await this.persistCategory(db, category);
    });
  }

  saveSnapshot(snapshot: Snapshot): Promise<void> {
    return this.saveBundle(null, [snapshot], false);
  }

  async saveTemplate(template: Template): Promise<void> {
    return writeQueue.run(async () => {
      const db = await openDatabase();
      if (!db) {
        const state = getBrowserState();
        if (!state) throw new Error("El almacenamiento local no está inicializado.");
        setBrowserState({ ...state, templates: [template, ...state.templates] });
        return;
      }
      await this.persistTemplate(db, template);
    });
  }

  private async persistCategory(db: Database, category: Category): Promise<void> {
    await db.execute(
      `INSERT INTO categories (id, workspace_id, key, label, schematex_category, icon, visual_style, accent, hidden, order_index, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT(id) DO UPDATE SET label = excluded.label, icon = excluded.icon, visual_style = excluded.visual_style,
       accent = excluded.accent, hidden = excluded.hidden, order_index = excluded.order_index, updated_at = excluded.updated_at`,
      [category.id, category.workspaceId, category.key, category.label, category.schematexCategory, category.icon, category.visualStyle, category.accent, category.hidden ? 1 : 0, category.orderIndex, category.createdAt, category.updatedAt],
    );
  }

  private async persistTemplate(db: Database, template: Template): Promise<void> {
    await db.execute(
      `INSERT INTO templates (id, workspace_id, name, description, kind, state_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, state_json = excluded.state_json, updated_at = excluded.updated_at`,
      [template.id, template.workspaceId, template.name, template.description, template.kind, JSON.stringify(template.state), template.createdAt, template.updatedAt],
    );
  }


}

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null;
}
