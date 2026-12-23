//! Dedicated SSH exec channel. No PTY, terminal bytes or shell injection.
use crate::{
    session_indicator::{self, Notice},
    ssh::manager::SessionManager,
};
use russh::ChannelMsg;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::mpsc;

const MAX_RECORD: usize = 4 * 1024 * 1024;
const MAX_INPUT: usize = 65536;

#[derive(Default, Clone)]
pub struct Agents(Arc<Mutex<HashMap<u64, mpsc::Sender<Action>>>>);

#[derive(serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Prompt { message: String },
    Abort,
    Close,
    Confirm { id: String, confirmed: bool },
    Cancel { id: String },
    Answer { id: String, value: String },
}

impl Action {
    fn wire(self) -> Option<Value> {
        Some(match self {
            Self::Close => return None,
            Self::Abort => json!({"type":"abort"}),
            Self::Prompt { message } => json!({"type":"prompt","message":message}),
            Self::Confirm { id, confirmed } => {
                json!({"type":"extension_ui_response","id":id,"confirmed":confirmed})
            }
            Self::Cancel { id } => json!({"type":"extension_ui_response","id":id,"cancelled":true}),
            Self::Answer { id, value } => {
                json!({"type":"extension_ui_response","id":id,"value":value})
            }
        })
    }
}

#[tauri::command]
pub fn agent_action(
    session_id: u64,
    action: Action,
    agents: tauri::State<'_, Agents>,
) -> Result<(), String> {
    let valid = match &action {
        Action::Prompt { message } => !message.trim().is_empty() && message.len() <= MAX_INPUT,
        Action::Confirm { id, .. } | Action::Cancel { id } => id.len() <= 256,
        Action::Answer { id, value } => id.len() <= 256 && value.len() <= MAX_INPUT,
        _ => true,
    };
    if !valid {
        return Err("Invalid or oversized agent input.".into());
    }
    agents
        .0
        .lock()
        .map_err(|_| "Agent unavailable.")?
        .get(&session_id)
        .ok_or("Agent closed.")?
        .try_send(action)
        .map_err(|_| "Agent busy or disconnected.".into())
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().chars().take(16384).collect()
}

fn call_id(v: &Value) -> Option<&str> {
    v["toolCallId"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 256 && !s.chars().any(char::is_control))
}

fn project(v: &Value) -> Option<Value> {
    Some(match v["type"].as_str()? {
        "response" if v["command"] == "get_state" && v["success"] == true => json!({"kind":"idle"}),
        "agent_start" => json!({"kind":"running"}),
        "agent_settled" => json!({"kind":"idle"}),
        "message_update" if v["assistantMessageEvent"]["type"] == "text_delta" => {
            json!({"kind":"text","text":text(&v["assistantMessageEvent"]["delta"])})
        }
        "message_end" if v["message"]["errorMessage"].is_string() => {
            // Pi may retry. Only agent_settled ends the turn.
            json!({"kind":"error","running":true,"text":text(&v["message"]["errorMessage"])})
        }
        "tool_execution_start" => {
            json!({"kind":"tool","callId":call_id(v),"text":text(&v["toolName"]),"path":text(&v["args"]["path"])})
        }
        "tool_execution_end" => {
            let mut output = String::new();
            let mut remaining = 16384;
            let mut truncated = false;
            if let Some(blocks) = v["result"]["content"].as_array() {
                for block in blocks {
                    let Some(part) = block["text"].as_str() else {
                        truncated = true;
                        continue;
                    };
                    if !output.is_empty() {
                        if remaining == 0 {
                            truncated = true;
                            break;
                        }
                        output.push('\n');
                        remaining -= 1;
                    }
                    for c in part.chars() {
                        if remaining == 0 {
                            truncated = true;
                            break;
                        }
                        output.push(c);
                        remaining -= 1;
                    }
                    if remaining == 0 && truncated {
                        break;
                    }
                }
            }
            let diff = &v["result"]["details"]["diff"];
            let preview = text(diff);
            json!({"kind":"result","callId":call_id(v),"name":text(&v["toolName"]),
            "text":output,"truncated":truncated,
            "diffTruncated":diff.as_str().is_some_and(|s|s.len()>preview.len()),
            "diff":preview,"failed":v["isError"]==true})
        }
        "extension_ui_request"
            if matches!(
                v["method"].as_str(),
                Some("confirm" | "select" | "input" | "editor")
            ) =>
        {
            let id = v["id"].as_str()?;
            if id.len() > 256 {
                return None;
            }
            let options: Vec<_> = v["options"]
                .as_array()
                .into_iter()
                .flatten()
                .take(32)
                .filter_map(Value::as_str)
                .filter(|s| s.len() <= 512)
                .collect();
            let overflow = ["message", "title", "prefill"]
                .iter()
                .any(|field| v[field].as_str().is_some_and(|s| s.chars().count() > 16384))
                || v["options"]
                    .as_array()
                    .is_some_and(|a| a.len() != options.len());
            json!({"kind":"question","overflow":overflow,"timeout":v["timeout"].as_u64().filter(|n|*n<=2147483647),"prefill":text(&v["prefill"]),"method":v["method"],"id":id,"title":text(&v["title"]),"text":text(&v["message"]),"options":options})
        }
        "response" if v["success"] == false => json!({"kind":"error","text":text(&v["error"])}),
        "response" if v["command"] == "prompt" && v["data"]["disposition"] == "handled" => {
            json!({"kind":"idle"})
        }
        _ => return None,
    })
}

