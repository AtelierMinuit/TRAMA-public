import { invoke } from "@tauri-apps/api/core";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function pickTramaFile(): Promise<Uint8Array | null> {
  const value = await invoke<unknown>("pick_trama_file");
  if (value === null) return null;
  if (!Array.isArray(value) || value.some(item => !Number.isInteger(item) || item < 0 || item > 255)) {
    throw new Error("La aplicación recibió un archivo inválido desde el selector nativo.");
  }
  return new Uint8Array(value);
}

export async function saveExportFile(filename: string, extension: "trama" | "svg" | "png" | "pdf", bytes: Uint8Array): Promise<string | null> {
  return invoke<string | null>("save_export_file", { filename, extension, data: Array.from(bytes) });
}
