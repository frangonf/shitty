//! Read-only project queries on the already authenticated SSH connection.
use crate::ssh::{manager::SessionManager, session::ConnectedHost};
use russh::ChannelMsg;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const LIMIT: usize = 512 * 1024;
const INVALID: &str = "Invalid Potty response.";
const UNAVAILABLE: &str = "Cannot read Potty. Check the project and the remote CLI.";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    id: String,
    name: String,
    exit_code: Option<u8>,
    signal: Option<u8>,
    #[serde(default)]
    captured: bool,
    ended: Option<u64>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transcript {
    text: String,
    truncated: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResultRecord {
    id: String,
    transcript: Option<Transcript>,
}

fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_digit() || (b'a'..=b'f').contains(&c)
            }
        })
}

fn command(project: &str, id: Option<&str>) -> Result<String, String> {
    if project.len() > 1024
        || !project.starts_with('/')
        || !project
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"/ ._-".contains(&c))
    {
        return Err(
            "Use an absolute project path with letters, digits, spaces, /, _, - or dots.".into(),
        );
    }
    let request = match id {
        None => "jobs".to_owned(),
        Some(id) if valid_id(id) => format!("result {id}"),
        _ => return Err("Invalid Potty job ID.".into()),
    };
    Ok(format!("exec potty {request} --json --project '{project}'"))
}

async fn read(host: &ConnectedHost, project: &str, id: Option<&str>) -> Result<Vec<u8>, String> {
    let cmd = command(project, id)?;
    tokio::time::timeout(Duration::from_secs(20), async {
        let mut channel = host.channel().await?;
        channel.exec(true, cmd).await.map_err(|_| UNAVAILABLE)?;
        let mut bytes = Vec::new();
        let mut total = 0;
        let mut success = false;
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Data { data }) => {
                    total += data.len();
                    if total > LIMIT {
                        return Err(INVALID.into());
                    }
                    bytes.extend_from_slice(&data);
                }
                Some(ChannelMsg::ExtendedData { data, .. }) => {
                    total += data.len();
                    if total > LIMIT {
                        return Err(INVALID.into());
                    }
                }
                Some(ChannelMsg::ExitStatus { exit_status: 0 }) if !success => success = true,
                Some(
                    ChannelMsg::Failure
                    | ChannelMsg::ExitStatus { .. }
                    | ChannelMsg::ExitSignal { .. },
                ) => return Err(UNAVAILABLE.into()),
                Some(ChannelMsg::Close) | None => break,
                _ => {}
            }
        }
        if !success {
            return Err(UNAVAILABLE.into());
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| "Potty request timed out.")?
}

fn jobs(bytes: &[u8]) -> Result<Vec<Job>, String> {
    let jobs: Vec<Job> = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    let mut ids = std::collections::HashSet::new();
    if jobs.len() > 36
        || jobs.iter().any(|j| {
            !valid_id(&j.id)
                || !ids.insert(&j.id)
                || j.name.trim().is_empty()
                || j.name.encode_utf16().count() > 64
                || j.name.chars().any(char::is_control)
                || (j.ended.is_none()
                    && (j.exit_code.is_some() || j.captured || j.signal.is_some()))
        })
    {
        return Err(INVALID.into());
    }
    Ok(jobs)
}

fn result(bytes: &[u8], id: &str) -> Result<ResultRecord, String> {
    let row: ResultRecord = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    if row.id != id
        || row.transcript.as_ref().is_some_and(|t| {
            t.text.encode_utf16().count() > 65536
                || t.text
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
        })
    {
        return Err(INVALID.into());
    }
    Ok(row)
}

#[tauri::command]
pub async fn potty_jobs(
    session_id: u64,
    project: String,
    manager: tauri::State<'_, SessionManager>,
) -> Result<Vec<Job>, String> {
    let host = manager.connected(session_id).await?;
    let bytes = read(host.get().ok_or("Connection ended.")?, &project, None).await?;
    jobs(&bytes)
}

#[tauri::command]
pub async fn potty_result(
    session_id: u64,
    project: String,
    id: String,
    manager: tauri::State<'_, SessionManager>,
) -> Result<ResultRecord, String> {
    let host = manager.connected(session_id).await?;
    let bytes = read(host.get().ok_or("Connection ended.")?, &project, Some(&id)).await?;
    result(&bytes, &id)
}

#[cfg(test)]
pub(crate) async fn exercise(host: &ConnectedHost) {
    let list = jobs(&read(host, "/demo project", None).await.unwrap()).unwrap();
    assert_eq!(list[0].exit_code, Some(7));
    let id = &list[0].id;
    let bytes = read(host, "/demo project", Some(id)).await.unwrap();
    assert_eq!(
        result(&bytes, id).unwrap().transcript.unwrap().text,
        "line one\nline two"
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "45eda644-7391-4100-bab4-160e94ba55ce";
    #[test]
    fn only_fixed_queries_and_literal_paths() {
        for path in ["", "relative", "/tmp/'", "/tmp\n", "/tmp/$USER", "/x; echo"] {
            assert!(command(path, None).is_err());
        }
        assert!(command("/demo", Some("not a uuid")).is_err());
        assert_eq!(
            command("/demo", Some(ID)).unwrap(),
            format!("exec potty result {ID} --json --project '/demo'")
        );
    }
    #[test]
    fn reject_foreign_duplicate_or_non_linear_results() {
        let item = serde_json::json!({"id":ID,"name":"check","exitCode":0,"ended":1});
        assert!(jobs(&serde_json::to_vec(&[&item, &item]).unwrap()).is_err());
        let record = |text: &str| {
            serde_json::to_vec(
                &serde_json::json!({"id":ID,"transcript":{"text":text,"truncated":false}}),
            )
            .unwrap()
        };
        assert!(result(&record("text"), "other").is_err());
        assert!(result(&record("a\x1b[2J"), ID).is_err());
        assert!(result(&record(&"💡".repeat(32769)), ID).is_err());
    }
}
