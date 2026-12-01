// All document projections, snapshots and audit rows are committed on one SQLx connection.
use serde_json::Value;
use sqlx::SqlitePool;
use tauri::State;
use tauri_plugin_sql::DbInstances;

#[tauri::command]
pub async fn persist_bundle(
    db_instances: State<'_, DbInstances>,
    document: Option<Value>,
    snapshots: Vec<Value>,
    create_only: bool,
) -> Result<(), String> {
    let pool = crate::workspace::pool(&db_instances).await?;
    save_bundle(&pool, document, snapshots, create_only)
        .await
        .map_err(|_| "No se pudo confirmar la transacción de almacenamiento.".into())
}

pub(crate) async fn save_bundle(
    pool: &SqlitePool,
    document: Option<Value>,
    snapshots: Vec<Value>,
    create_only: bool,
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    save_bundle_in_tx(&mut tx, document, snapshots, create_only).await?;
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn save_bundle_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    document: Option<Value>,
    snapshots: Vec<Value>,
    create_only: bool,
) -> Result<(), sqlx::Error> {
    let bundle_id = document
        .as_ref()
        .and_then(|doc| doc["id"].as_str())
        .map(str::to_owned);
    if let Some(ref doc) = document {
        let id = bundle_id
            .as_deref()
            .ok_or_else(|| sqlx::Error::Protocol("Missing document ID".into()))?;
        if id.is_empty() || doc["center"]["ecomapId"].as_str() != Some(id) {
            return Err(sqlx::Error::Protocol("Invalid center reference".into()));
        }
        for key in ["systems", "connections", "notes"] {
            let entries = doc[key]
                .as_array()
                .ok_or_else(|| sqlx::Error::Protocol("Invalid collection".into()))?;
            if entries
                .iter()
                .any(|entry| entry["ecomapId"].as_str() != Some(id))
            {
                return Err(sqlx::Error::Protocol("Invalid document reference".into()));
            }
        }
        if snapshots
            .iter()
            .any(|snapshot| snapshot["ecomapId"].as_str() != Some(id))
        {
            return Err(sqlx::Error::Protocol("Invalid snapshot reference".into()));
        }
    }
    if let Some(doc) = document {
        let json = doc.to_string();
        let id = doc["id"]
            .as_str()
            .ok_or_else(|| sqlx::Error::Protocol("Missing document ID".into()))?;
        let existing: Option<String> =
            sqlx::query_scalar("SELECT workspace_id FROM ecomaps WHERE id = ?")
                .bind(id)
                .fetch_optional(&mut **tx)
                .await?;
        if let Some(workspace) = existing {
            if create_only || doc["workspaceId"].as_str() != Some(workspace.as_str()) {
                return Err(sqlx::Error::Protocol("Document ID conflict".into()));
            }
        }
        sqlx::query("INSERT INTO ecomaps (id,workspace_id,title,schema_version,app_version,document_json,created_at,updated_at)
            SELECT json_extract(?1,'$.id'),json_extract(?1,'$.workspaceId'),json_extract(?1,'$.title'),json_extract(?1,'$.schemaVersion'),json_extract(?1,'$.appVersion'),?1,json_extract(?1,'$.createdAt'),json_extract(?1,'$.updatedAt')
            ON CONFLICT(id) DO UPDATE SET title=excluded.title,schema_version=excluded.schema_version,app_version=excluded.app_version,document_json=excluded.document_json,updated_at=excluded.updated_at")
            .bind(&json).execute(&mut **tx).await?;
        for statement in [
            "DELETE FROM connections WHERE ecomap_id = ?",
            "DELETE FROM notes WHERE ecomap_id = ?",
            "DELETE FROM system_nodes WHERE ecomap_id = ?",
            "DELETE FROM centers WHERE ecomap_id = ?",
        ] {
            sqlx::query(statement).bind(id).execute(&mut **tx).await?;
        }
        // JSON paths are fixed; all user content remains bound data, never executable SQL.
        for statement in [
            "INSERT INTO centers (id,ecomap_id,label,representation,description,notes,source_type,source_date,source_note,verification_status,created_at,updated_at)
             SELECT json_extract(?1,'$.center.id'),json_extract(?1,'$.center.ecomapId'),json_extract(?1,'$.center.label'),json_extract(?1,'$.center.representation'),json_extract(?1,'$.center.description'),json_extract(?1,'$.center.notes'),json_extract(?1,'$.center.sourceType'),json_extract(?1,'$.center.sourceDate'),json_extract(?1,'$.center.sourceNote'),json_extract(?1,'$.center.verificationStatus'),json_extract(?1,'$.center.createdAt'),json_extract(?1,'$.center.updatedAt')",
            "INSERT INTO system_nodes (id,ecomap_id,label,category_id,description,size,notes,order_index,position_json,source_type,source_date,source_note,verification_status,created_at,updated_at)
             SELECT json_extract(value,'$.id'),json_extract(value,'$.ecomapId'),json_extract(value,'$.label'),json_extract(value,'$.categoryId'),json_extract(value,'$.description'),json_extract(value,'$.size'),json_extract(value,'$.notes'),json_extract(value,'$.orderIndex'),json_extract(value,'$.position'),json_extract(value,'$.sourceType'),json_extract(value,'$.sourceDate'),json_extract(value,'$.sourceNote'),json_extract(value,'$.verificationStatus'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(?1,'$.systems')",
            "INSERT INTO connections (id,ecomap_id,source_node_id,target_node_id,relationship_type,energy_flow,label,notes,source_type,source_date,source_note,verification_status,created_at,updated_at)
             SELECT json_extract(value,'$.id'),json_extract(value,'$.ecomapId'),json_extract(value,'$.sourceNodeId'),json_extract(value,'$.targetNodeId'),json_extract(value,'$.relationshipType'),json_extract(value,'$.energyFlow'),json_extract(value,'$.label'),json_extract(value,'$.notes'),json_extract(value,'$.sourceType'),json_extract(value,'$.sourceDate'),json_extract(value,'$.sourceNote'),json_extract(value,'$.verificationStatus'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(?1,'$.connections')",
            "INSERT INTO notes (id,ecomap_id,target_kind,target_id,content,created_at,updated_at)
             SELECT json_extract(value,'$.id'),json_extract(value,'$.ecomapId'),json_extract(value,'$.targetKind'),json_extract(value,'$.targetId'),json_extract(value,'$.content'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(?1,'$.notes')",
            "INSERT INTO audit_events (id,workspace_id,ecomap_id,event_type,target_id,payload_json,created_at,updated_at)
             SELECT lower(hex(randomblob(16))),json_extract(?1,'$.workspaceId'),json_extract(?1,'$.id'),'document_saved',json_extract(?1,'$.id'),json_object('systemCount',json_array_length(?1,'$.systems'),'connectionCount',json_array_length(?1,'$.connections')),json_extract(?1,'$.updatedAt'),json_extract(?1,'$.updatedAt')",
        ] {
            sqlx::query(statement).bind(&json).execute(&mut **tx).await?;
        }
    }
    for snapshot in snapshots {
        let parent = snapshot["ecomapId"]
            .as_str()
            .ok_or_else(|| sqlx::Error::Protocol("Missing snapshot document".into()))?;
        let exists: i64 = sqlx::query_scalar("SELECT count(*) FROM ecomaps WHERE id = ?")
            .bind(parent)
            .fetch_one(&mut **tx)
            .await?;
        if exists != 1 {
            return Err(sqlx::Error::Protocol("Unknown snapshot document".into()));
        }
        let json = snapshot.to_string();
        sqlx::query("INSERT INTO snapshots (id,ecomap_id,snapshot_at,name,reason,state_json,created_at,updated_at)
            SELECT json_extract(?1,'$.id'),json_extract(?1,'$.ecomapId'),json_extract(?1,'$.snapshotAt'),json_extract(?1,'$.name'),json_extract(?1,'$.reason'),json_extract(?1,'$.state'),json_extract(?1,'$.createdAt'),json_extract(?1,'$.updatedAt')")
            .bind(&json).execute(&mut **tx).await?;
        sqlx::query("INSERT INTO audit_events (id,workspace_id,ecomap_id,event_type,target_id,payload_json,created_at,updated_at)
            SELECT lower(hex(randomblob(16))),workspace_id,id,'snapshot_created',json_extract(?1,'$.id'),json_object('reason',json_extract(?1,'$.reason')),json_extract(?1,'$.createdAt'),json_extract(?1,'$.updatedAt') FROM ecomaps WHERE id=json_extract(?1,'$.ecomapId')")
            .bind(&json).execute(&mut **tx).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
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
        sqlx::query("INSERT INTO workspaces (id,name,created_at,updated_at) VALUES ('ws','Ficticio','2026-01-01','2026-01-01')")
            .execute(&pool).await.unwrap();
        pool
    }

    fn fixture(id: &str) -> Value {
        json!({
            "id":id,"workspaceId":"ws","title":"Ficticio","schemaVersion":1,"appVersion":"0.1.0",
            "createdAt":"2026-01-01","updatedAt":"2026-01-01",
            "center":{"id":format!("{id}-center"),"ecomapId":id,"label":"Demo","representation":"single_person","description":"","notes":"","createdAt":"2026-01-01","updatedAt":"2026-01-01"},
            "systems":[],"connections":[],"notes":[]
        })
    }

    fn snapshot(doc: &Value, id: &str) -> Value {
        json!({"id":id,"ecomapId":doc["id"],"snapshotAt":"2026-01-01","name":"Ficticio","reason":"","createdAt":"2026-01-01","updatedAt":"2026-01-01","state":{"center":doc["center"],"systems":[],"connections":[],"notes":[]}})
    }

    async fn count(pool: &SqlitePool, sql: &str) -> i64 {
        sqlx::query_scalar(sql).fetch_one(pool).await.unwrap()
    }

    #[test]
    fn persists_document_snapshot_and_audit() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            let doc = fixture("doc");
            save_bundle(
                &pool,
                Some(doc.clone()),
                vec![snapshot(&doc, "snapshot")],
                true,
            )
            .await
            .unwrap();
            assert_eq!(count(&pool, "SELECT count(*) FROM ecomaps").await, 1);
            assert_eq!(count(&pool, "SELECT count(*) FROM centers").await, 1);
            assert_eq!(count(&pool, "SELECT count(*) FROM snapshots").await, 1);
            assert_eq!(count(&pool, "SELECT count(*) FROM audit_events").await, 2);
            let stored: String = sqlx::query_scalar("SELECT document_json FROM ecomaps")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(serde_json::from_str::<Value>(&stored).unwrap(), doc);
        });
    }

    #[test]
    fn duplicate_snapshot_rolls_back_entire_import() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            let doc = fixture("doc");
            let snap = snapshot(&doc, "duplicate");
            assert!(
                save_bundle(&pool, Some(doc), vec![snap.clone(), snap], true)
                    .await
                    .is_err()
            );
            for sql in [
                "SELECT count(*) FROM ecomaps",
                "SELECT count(*) FROM centers",
                "SELECT count(*) FROM snapshots",
                "SELECT count(*) FROM audit_events",
            ] {
                assert_eq!(count(&pool, sql).await, 0);
            }
        });
    }

    #[test]
    fn duplicate_document_is_not_overwritten() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            let doc = fixture("doc");
            save_bundle(&pool, Some(doc.clone()), vec![], true)
                .await
                .unwrap();
            let mut changed = doc;
            changed["title"] = json!("replacement");
            assert!(save_bundle(&pool, Some(changed), vec![], true)
                .await
                .is_err());
            let title: String = sqlx::query_scalar("SELECT title FROM ecomaps")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(title, "Ficticio");
        });
    }

    #[test]
    fn failure_preserves_existing_document() {
        tauri::async_runtime::block_on(async {
            let pool = fixture_pool().await;
            let doc = fixture("doc");
            save_bundle(&pool, Some(doc.clone()), vec![], true)
                .await
                .unwrap();
            let mut changed = doc;
            changed["title"] = json!("replacement");
            changed["center"]["label"] = Value::Null;
            assert!(save_bundle(&pool, Some(changed), vec![], false)
                .await
                .is_err());
            let title: String = sqlx::query_scalar("SELECT title FROM ecomaps")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(title, "Ficticio");
            assert_eq!(count(&pool, "SELECT count(*) FROM centers").await, 1);
        });
    }
}
