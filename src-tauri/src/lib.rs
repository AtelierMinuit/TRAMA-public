mod workspace;
mod persistence;
mod file_access;
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::Emitter;
use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![Migration {
        version: 1,
        description: "initial_schema",
        sql: include_str!("../migrations/001_initial.sql"),
        kind: MigrationKind::Up,
    }];

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:trama.db", migrations)
                .build(),
        )
        .menu(|app| {
            let new_item = MenuItemBuilder::with_id("new", "Nuevo ecomapa")
                .accelerator("CmdOrCtrl+N")
                .build(app)?;
            let open_item = MenuItemBuilder::with_id("open", "Abrir ecomapa…")
                .accelerator("CmdOrCtrl+O")
                .build(app)?;
            let save_item = MenuItemBuilder::with_id("save", "Guardar")
                .accelerator("CmdOrCtrl+S")
                .build(app)?;
            let save_as_item = MenuItemBuilder::with_id("save-as", "Guardar como .trama…")
                .accelerator("CmdOrCtrl+Shift+S")
                .build(app)?;
            let export_item = MenuItemBuilder::with_id("export", "Exportar…")
                .build(app)?;
            let close_item = MenuItemBuilder::with_id("close", "Cerrar ecomapa")
                .accelerator("CmdOrCtrl+W")
                .build(app)?;
            let undo_item = MenuItemBuilder::with_id("undo", "Deshacer")
                .accelerator("CmdOrCtrl+Z")
                .build(app)?;
            let redo_item = MenuItemBuilder::with_id("redo", "Rehacer")
                .accelerator("CmdOrCtrl+Shift+Z")
                .build(app)?;
            let settings_item = MenuItemBuilder::with_id("settings", "Privacidad y preferencias…")
                .build(app)?;
            let about_item = MenuItemBuilder::with_id("about", "Acerca de TRAMA")
                .build(app)?;
            let separator_file = PredefinedMenuItem::separator(app)?;
            let separator_app = PredefinedMenuItem::separator(app)?;

            let app_menu = SubmenuBuilder::new(app, "TRAMA")
                .items(&[&about_item, &separator_app, &settings_item])
                .build()?;
            let file_menu = SubmenuBuilder::new(app, "Archivo")
                .items(&[&new_item, &open_item, &separator_file, &save_item, &save_as_item, &export_item, &close_item])
                .build()?;
            let edit_menu = SubmenuBuilder::new(app, "Edición")
                .items(&[&undo_item, &redo_item])
                .build()?;
            MenuBuilder::new(app)
                .items(&[&app_menu, &file_menu, &edit_menu])
                .build()
        })
        .on_menu_event(|app, event| {
            let action = match event.id().as_ref() {
                "new" => "new",
                "open" => "open",
                "save" => "save",
                "save-as" => "save-as",
                "export" => "export",
                "close" => "close",
                "undo" => "undo",
                "redo" => "redo",
                "settings" => "settings",
                "about" => "about",
                _ => return,
            };
            let _ = app.emit("trama://menu", action);
        })
        .invoke_handler(tauri::generate_handler![file_access::pick_trama_file, file_access::save_export_file, persistence::persist_bundle, workspace::load_workspace, workspace::initialize_workspace, workspace::save_categories, workspace::save_template])
        .run(tauri::generate_context!())
        .expect("error while running TRAMA");
}
