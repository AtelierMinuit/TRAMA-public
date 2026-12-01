// Paths are selected inside the native command, never accepted from the webview.
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

const MAX_IMPORT_BYTES: usize = 20 * 1024 * 1024;
const MAX_EXPORT_BYTES: usize = 50 * 1024 * 1024;

fn extension_matches(path: &Path, extension: &str) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case(extension))
}

fn validate_name(name: &str, extension: &str) -> Result<(), String> {
    if !matches!(extension, "trama" | "svg" | "png" | "pdf")
        || name.is_empty()
        || name.len() > 240
        || name.starts_with('.')
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
        || !extension_matches(Path::new(name), extension)
    {
        return Err("Nombre o formato de exportación inválido.".into());
    }
    Ok(())
}

fn read_selected(path: &Path) -> Result<Vec<u8>, String> {
    if !path.is_absolute() || !extension_matches(path, "trama") {
        return Err("Selecciona un archivo .trama.".into());
    }
    let metadata = fs::symlink_metadata(path).map_err(|_| "No se pudo inspeccionar el archivo.")?;
    if !metadata.is_file() || metadata.len() > MAX_IMPORT_BYTES as u64 {
        return Err("Archivo inválido o superior al límite de 20 MiB.".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options
        .open(path)
        .map_err(|_| "No se pudo abrir el archivo.")?;
    if !file
        .metadata()
        .map_err(|_| "No se pudo inspeccionar el archivo abierto.")?
        .is_file()
    {
        return Err("El archivo seleccionado no es regular.".into());
    }
    let mut bytes = Vec::new();
    file.take((MAX_IMPORT_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "No se pudo leer el archivo.")?;
    if bytes.is_empty() || bytes.len() > MAX_IMPORT_BYTES {
        return Err("Archivo vacío o superior al límite de 20 MiB.".into());
    }
    Ok(bytes)
}

fn write_selected(path: &Path, extension: &str, data: &[u8]) -> Result<(), String> {
    if !path.is_absolute()
        || !extension_matches(path, extension)
        || data.is_empty()
        || data.len() > MAX_EXPORT_BYTES
    {
        return Err("Formato o tamaño de exportación inválido.".into());
    }
    match fs::symlink_metadata(path) {
        Ok(metadata) if !metadata.is_file() => {
            return Err("El destino no es un archivo regular.".into())
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("No se pudo inspeccionar el destino.".into()),
    }
    let parent = path.parent().ok_or("Destino inválido.")?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Reloj inválido.")?
        .as_nanos();
    let temporary: PathBuf =
        parent.join(format!(".trama-write-{}-{nonce}.tmp", std::process::id()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temporary)
        .map_err(|_| "No se pudo crear un archivo temporal exclusivo.")?;
    let result = file.write_all(data).and_then(|_| file.sync_all());
    drop(file);
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
        return Err("No se pudo completar la escritura temporal.".into());
    }
    if fs::rename(&temporary, path).is_err() {
        let _ = fs::remove_file(&temporary);
        return Err("No se pudo confirmar la escritura.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn pick_trama_file(app: AppHandle) -> Result<Option<Vec<u8>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app
            .dialog()
            .file()
            .set_title("Abrir ecomapa TRAMA")
            .add_filter("TRAMA", &["trama"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|_| "Ruta de selección inválida.")?;
        read_selected(&path).map(Some)
    })
    .await
    .map_err(|_| "No se pudo completar el selector de archivos.".to_string())?
}

#[tauri::command]
pub async fn save_export_file(
    app: AppHandle,
    filename: String,
    extension: String,
    data: Vec<u8>,
) -> Result<Option<String>, String> {
    validate_name(&filename, &extension)?;
    if data.is_empty() || data.len() > MAX_EXPORT_BYTES {
        return Err("Tamaño de exportación inválido.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app
            .dialog()
            .file()
            .set_title("Guardar exportación TRAMA")
            .set_file_name(filename)
            .add_filter(extension.to_uppercase(), &[extension.as_str()])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|_| "Ruta de selección inválida.")?;
        write_selected(&path, &extension, &data)?;
        Ok(path.file_name().and_then(|s| s.to_str()).map(str::to_owned))
    })
    .await
    .map_err(|_| "No se pudo completar el selector de archivos.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("trama-test-{}-{nonce}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn rejects_paths_in_suggested_name() {
        for name in [
            "../x.pdf",
            "/tmp/x.pdf",
            "C:\\x.pdf",
            "a/b.pdf",
            "x.trama",
            ".hidden.pdf",
        ] {
            assert!(validate_name(name, "pdf").is_err());
        }
        assert!(validate_name("Ecomapa.pdf", "pdf").is_ok());
    }

    #[test]
    fn bounded_read_and_write() {
        let fixture = Fixture::new();
        let path = fixture.0.join("example.trama");
        write_selected(&path, "trama", b"synthetic").unwrap();
        assert_eq!(read_selected(&path).unwrap(), b"synthetic");
        assert!(write_selected(&path, "pdf", b"invalid").is_err());
        assert_eq!(read_selected(&path).unwrap(), b"synthetic");
        let oversized = fixture.0.join("large.trama");
        File::create(&oversized)
            .unwrap()
            .set_len((MAX_IMPORT_BYTES + 1) as u64)
            .unwrap();
        assert!(read_selected(&oversized).is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symbolic_link_destinations() {
        let fixture = Fixture::new();
        let original = fixture.0.join("original.trama");
        let alias = fixture.0.join("alias.trama");
        fs::write(&original, b"original").unwrap();
        std::os::unix::fs::symlink(&original, &alias).unwrap();
        assert!(read_selected(&alias).is_err());
        assert!(write_selected(&alias, "trama", b"changed").is_err());
        assert_eq!(fs::read(original).unwrap(), b"original");
    }
}
