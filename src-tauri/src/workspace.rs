// The webview receives domain operations, never a SQL statement or database URL.
use crate::persistence::save_bundle_in_tx;
use serde_json::{json, Value};
use sqlx::{Sqlite, SqlitePool, Transaction};
use tauri::State;
use tauri_plugin_sql::{DbInstances, DbPool};

pub(crate) async fn pool(instances: &DbInstances) -> Result<SqlitePool, String> {
    let instances = instances.0.read().await;
    match instances.get("sqlite:trama.db") {
        Some(DbPool::Sqlite(pool)) => Ok(pool.clone()),
        None => Err("Almacenamiento no inicializado.".into()),
    }
}

fn invalid() -> sqlx::Error {
    sqlx::Error::Protocol("Invalid workspace data".into())
}
fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, sqlx::Error> {
    value[key].as_str().ok_or_else(invalid)
}

async fn rows(
    tx: &mut Transaction<'_, Sqlite>,
    sql: &str,
    workspace: &str,
) -> Result<Vec<Value>, sqlx::Error> {
    let strings: Vec<String> = sqlx::query_scalar(sql)
        .bind(workspace)
        .fetch_all(&mut **tx)
        .await?;
    strings
        .iter()
        .map(|s| serde_json::from_str(s).map_err(|_| invalid()))
        .collect()
}

async fn read_workspace(pool: &SqlitePool) -> Result<Option<Value>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let workspaces: Vec<String> = sqlx::query_scalar("SELECT json_object('id',id,'name',name,'description',description,'createdAt',created_at,'updatedAt',updated_at) FROM workspaces ORDER BY created_at LIMIT 2").fetch_all(&mut *tx).await?;
    if workspaces.is_empty() {
        // An orphaned legacy database must not be mistaken for a fresh installation.
        let count: i64 = sqlx::query_scalar("SELECT (SELECT count(*) FROM ecomaps)+(SELECT count(*) FROM categories)+(SELECT count(*) FROM templates)+(SELECT count(*) FROM snapshots)+(SELECT count(*) FROM centers)+(SELECT count(*) FROM system_nodes)+(SELECT count(*) FROM connections)+(SELECT count(*) FROM notes)+(SELECT count(*) FROM audit_events)").fetch_one(&mut *tx).await?;
        if count != 0 {
            return Err(invalid());
        }
        return Ok(None);
    }
    if workspaces.len() != 1 {
        return Err(invalid());
    }
    let workspace: Value = serde_json::from_str(&workspaces[0]).map_err(|_| invalid())?;
    let id = text(&workspace, "id")?;
    let categories = rows(&mut tx,"SELECT json_object('id',id,'workspaceId',workspace_id,'key',key,'label',label,'schematexCategory',schematex_category,'icon',icon,'visualStyle',visual_style,'accent',accent,'hidden',json(CASE WHEN hidden=1 THEN 'true' ELSE 'false' END),'orderIndex',order_index,'createdAt',created_at,'updatedAt',updated_at) FROM categories WHERE workspace_id=? ORDER BY order_index",id).await?;
    let ecomaps = rows(&mut tx,"SELECT json_object('rowId',id,'rowWorkspace',workspace_id,'document',json(document_json)) FROM ecomaps WHERE workspace_id=? ORDER BY updated_at DESC",id).await?
        .into_iter().map(|row| {
            let doc = &row["document"];
            if row["rowId"] != doc["id"] || row["rowWorkspace"] != doc["workspaceId"] { return Err(invalid()); }
            Ok(doc.clone())
        }).collect::<Result<Vec<_>,_>>()?;
    let templates = rows(&mut tx,"SELECT json_object('id',id,'workspaceId',workspace_id,'name',name,'description',description,'kind',kind,'state',json(state_json),'createdAt',created_at,'updatedAt',updated_at) FROM templates WHERE workspace_id=? ORDER BY created_at",id).await?;
    let snapshots = rows(&mut tx,"SELECT json_object('id',s.id,'ecomapId',s.ecomap_id,'snapshotAt',s.snapshot_at,'name',s.name,'reason',s.reason,'state',json(s.state_json),'createdAt',s.created_at,'updatedAt',s.updated_at) FROM snapshots s JOIN ecomaps e ON e.id=s.ecomap_id WHERE e.workspace_id=? ORDER BY s.snapshot_at DESC",id).await?;
    let violations: i64 = sqlx::query_scalar("SELECT count(*) FROM pragma_foreign_key_check")
        .fetch_one(&mut *tx)
        .await?;
    if violations != 0 {
        return Err(invalid());
    }
    tx.commit().await?;
    Ok(Some(
        json!({"workspace":workspace,"categories":categories,"ecomaps":ecomaps,"templates":templates,"snapshots":snapshots}),
    ))
}

