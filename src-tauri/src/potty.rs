//! Read-only project queries on the already authenticated SSH connection.
use crate::ssh::{manager::SessionManager, session::ConnectedHost};
use russh::ChannelMsg;
use serde::{Deserialize, Deserializer, Serialize};
use std::time::Duration;

const RESPONSE_BYTES: usize = 512 * 1024;
const MAX_RUNNING: usize = 8;
const MAX_HISTORY: usize = 32;
const NAME_UTF16: usize = 64;
const TRANSCRIPT_UTF16: usize = 65_536;
const INVALID: &str = "Invalid Potty response.";
const UNAVAILABLE: &str = "Cannot read Potty. Check the project and the remote CLI.";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    id: String,
    name: String,
    #[serde(skip_serializing)]
    started: u64,
    #[serde(default, deserialize_with = "present")]
    exit_code: Option<u8>,
    #[serde(default, deserialize_with = "present")]
    signal: Option<u8>,
    #[serde(default)]
    captured: bool,
    #[serde(default, deserialize_with = "present")]
    ended: Option<u64>,
}

// The CLI omits numbers that don't apply. An explicit null is not a number.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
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
    // Eviction returns an explicit null. A missing field is an incomplete reply.
    #[serde(deserialize_with = "Option::deserialize")]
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
                    if total > RESPONSE_BYTES {
                        return Err(INVALID.into());
                    }
                    bytes.extend_from_slice(&data);
                }
                Some(ChannelMsg::ExtendedData { data, .. }) => {
                    total += data.len();
                    if total > RESPONSE_BYTES {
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
    // Keep CLI timestamps within the range of the viewer's JavaScript Date.
    const MAX_DATE_MS: u64 = 8_640_000_000_000_000;
    let jobs: Vec<Job> = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    let running = jobs.iter().filter(|j| j.ended.is_none()).count();
    if running > MAX_RUNNING || jobs.len() - running > MAX_HISTORY {
        return Err(INVALID.into());
    }
    let mut ids = std::collections::HashSet::new();
    for job in &jobs {
        let valid_state = match job.ended {
            Some(end) => end <= MAX_DATE_MS && job.exit_code.is_some(),
            None => job.exit_code.is_none() && !job.captured && job.signal.is_none(),
        };
        if !valid_state
            || job.started > MAX_DATE_MS
            || !valid_id(&job.id)
            || !ids.insert(&job.id)
            || job.name.trim().is_empty()
            || job.name.encode_utf16().count() > NAME_UTF16
            || job.name.chars().any(char::is_control)
        {
            return Err(INVALID.into());
        }
    }
    Ok(jobs)
}

fn result(bytes: &[u8], id: &str) -> Result<ResultRecord, String> {
    let row: ResultRecord = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    if row.id != id
        || row.transcript.as_ref().is_some_and(|t| {
            t.text.encode_utf16().count() > TRANSCRIPT_UTF16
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
    use serde_json::{Value, json, to_vec};

    const ID: &str = "45eda644-7391-4100-bab4-160e94ba55ce";

    fn contract() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/potty/cli-v1.json")).unwrap()
    }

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
    fn reads_cli_v1_examples_and_only_forwards_job_summary_fields() {
        let fixture = contract();
        assert_eq!(fixture["version"], 1);
        assert_eq!(
            fixture["limits"],
            json!({
                "running": MAX_RUNNING,
                "history": MAX_HISTORY,
                "jobs": MAX_RUNNING + MAX_HISTORY,
                "nameUtf16": NAME_UTF16,
                "transcriptUtf16": TRANSCRIPT_UTF16,
                "responseBytes": RESPONSE_BYTES,
            })
        );
        let examples = &fixture["examples"];
        let list = jobs(&to_vec(&examples["jobs"]).unwrap()).unwrap();
        assert_eq!(list.len(), 4);
        assert_eq!(
            serde_json::to_value(&list[0]).unwrap(),
            json!({
                "id": examples["jobs"][0]["id"],
                "name": "check",
                "ended": null,
                "exitCode": null,
                "signal": null,
                "captured": false,
            })
        );
        assert_eq!(list[1].exit_code, Some(7));
        assert!(list[1].captured);
        assert_eq!(list[2].signal, Some(15));
        for row in examples["results"].as_array().unwrap() {
            let id = row["id"].as_str().unwrap();
            let parsed = result(&to_vec(row).unwrap(), id).unwrap();
            assert_eq!(serde_json::to_value(parsed).unwrap(), *row);
        }
    }

    #[test]
    fn limits_running_and_completed_jobs_independently() {
        let fixture = contract();
        let examples = &fixture["examples"]["jobs"];
        let list = |running: usize, completed: usize| {
            let rows: Vec<_> = (0..running + completed)
                .map(|i| {
                    let mut row = examples[if i < running { 0 } else { 1 }].clone();
                    row["id"] = json!(format!("45eda644-7391-4100-bab4-{i:012x}"));
                    row
                })
                .collect();
            jobs(&to_vec(&rows).unwrap())
        };
        assert!(list(0, 0).unwrap().is_empty());
        assert_eq!(list(8, 32).unwrap().len(), 40);
        assert!(list(9, 0).is_err());
        assert!(list(0, 33).is_err());
        assert!(list(8, 33).is_err());
    }

    #[test]
    fn rejects_incomplete_and_inconsistent_jobs() {
        for row in [
            json!({"id":ID,"name":"check"}),
            json!({"id":ID,"name":"check","started":1,"ended":2}),
            json!({"id":ID,"name":"check","started":1,"ended":null}),
            json!({"id":ID,"name":"check","started":1,"exitCode":0}),
            json!({"id":ID,"name":"check","started":1,"captured":true}),
            json!({"id":ID,"name":"check","started":1,"signal":15}),
            json!({"id":ID,"name":"check","started":1,"ended":2,"exitCode":256}),
            json!({"id":ID,"name":"check","started":1,"ended":u64::MAX,"exitCode":0}),
        ] {
            assert!(jobs(&to_vec(&[&row]).unwrap()).is_err(), "{row}");
        }
        let running = json!({"id":ID,"name":"check","started":1});
        assert!(jobs(&to_vec(&[&running, &running]).unwrap()).is_err());
    }

    #[test]
    fn rejects_incomplete_or_extended_results() {
        for row in [
            json!({"id":ID}),
            json!({"id":ID,"transcript":{"text":"missing flag"}}),
            json!({"id":ID,"transcript":null,"other":true}),
            json!({"id":ID,"transcript":{"text":"","truncated":false,"other":true}}),
        ] {
            assert!(result(&to_vec(&row).unwrap(), ID).is_err(), "{row}");
        }
    }

    #[test]
    fn validates_labels_and_transcripts_in_utf16_units() {
        let label = |name: &str| to_vec(&json!([{"id":ID,"name":name,"started":1}])).unwrap();
        assert!(jobs(&label(&"💡".repeat(32))).is_ok());
        assert!(jobs(&label(&"💡".repeat(33))).is_err());
        assert!(jobs(&label("bad\u{85}name")).is_err());
        let record = |text: &str| {
            to_vec(&json!({"id":ID,"transcript":{"text":text,"truncated":false}})).unwrap()
        };
        assert!(result(&record("text"), "other").is_err());
        assert!(result(&record("a\x1b[2J"), ID).is_err());
        assert!(result(&record(&"💡".repeat(32768)), ID).is_ok());
        assert!(result(&record(&"💡".repeat(32769)), ID).is_err());
    }
}
