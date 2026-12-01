import { strFromU8, strToU8, Unzip, UnzipInflate, zipSync } from "fflate";
import { Ecomap, Snapshot, TRAMA_APP_VERSION, TRAMA_SCHEMA_VERSION } from "../domain/model";

const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_ENTRIES = 1024;
const INPUT_CHUNK_BYTES = 4096;

export interface PortableManifest {
  format: "trama";
  formatVersion: 1;
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  modifiedAt: string;
}

export interface PortableImport {
  manifest: PortableManifest;
  document: Ecomap;
  snapshots: Snapshot[];
}

export function createManifest(document: Ecomap): PortableManifest {
  return {
    format: "trama",
    formatVersion: 1,
    schemaVersion: document.schemaVersion,
    appVersion: document.appVersion || TRAMA_APP_VERSION,
    createdAt: document.createdAt,
    modifiedAt: document.updatedAt,
  };
}

export function serializePortable(document: Ecomap, snapshots: Snapshot[] = []): Uint8Array {
  const manifest = createManifest(document);
  const files: Record<string, Uint8Array> = {
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    "ecomap.json": strToU8(JSON.stringify(document, null, 2)),
  };
  if (snapshots.length + 2 > MAX_ENTRIES) throw new Error("Demasiadas entradas para el formato .trama.");
  let expanded = files["manifest.json"].byteLength + files["ecomap.json"].byteLength;
  if (expanded > MAX_UNCOMPRESSED_BYTES) throw new Error("El contenido supera el límite de exportación.");
  for (const snapshot of snapshots) {
    const path = `snapshots/${snapshot.id}.json`;
    validateArchivePath(path);
    if (Object.prototype.hasOwnProperty.call(files, path)) throw new Error("Identificador de snapshot duplicado.");
    const entry = strToU8(JSON.stringify(snapshot, null, 2));
    expanded += entry.byteLength;
    if (expanded > MAX_UNCOMPRESSED_BYTES) throw new Error("El contenido supera el límite de exportación.");
    files[path] = entry;
  }
  const bytes = zipSync(files, { level: 6 });
  if (bytes.byteLength > MAX_PACKAGE_BYTES) throw new Error("El contenedor supera el límite de exportación.");
  return bytes;
}

export function deserializePortable(bytes: Uint8Array): PortableImport {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PACKAGE_BYTES) {
    throw new Error("El archivo .trama excede el tamaño permitido o está vacío.");
  }

  const archive = unpackBounded(bytes);

  const manifest = parseManifest(readJsonFile(archive, "manifest.json"));
  const document = parseEcomap(readJsonFile(archive, "ecomap.json"));
  if (manifest.schemaVersion !== document.schemaVersion) throw new Error("Versiones de esquema inconsistentes.");
  const snapshots: Snapshot[] = [];
  const snapshotIds = new Set<string>();
  for (const path of Object.keys(archive).filter((item) => item.startsWith("snapshots/") && item.endsWith(".json"))) {
    const snapshot = parseSnapshot(readJsonFile(archive, path));
    if (snapshot.ecomapId !== document.id || snapshotIds.has(snapshot.id) || path !== `snapshots/${snapshot.id}.json`) {
      throw new Error("Snapshot incompatible o duplicado.");
    }
    snapshotIds.add(snapshot.id);
    snapshots.push(snapshot);
  }
  return { manifest, document, snapshots };
}