async fn category(
    tx: &mut Transaction<'_, Sqlite>,
    value: &Value,
    workspace: &str,
) -> Result<(), sqlx::Error> {
    if text(value, "workspaceId")? != workspace
        || !value["hidden"].is_boolean()
        || !value["orderIndex"].is_u64()
    {
        return Err(invalid());
    }
    for key in [
        "id",
        "key",
        "label",
        "schematexCategory",
        "icon",
        "visualStyle",
        "accent",
        "createdAt",
        "updatedAt",
    ] {
        text(value, key)?;
    }
    let existing: Option<String> =
        sqlx::query_scalar("SELECT workspace_id FROM categories WHERE id=?")
            .bind(text(value, "id")?)
            .fetch_optional(&mut **tx)
            .await?;
    if existing.as_deref().is_some_and(|v| v != workspace) {
        return Err(invalid());
    }
    sqlx::query("INSERT INTO categories (id,workspace_id,key,label,schematex_category,icon,visual_style,accent,hidden,order_index,created_at,updated_at)
      SELECT json_extract(?1,'$.id'),json_extract(?1,'$.workspaceId'),json_extract(?1,'$.key'),json_extract(?1,'$.label'),json_extract(?1,'$.schematexCategory'),json_extract(?1,'$.icon'),json_extract(?1,'$.visualStyle'),json_extract(?1,'$.accent'),json_extract(?1,'$.hidden'),json_extract(?1,'$.orderIndex'),json_extract(?1,'$.createdAt'),json_extract(?1,'$.updatedAt')
      ON CONFLICT(id) DO UPDATE SET label=excluded.label,icon=excluded.icon,visual_style=excluded.visual_style,accent=excluded.accent,hidden=excluded.hidden,order_index=excluded.order_index,updated_at=excluded.updated_at")
      .bind(value.to_string()).execute(&mut **tx).await?;
    Ok(())
}
async fn template(
    tx: &mut Transaction<'_, Sqlite>,
    value: &Value,
    workspace: &str,
) -> Result<(), sqlx::Error> {
    if text(value, "workspaceId")? != workspace
        || !value["state"].is_object()
        || !matches!(text(value, "kind")?, "built_in" | "custom")
    {
        return Err(invalid());
    }
    for key in ["id", "name", "description", "createdAt", "updatedAt"] {
        text(value, key)?;
    }
    let existing: Option<String> =
        sqlx::query_scalar("SELECT workspace_id FROM templates WHERE id=?")
            .bind(text(value, "id")?)
            .fetch_optional(&mut **tx)
            .await?;
    if existing.as_deref().is_some_and(|v| v != workspace) {
        return Err(invalid());
    }
    sqlx::query("INSERT INTO templates (id,workspace_id,name,description,kind,state_json,created_at,updated_at)
      SELECT json_extract(?1,'$.id'),json_extract(?1,'$.workspaceId'),json_extract(?1,'$.name'),json_extract(?1,'$.description'),json_extract(?1,'$.kind'),json_extract(?1,'$.state'),json_extract(?1,'$.createdAt'),json_extract(?1,'$.updatedAt')
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,state_json=excluded.state_json,updated_at=excluded.updated_at")
      .bind(value.to_string()).execute(&mut **tx).await?;
    Ok(())
}
async fn seed(pool: &SqlitePool, state: Value) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    let existing:i64=sqlx::query_scalar("SELECT (SELECT count(*) FROM workspaces)+(SELECT count(*) FROM ecomaps)+(SELECT count(*) FROM categories)+(SELECT count(*) FROM templates)+(SELECT count(*) FROM snapshots)+(SELECT count(*) FROM centers)+(SELECT count(*) FROM system_nodes)+(SELECT count(*) FROM connections)+(SELECT count(*) FROM notes)+(SELECT count(*) FROM audit_events)").fetch_one(&mut *tx).await?;
    if existing != 0 {
        return Err(invalid());
    }
    let ws = &state["workspace"];
    let id = text(ws, "id")?;
    sqlx::query(
        "INSERT INTO workspaces (id,name,description,created_at,updated_at) VALUES (?,?,?,?,?)",
    )
    .bind(id)
    .bind(text(ws, "name")?)
    .bind(text(ws, "description")?)
    .bind(text(ws, "createdAt")?)
    .bind(text(ws, "updatedAt")?)
    .execute(&mut *tx)
    .await?;
    for v in state["categories"].as_array().ok_or_else(invalid)? {
        category(&mut tx, v, id).await?;
    }
    for v in state["templates"].as_array().ok_or_else(invalid)? {
        template(&mut tx, v, id).await?;
    }
    for v in state["ecomaps"].as_array().ok_or_else(invalid)? {
        if text(v, "workspaceId")? != id {
            return Err(invalid());
        }
        save_bundle_in_tx(&mut tx, Some(v.clone()), vec![], true).await?;
    }
    if !state["snapshots"].as_array().is_some_and(Vec::is_empty) {
        return Err(invalid());
    }
    tx.commit().await?;
    Ok(())
}
async fn current_workspace(tx: &mut Transaction<'_, Sqlite>) -> Result<String, sqlx::Error> {
    let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM workspaces LIMIT 2")
        .fetch_all(&mut **tx)
        .await?;
    if ids.len() != 1 {
        return Err(invalid());
    }
    Ok(ids[0].clone())
}

#[tauri::command]
pub async fn load_workspace(db_instances: State<'_, DbInstances>) -> Result<Option<Value>, String> {
    read_workspace(&pool(&db_instances).await?)
        .await
        .map_err(|_| {
            "No se pudo leer el almacenamiento. Se conservaron los datos originales.".into()
        })
}
#[tauri::command]
pub async fn initialize_workspace(
    db_instances: State<'_, DbInstances>,
    state: Value,
) -> Result<(), String> {
    seed(&pool(&db_instances).await?, state)
        .await
        .map_err(|_| "No se pudo inicializar el espacio local sin conflictos.".into())
}
#[tauri::command]
pub async fn save_categories(
    db_instances: State<'_, DbInstances>,
    categories: Vec<Value>,
) -> Result<(), String> {
    let pool = pool(&db_instances).await?;
    update_categories(&pool, categories)
        .await
        .map_err(|_| "No se pudieron guardar las categorías.".into())
}
async fn update_categories(pool: &SqlitePool, categories: Vec<Value>) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    let id = current_workspace(&mut tx).await?;
    for v in &categories {
        category(&mut tx, v, &id).await?;
    }
    tx.commit().await?;
    Ok(())
}
#[tauri::command]
pub async fn save_template(
    db_instances: State<'_, DbInstances>,
    value: Value,
) -> Result<(), String> {
    let pool = pool(&db_instances).await?;
    async {
        let mut tx = pool.begin().await?;
        let id = current_workspace(&mut tx).await?;
        template(&mut tx, &value, &id).await?;
        tx.commit().await
    }
    .await
    .map_err(|_: sqlx::Error| "No se pudo guardar la plantilla.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn fixture_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::raw_sql(include_str!("../migrations/001_initial.sql"))
            .execute(&pool)
            .await
            .unwrap();
        pool
    }
    fn fixture_category(id: &str, key: &str) -> Value {
        json!({"id":id,"workspaceId":"ws","key":key,"label":"Ficticio","schematexCategory":"other","icon":"x","visualStyle":"solid","accent":"#000000","hidden":false,"orderIndex":0,"createdAt":"2026-01-01","updatedAt":"2026-01-01"})
    }
    fn fixture_state() -> Value {
        json!({"workspace":{"id":"ws","name":"Ficticio","description":"","createdAt":"2026-01-01","updatedAt":"2026-01-01"},
            "categories":[fixture_category("cat","other")],"templates":[],"snapshots":[],
            "ecomaps":[{"id":"doc","workspaceId":"ws","title":"Ficticio","schemaVersion":1,"appVersion":"0.1.0","createdAt":"2026-01-01","updatedAt":"2026-01-01",
            "center":{"id":"center","ecomapId":"doc","label":"Demo","representation":"single_person","description":"","notes":"","createdAt":"2026-01-01","updatedAt":"2026-01-01"},
            "systems":[],"connections":[],"notes":[]}]})
    }
    #[test]
    fn seed_and_read_roundtrip() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            assert!(read_workspace(&pool).await.unwrap().is_none());
            let initial = fixture_state();
            seed(&pool, initial.clone()).await.unwrap();
            assert_eq!(read_workspace(&pool).await.unwrap(), Some(initial.clone()));
            assert!(seed(&pool, initial.clone()).await.is_err());
            assert_eq!(read_workspace(&pool).await.unwrap(), Some(initial));
        });
    }
    #[test]
    fn seed_failure_rolls_back_workspace_and_categories() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            let mut initial = fixture_state();
            initial["ecomaps"][0]["center"]["label"] = Value::Null;
            assert!(seed(&pool, initial).await.is_err());
            assert!(read_workspace(&pool).await.unwrap().is_none());
        });
    }
    #[test]
    fn corrupt_document_is_not_replaced() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            seed(&pool, fixture_state()).await.unwrap();
            sqlx::query("UPDATE ecomaps SET document_json='invalid JSON' WHERE id='doc'")
                .execute(&pool)
                .await
                .unwrap();
            assert!(read_workspace(&pool).await.is_err());
            let raw: String =
                sqlx::query_scalar("SELECT document_json FROM ecomaps WHERE id='doc'")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert_eq!(raw, "invalid JSON");
        });
    }
    #[test]
    fn category_failure_rolls_back_earlier_changes() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            let initial = fixture_state();
            seed(&pool, initial.clone()).await.unwrap();
            let mut changed = fixture_category("cat", "other");
            changed["label"] = json!("Modified");
            let duplicate_key = fixture_category("different", "other");
            assert!(update_categories(&pool, vec![changed, duplicate_key])
                .await
                .is_err());
            assert_eq!(read_workspace(&pool).await.unwrap(), Some(initial));
        });
    }
    #[test]
    fn rejects_multiple_workspaces_instead_of_hiding_records() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            seed(&pool, fixture_state()).await.unwrap();
            sqlx::query("INSERT INTO workspaces(id,name,created_at,updated_at) VALUES('other','Other','a','a')").execute(&pool).await.unwrap();
            assert!(read_workspace(&pool).await.is_err());
        });
    }
    #[test]
    fn committed_state_survives_disk_reopen_and_uncommitted_transaction_does_not() {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        use std::time::{SystemTime, UNIX_EPOCH};
        struct TempDir(std::path::PathBuf);
        impl Drop for TempDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = TempDir(
            std::env::temp_dir().join(format!("trama-recovery-{}-{nonce}", std::process::id())),
        );
        std::fs::create_dir(&dir.0).unwrap();
        let file = dir.0.join("synthetic.db");
        tauri::async_runtime::block_on(async {
            let options = SqliteConnectOptions::new()
                .filename(&file)
                .create_if_missing(true)
                .foreign_keys(true);
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options.clone())
                .await
                .unwrap();
            sqlx::raw_sql(include_str!("../migrations/001_initial.sql"))
                .execute(&pool)
                .await
                .unwrap();
            let initial = fixture_state();
            seed(&pool, initial.clone()).await.unwrap();
            {
                let mut tx = pool.begin().await.unwrap();
                sqlx::query("UPDATE ecomaps SET document_json='uncommitted' WHERE id='doc'")
                    .execute(&mut *tx)
                    .await
                    .unwrap();
                // Simulate abandonment of an uncommitted transaction.
            }
            pool.close().await;
            let reopened = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options)
                .await
                .unwrap();
            assert_eq!(read_workspace(&reopened).await.unwrap(), Some(initial));
            let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
                .fetch_one(&reopened)
                .await
                .unwrap();
            assert_eq!(integrity, "ok");
            reopened.close().await;
        });
    }
}
