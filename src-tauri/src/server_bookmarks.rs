//! Connection destinations stored separately from the credential vault.
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

const MAX_BOOKMARKS: usize = 100;
const MAX_FILE: u64 = 512 * 1024;
const READ_ERROR: &str = "Could not load server bookmarks.";
const WRITE_ERROR: &str = "Could not save changes to server bookmarks.";

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct ServerBookmark {
    id: String,
    name: String,
    host: String,
    port: u16,
    username: String,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum BookmarkChange {
    Save { bookmark: ServerBookmark },
    Delete { id: String },
}

impl ServerBookmark {
    fn validate(&mut self) -> Result<(), String> {
        validate_id(&self.id)?;
        for (value, max_bytes) in [
            (&mut self.name, 100),
            (&mut self.host, 1024),
            (&mut self.username, 256),
        ] {
            let text = value.trim();
            if text.is_empty() || text.len() > max_bytes || text.chars().any(char::is_control) {
                return Err("Enter a valid name, host, and username.".into());
            }
            *value = text.to_owned();
        }
        if self.port == 0 {
            return Err("Enter a port from 1 to 65535.".into());
        }
        Ok(())
    }
}

fn validate_id(id: &str) -> Result<(), String> {
    crate::key_store::validate_id(id).map_err(|_| "Invalid server bookmark identifier.".into())
}

pub(crate) struct BookmarkStore {
    path: PathBuf,
    mutation: Mutex<()>,
}

impl BookmarkStore {
    pub(crate) fn new(path: PathBuf) -> Self {
        Self {
            path,
            mutation: Mutex::new(()),
        }
    }

    fn list(&self) -> Result<Vec<ServerBookmark>, String> {
        let file = match File::open(&self.path) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err(READ_ERROR.into()),
        };
        let mut bytes = Vec::new();
        file.take(MAX_FILE + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| READ_ERROR)?;
        if bytes.len() as u64 > MAX_FILE {
            return Err(READ_ERROR.into());
        }
        serde_json::from_slice(&bytes).map_err(|_| READ_ERROR.into())
    }

    fn update(&self, change: BookmarkChange) -> Result<Vec<ServerBookmark>, String> {
        let _mutation = self.mutation.lock().map_err(|_| WRITE_ERROR)?;
        let mut bookmarks = self.list()?;
        match change {
            BookmarkChange::Save { mut bookmark } => {
                bookmark.validate()?;
                if let Some(existing) = bookmarks.iter_mut().find(|entry| entry.id == bookmark.id) {
                    *existing = bookmark;
                } else if bookmarks.len() < MAX_BOOKMARKS {
                    bookmarks.push(bookmark);
                } else {
                    return Err("Delete a bookmark before adding another.".into());
                }
            }
            BookmarkChange::Delete { id } => {
                validate_id(&id)?;
                bookmarks.retain(|bookmark| bookmark.id != id);
            }
        }
        self.write(&bookmarks).map_err(|_| WRITE_ERROR)?;
        Ok(bookmarks)
    }

    fn write(&self, bookmarks: &[ServerBookmark]) -> std::io::Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let temporary = self
            .path
            .with_extension(format!("{}.tmp", std::process::id()));
        let mut options = OpenOptions::new();
        options.create(true).truncate(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary)?;
        file.write_all(&serde_json::to_vec(bookmarks)?)?;
        file.sync_all()?;
        drop(file);
        fs::rename(temporary, &self.path)
    }
}

#[tauri::command]
pub(crate) async fn server_bookmarks(
    store: tauri::State<'_, Arc<BookmarkStore>>,
) -> Result<Vec<ServerBookmark>, String> {
    let store = Arc::clone(store.inner());
    tauri::async_runtime::spawn_blocking(move || store.list())
        .await
        .map_err(|_| READ_ERROR)?
}

#[tauri::command]
pub(crate) async fn server_bookmarks_update(
    change: BookmarkChange,
    store: tauri::State<'_, Arc<BookmarkStore>>,
) -> Result<Vec<ServerBookmark>, String> {
    let store = Arc::clone(store.inner());
    tauri::async_runtime::spawn_blocking(move || store.update(change))
        .await
        .map_err(|_| WRITE_ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bookmark_request_rejects_credential_fields() {
        let mut bookmark = serde_json::json!({
            "id": "d4af82a9-e0b6-4c54-a49e-4f65aeceed80",
            "name": "Office",
            "host": "office.example",
            "port": 2222,
            "username": "tester",
        });
        assert!(serde_json::from_value::<ServerBookmark>(bookmark.clone()).is_ok());
        for field in ["password", "privateKey", "passphrase"] {
            bookmark[field] = "synthetic-example".into();
            assert!(serde_json::from_value::<ServerBookmark>(bookmark.clone()).is_err());
            bookmark.as_object_mut().unwrap().remove(field);
        }
    }

    #[test]
    fn committed_bookmarks_can_be_loaded_by_a_fresh_store() {
        let mut random = [0u8; 8];
        getrandom::fill(&mut random).unwrap();
        let directory = std::env::temp_dir().join(format!(
            "shitty-bookmarks-{:016x}",
            u64::from_ne_bytes(random)
        ));
        let path = directory.join("server-bookmarks.json");
        let id = "d4af82a9-e0b6-4c54-a49e-4f65aeceed80".to_owned();
        let store = BookmarkStore::new(path.clone());
        let saved = store
            .update(BookmarkChange::Save {
                bookmark: ServerBookmark {
                    id: id.clone(),
                    name: "Office".into(),
                    host: "office.example".into(),
                    port: 2222,
                    username: "tester".into(),
                },
            })
            .unwrap();
        let reopened = BookmarkStore::new(path.clone());
        assert_eq!(reopened.list().unwrap(), saved);
        reopened.update(BookmarkChange::Delete { id }).unwrap();
        assert!(BookmarkStore::new(path).list().unwrap().is_empty());
        fs::remove_dir_all(directory).unwrap();
    }
}