// Bound input chunks and actual expanded output, not just the ZIP metadata.
function unpackBounded(bytes: Uint8Array): Record<string, Uint8Array> {
  const archive: Record<string, Uint8Array> = Object.create(null);
  const seen = new Set<string>();
  let expanded = 0;
  let declared = 0;
  let completed = 0;
  const unzip = new Unzip((file) => {
    validateArchivePath(file.name);
    if (seen.has(file.name) || seen.size >= MAX_ENTRIES) throw new Error("Entradas ZIP duplicadas o excesivas.");
    seen.add(file.name);
    if (file.originalSize !== undefined) {
      declared += file.originalSize;
      if (!Number.isSafeInteger(declared) || declared > MAX_UNCOMPRESSED_BYTES) {
        throw new Error("El contenido descomprimido excede el límite de seguridad.");
      }
    }
    const chunks: Uint8Array[] = [];
    let length = 0;
    file.ondata = (error, data, final) => {
      if (error) throw new Error("Entrada ZIP inválida.");
      length += data.byteLength;
      expanded += data.byteLength;
      if (expanded > MAX_UNCOMPRESSED_BYTES) throw new Error("El contenido descomprimido excede el límite de seguridad.");
      chunks.push(data.slice());
      if (final) {
        if (file.originalSize !== undefined && file.originalSize !== length) throw new Error("Tamaño ZIP inconsistente.");
        const entry = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) { entry.set(chunk, offset); offset += chunk.length; }
        archive[file.name] = entry;
        completed++;
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let offset = 0; offset < bytes.length; offset += INPUT_CHUNK_BYTES) {
    const end = Math.min(offset + INPUT_CHUNK_BYTES, bytes.length);
    unzip.push(bytes.subarray(offset, end), end === bytes.length);
  }
  if (seen.size === 0 || completed !== seen.size) throw new Error("Contenedor ZIP incompleto.");
  return archive;
}

function validateArchivePath(path: string): void {
  if (path.startsWith("/") || path.includes("\\") || path.split("/").some((segment) => segment === ".." || segment === "")) {
    throw new Error(`Ruta no permitida dentro de .trama: ${path}`);
  }
  const allowed = path === "manifest.json" || path === "ecomap.json" || /^snapshots\/[^/]+\.json$/.test(path) || path.startsWith("assets/");
  if (!allowed) throw new Error(`Entrada no permitida dentro de .trama: ${path}`);
}

function readJsonFile(archive: Record<string, Uint8Array>, path: string): unknown {
  const file = archive[path];
  if (!file) throw new Error(`Falta ${path} en el archivo .trama.`);
  try {
    return JSON.parse(strFromU8(file)) as unknown;
  } catch {
    throw new Error(`${path} no contiene JSON válido.`);
  }
}

function parseManifest(value: unknown): PortableManifest {
  if (!isRecord(value) || value.format !== "trama" || value.formatVersion !== 1) {
    throw new Error("El manifiesto .trama no corresponde al formato abierto de TRAMA.");
  }
  const schemaVersion = value.schemaVersion;
  const appVersion = value.appVersion;
  const createdAt = value.createdAt;
  const modifiedAt = value.modifiedAt;
  if (
    typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion) || schemaVersion < 1 ||
    typeof appVersion !== "string" ||
    typeof createdAt !== "string" ||
    typeof modifiedAt !== "string" ||
    schemaVersion > TRAMA_SCHEMA_VERSION
  ) {
    throw new Error("El manifiesto .trama usa una versión no compatible.");
  }
  return { format: "trama", formatVersion: 1, schemaVersion, appVersion, createdAt, modifiedAt };
}

const representations = ["single_person", "family_unit", "embedded_genogram"];
const relationships = ["strong", "moderate", "weak", "stressful", "conflictual", "broken", "enmeshed", "distant", "ambivalent", "cutoff", "abusive", "mandated", "dependent", "estranged", "coercive", "emerging"];
const flows = ["toward_center", "away_from_center", "mutual", "none"];
const provenanceTypes = ["documented_fact", "client_report", "caregiver_report", "third_party_report", "professional_observation", "professional_inference", "working_hypothesis", "unknown"];
function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Estructura inválida: ${label}.`);
  return value;
}
function strings(value: Record<string, unknown>, keys: string[]): void {
  if (keys.some((key) => typeof value[key] !== "string")) throw new Error("Campos de texto inválidos.");
}
function entity(value: unknown, documentId?: string): Record<string, unknown> {
  const item = requireRecord(value, "entidad");
  strings(item, ["id", "createdAt", "updatedAt"]);
  if (!item.id || (documentId !== undefined && item.ecomapId !== documentId)) throw new Error("Identificador o referencia inválida.");
  if (item.sourceType !== undefined && !provenanceTypes.includes(String(item.sourceType))) throw new Error("Procedencia inválida.");
  if (item.verificationStatus !== undefined && !["unverified", "verified", "needs_review", "disputed"].includes(String(item.verificationStatus))) throw new Error("Verificación inválida.");
  for (const key of ["sourceDate", "sourceNote"]) if (item[key] !== undefined && typeof item[key] !== "string") throw new Error("Procedencia inválida.");
  return item;
}
export function validateState(value: unknown, documentId: string): void {
  const state = requireRecord(value, "estado");
  if (!Array.isArray(state.systems) || !Array.isArray(state.connections) || !Array.isArray(state.notes)) throw new Error("Colecciones del ecomapa inválidas.");
  const center = entity(state.center, documentId);
  strings(center, ["label", "description", "notes"]);
  if (!representations.includes(String(center.representation))) throw new Error("Representación inválida.");
  const ids = new Set<unknown>([center.id]);
  const systems = new Set<unknown>();
  const connections = new Set<unknown>();
  const add = (item: Record<string, unknown>) => {
    if (ids.has(item.id)) throw new Error("Identificador duplicado.");
    ids.add(item.id);
  };
  for (const raw of state.systems) {
    const item = entity(raw, documentId);
    strings(item, ["label", "categoryId", "description", "notes"]);
    if (!["small", "medium", "large"].includes(String(item.size)) || !Number.isSafeInteger(item.orderIndex) || Number(item.orderIndex) < 0) throw new Error("Sistema inválido.");
    if (item.position !== undefined) {
      const pos = requireRecord(item.position, "posición");
      if (typeof pos.x !== "number" || !Number.isFinite(pos.x) || typeof pos.y !== "number" || !Number.isFinite(pos.y)) throw new Error("Posición inválida.");
    }
    add(item); systems.add(item.id);
  }
  const nodes = new Set([center.id, ...systems]);
  for (const raw of state.connections) {
    const item = entity(raw, documentId);
    strings(item, ["label", "notes", "sourceNodeId", "targetNodeId"]);
    if (!nodes.has(item.sourceNodeId) || !nodes.has(item.targetNodeId) || item.sourceNodeId === item.targetNodeId || !relationships.includes(String(item.relationshipType)) || !flows.includes(String(item.energyFlow))) throw new Error("Vínculo inválido.");
    add(item); connections.add(item.id);
  }
  for (const raw of state.notes) {
    const item = entity(raw, documentId);
    strings(item, ["content", "targetId"]);
    const validTarget = item.targetKind === "ecomap" ? item.targetId === documentId :
      item.targetKind === "center" ? item.targetId === center.id :
      item.targetKind === "system" ? systems.has(item.targetId) :
      item.targetKind === "connection" ? connections.has(item.targetId) : false;
    if (!validTarget) throw new Error("Referencia de nota inválida.");
    add(item);
  }
}
export function parseEcomap(value: unknown): Ecomap {
  const item = entity(value);
  strings(item, ["workspaceId", "title", "appVersion"]);
  if (!item.workspaceId || !Number.isInteger(item.schemaVersion) || Number(item.schemaVersion) < 1 || Number(item.schemaVersion) > TRAMA_SCHEMA_VERSION) throw new Error("Versión de ecomapa incompatible.");
  validateState(item, String(item.id));
  return item as unknown as Ecomap;
}
export function parseSnapshot(value: unknown): Snapshot {
  const item = entity(value);
  strings(item, ["ecomapId", "snapshotAt", "name", "reason"]);
  validateState(item.state, String(item.ecomapId));
  return item as unknown as Snapshot;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