#[derive(Default)]
struct Lines(Vec<u8>);
impl Lines {
    fn feed(
        &mut self,
        bytes: &[u8],
        mut emit: impl FnMut(Value) -> Result<(), String>,
    ) -> Result<(), String> {
        for part in bytes.split_inclusive(|b| *b == b'\n') {
            if self.0.len() + part.len() > MAX_RECORD {
                return Err("Pi response exceeded the record limit.".into());
            }
            self.0.extend_from_slice(part);
            if self.0.last() == Some(&b'\n') {
                let value: Value =
                    serde_json::from_slice(&self.0).map_err(|_| "Unexpected Pi RPC output.")?;
                self.0.clear();
                if let Some(event) = project(&value) {
                    emit(event)?;
                }
            }
        }
        Ok(())
    }
}

fn command(directory: &str) -> Result<String, String> {
    const PI: &str = "exec pi --mode rpc --no-session";
    if directory.is_empty() {
        return Ok(PI.to_owned());
    }
    if directory.len() > 512
        || directory.starts_with('-')
        || !directory
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/_.- ".contains(&b))
    {
        return Err("Use a remote directory with letters, digits, spaces, /, _, - or dots.".into());
    }
    let relative = if directory.starts_with('/') { "" } else { "./" };
    Ok(format!("cd '{relative}{directory}' && {PI}"))
}

#[derive(Default)]
struct Activity {
    running: bool,
    waiting: bool,
}
impl Activity {
    fn observe(&mut self, kind: &str) -> Option<Notice> {
        match kind {
            "running" => {
                self.running = true;
                self.waiting = false;
                None
            }
            "question" if !self.waiting => {
                self.waiting = true;
                Some(Notice::Question)
            }
            "idle" => {
                self.waiting = false;
                std::mem::take(&mut self.running).then_some(Notice::Agent)
            }
            _ => None,
        }
    }
}

async fn drive(
    report: impl Fn(Notice),
    command: String,
    channel: &mut russh::Channel<russh::client::Msg>,
    mut actions: mpsc::Receiver<Action>,
    events: &tauri::ipc::Channel<Value>,
) -> Result<(), String> {
    channel
        .exec(true, command)
        .await
        .map_err(|_| "Cannot start Pi.")?;
    let mut ready = false;
    let mut activity = Activity::default();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    let mut lines = Lines::default();
    loop {
        tokio::select! {
            _ = tokio::time::sleep_until(deadline), if !ready => {
                return Err("Pi did not report its state in time.".into())
            }
            action = actions.recv() => {
                if matches!(action, Some(Action::Answer { .. } | Action::Cancel { .. } | Action::Confirm { .. })) {
                    activity.waiting = false;
                }
                let Some(value) = action.and_then(Action::wire) else { return Ok(()) };
                let mut bytes = value.to_string().into_bytes();
                bytes.push(b'\n');
                tokio::time::timeout(Duration::from_secs(15), channel.data(bytes.as_slice()))
                    .await.map_err(|_| "Pi input timed out.")?
                    .map_err(|_| "Pi channel closed.")?;
            }
            message = channel.wait() => match message {
                Some(ChannelMsg::Success) => {
                    channel.data(&b"{\"type\":\"get_state\"}\n"[..]).await
                        .map_err(|_| "Could not request Pi state.")?;
                }
                Some(ChannelMsg::Data { data }) => lines.feed(&data, |value| {
                    if value["kind"] == "idle" { ready = true }
                    if let Some(notice) = activity.observe(value["kind"].as_str().unwrap_or_default()) {
                        report(notice);
                    }
                    events.send(value).map_err(|_| "Agent view closed.".into())
                })?,
                Some(ChannelMsg::Failure | ChannelMsg::ExitSignal { .. }) => return Err("Pi RPC failed.".into()),
                Some(ChannelMsg::ExitStatus { exit_status }) if exit_status != 0 => {
                    return Err("Pi exited with an error. Check remote Pi installation and configuration.".into())
                }
                Some(ChannelMsg::Close) | None => return Ok(()),
                _ => {}
            }
        }
    }
}

