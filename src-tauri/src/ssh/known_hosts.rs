use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tokio::sync::{mpsc, oneshot};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostKeyStatus {
    Trusted,
    Unknown,
    Changed { previous_fingerprint: String },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
pub struct KnownHosts {
    entries: BTreeMap<String, String>,
}

impl KnownHosts {
    #[must_use]
    pub fn classify(&self, host: &str, port: u16, fingerprint: &str) -> HostKeyStatus {
        match self.entries.get(&endpoint(host, port)) {
            None => HostKeyStatus::Unknown,
            Some(known) if known == fingerprint => HostKeyStatus::Trusted,
            Some(known) => HostKeyStatus::Changed {
                previous_fingerprint: known.clone(),
            },
        }
    }

    pub fn trust(&mut self, host: &str, port: u16, fingerprint: String) {
        self.entries.insert(endpoint(host, port), fingerprint);
    }

    #[must_use]
    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).expect("known-host map is always serializable")
    }

    pub fn from_json(json: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(json)
    }

    pub fn load(path: &Path) -> std::io::Result<Self> {
        match std::fs::read_to_string(path) {
            Ok(json) => Self::from_json(&json)
                .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(error) => Err(error),
        }
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let temporary = path.with_extension("json.tmp");
        std::fs::write(&temporary, self.to_json())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&temporary, std::fs::Permissions::from_mode(0o600))?;
        }
        std::fs::rename(temporary, path)
    }
}

fn endpoint(host: &str, port: u16) -> String {
    format!("[{host}]:{port}")
}

#[derive(Debug)]
pub struct HostKeyPrompt {
    pub host: String,
    pub port: u16,
    pub algorithm: String,
    pub fingerprint: String,
    pub previous_fingerprint: Option<String>,
    pub decision: oneshot::Sender<bool>,
}

#[derive(Debug, Clone)]
pub struct HostKeyBroker {
    known_hosts: Arc<Mutex<KnownHosts>>,
    prompts: mpsc::Sender<HostKeyPrompt>,
    persistence_path: Option<Arc<PathBuf>>,
}

impl HostKeyBroker {
    #[must_use]
    pub fn new(known_hosts: Arc<Mutex<KnownHosts>>, prompts: mpsc::Sender<HostKeyPrompt>) -> Self {
        Self {
            known_hosts,
            prompts,
            persistence_path: None,
        }
    }

    #[must_use]
    pub fn with_persistence_path(mut self, path: Arc<PathBuf>) -> Self {
        self.persistence_path = Some(path);
        self
    }

    pub async fn verify(&self, host: &str, port: u16, algorithm: &str, fingerprint: &str) -> bool {
        let status = match self.known_hosts.lock() {
            Ok(known_hosts) => known_hosts.classify(host, port, fingerprint),
            Err(_) => return false,
        };
        if status == HostKeyStatus::Trusted {
            return true;
        }
        let observed_previous = match status {
            HostKeyStatus::Changed {
                previous_fingerprint,
            } => Some(previous_fingerprint),
            HostKeyStatus::Unknown => None,
            HostKeyStatus::Trusted => return true,
        };
        let (decision, receive) = oneshot::channel();
        if self
            .prompts
            .send(HostKeyPrompt {
                host: host.to_owned(),
                port,
                algorithm: algorithm.to_owned(),
                fingerprint: fingerprint.to_owned(),
                previous_fingerprint: observed_previous.clone(),
                decision,
            })
            .await
            .is_err()
        {
            return false;
        }
        if receive.await != Ok(true) {
            return false;
        }
        match self.known_hosts.lock() {
            Ok(mut known_hosts) => {
                match known_hosts.classify(host, port, fingerprint) {
                    HostKeyStatus::Trusted => return true,
                    HostKeyStatus::Unknown if observed_previous.is_none() => {}
                    HostKeyStatus::Changed {
                        previous_fingerprint,
                    } if observed_previous.as_ref() == Some(&previous_fingerprint) => {}
                    _ => return false,
                }
                let before = known_hosts.clone();
                known_hosts.trust(host, port, fingerprint.to_owned());
                if let Some(path) = &self.persistence_path
                    && known_hosts.save(path).is_err()
                {
                    *known_hosts = before;
                    return false;
                }
                true
            }
            Err(_) => false,
        }
    }
}