#[tauri::command]
pub async fn agent_open(
    session_id: u64,
    directory: String,
    app: tauri::AppHandle,
    events: tauri::ipc::Channel<Value>,
    manager: tauri::State<'_, SessionManager>,
    agents: tauri::State<'_, Agents>,
) -> Result<(), String> {
    let command = command(&directory)?;
    let host = manager.connected(session_id).await?;
    let mut channel = host.get().ok_or("Connection ended.")?.channel().await?;
    let (tx, rx) = mpsc::channel(8);
    let agents = agents.inner().clone();
    {
        let mut sessions = agents.0.lock().map_err(|_| "Agent unavailable.")?;
        if sessions.contains_key(&session_id) {
            return Err("Pi is already running.".into());
        }
        sessions.insert(session_id, tx);
    }
    tokio::spawn(async move {
        let result = drive(
            |notice| session_indicator::report(&app, session_id, notice),
            command,
            &mut channel,
            rx,
            &events,
        )
        .await;
        let _ = tokio::time::timeout(Duration::from_secs(2), channel.close()).await;
        if let Ok(mut sessions) = agents.0.lock() {
            sessions.remove(&session_id);
        }
        let _ = events.send(json!({"kind":"closed","text":result.err().unwrap_or_default()}));
    });
    Ok(())
}

#[cfg(test)]
pub(crate) async fn test_handshake(mut channel: russh::Channel<russh::client::Msg>) {
    let (_tx, rx) = mpsc::channel(1);
    let (send, mut messages) = mpsc::unbounded_channel();
    let events = tauri::ipc::Channel::new(move |message| {
        if let tauri::ipc::InvokeResponseBody::Json(body) = message {
            send.send(serde_json::from_str::<Value>(&body).unwrap())
                .unwrap();
        }
        Ok(())
    });
    drive(
        |_| panic!("startup must not notify"),
        command("").unwrap(),
        &mut channel,
        rx,
        &events,
    )
    .await
    .unwrap();
    assert_eq!(messages.try_recv().unwrap(), json!({"kind":"idle"}));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_rpc_stream_excludes_hidden_fields_and_keeps_unicode() {
        let source = concat!(
            r#"{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"界","partial":"hidden"}}"#,
            "\n",
            r#"{"type":"agent_settled"}"#,
            "\n"
        );
        let mut lines = Lines::default();
        let mut result = Vec::new();
        for part in source.as_bytes().chunks(1) {
            lines
                .feed(part, |item| {
                    result.push(item);
                    Ok(())
                })
                .unwrap();
        }
        assert_eq!(
            result,
            vec![json!({"kind":"text","text":"界"}), json!({"kind":"idle"})]
        );
        assert!(lines.feed(b"invalid\n", |_| Ok(())).is_err());
    }
    #[test]
    fn tool_results_keep_explicit_identity_and_bound_text_and_diffs() {
        let v=project(&json!({"type":"tool_execution_end","toolCallId":"second","toolName":"edit","result":{"content":[{"text":"one"},{"text":"two"},{"type":"image","data":"hidden"}],"details":{"diff":"界".repeat(16500)}}})).unwrap();
        assert_eq!(v["text"], "one\ntwo");
        assert_eq!(v["callId"], "second");
        assert_eq!(v["truncated"], true);
        assert_eq!(v["diffTruncated"], true);
        assert_eq!(v["diff"].as_str().unwrap().chars().count(), 16384);
        assert_eq!(call_id(&json!({"toolCallId":"x".repeat(257)})), None);
    }
    #[test]
    fn only_a_message_error_leaves_the_turn_running() {
        let message =
            project(&json!({"type":"message_end","message":{"errorMessage":"overloaded"}}))
                .unwrap();
        assert_eq!(
            message,
            json!({"kind":"error","running":true,"text":"overloaded"})
        );
        let rejected =
            project(&json!({"type":"response","command":"prompt","success":false,"error":"busy"}))
                .unwrap();
        assert_eq!(rejected, json!({"kind":"error","text":"busy"}));
    }
    #[test]
    fn reports_only_new_questions_and_completed_runs() {
        let mut activity = Activity::default();
        assert_eq!(activity.observe("idle"), None);
        assert_eq!(activity.observe("running"), None);
        assert_eq!(activity.observe("question"), Some(Notice::Question));
        assert_eq!(activity.observe("question"), None);
        assert_eq!(activity.observe("idle"), Some(Notice::Agent));
        assert_eq!(activity.observe("idle"), None);
    }
    #[test]
    fn project_directory_is_one_literal_argument() {
        assert_eq!(
            command("src/my app").unwrap(),
            "cd './src/my app' && exec pi --mode rpc --no-session"
        );
        for dir in ["--help", "dev;exit", "x'", "\n", "$(pwd)"] {
            assert!(command(dir).is_err());
        }
    }
    #[test]
    fn oversized_confirmation_is_cancel_only() {
        let event=project(&json!({"type":"extension_ui_request","method":"confirm","id":"a","message":"x".repeat(20000)})).unwrap();
        assert_eq!(event["overflow"], true);
    }
    #[test]
    fn answers_are_scoped_to_the_request() {
        let action = Action::Confirm {
            id: "123".into(),
            confirmed: false,
        };
        assert_eq!(
            action.wire().unwrap(),
            json!({"type":"extension_ui_response","id":"123","confirmed":false})
        );
    }
}
