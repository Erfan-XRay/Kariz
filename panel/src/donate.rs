//! The donation goal of the next release, shown in the menu. The panel only reads three values
//! (a version and two amounts) from a file on GitHub; the address people are sent to is built
//! in, so nobody who changes that file can send a donation somewhere else. Giving happens in
//! the person's own browser, on the Worker in `donate/`: this server takes no part in it.

use std::io::Read;
use std::time::Duration;

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};

use crate::auth::now;
use crate::hub::Hub;
use crate::update::Version;

/// The Worker's address, without a slash at the end. Empty: the panel shows nothing about
/// donations. `.github/workflows/goal.yml` reads this line too.
pub const DONATE_URL: &str = "https://kariz-donate.erfanxrayz.workers.dev";

const GOAL_URL: &str = "https://raw.githubusercontent.com/Erfan-XRay/Kariz/live-data/goal.json";
const FRESH: i64 = 6 * 3600;
/// After a look that failed, how long until the next.
const RETRY: i64 = 30 * 60;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Goal {
    /// The release it is for (`3.1`).
    pub version: String,
    /// Both in US dollars.
    pub goal: f64,
    pub raised: f64,
}

#[derive(Default)]
pub struct Seen {
    goal: Option<Goal>,
    next: i64,
}

/// The goal in the file, if it makes sense; `{}` is no goal.
fn parse(json: &[u8]) -> Option<Goal> {
    let goal: Goal = serde_json::from_slice(json).ok()?;
    let short = goal.version.len() <= 12 && goal.version.split('.').count() == 2;
    (short
        && Version::parse(&format!("{}.0", goal.version)).is_some()
        && (1.0..=1e6).contains(&goal.goal)
        && (0.0..=1e8).contains(&goal.raised))
    .then_some(goal)
}

/// Whether the goal's release is still to come for a panel of version `current`.
fn ahead(goal: &Goal, current: &str) -> bool {
    match (
        Version::parse(&format!("{}.0", goal.version)),
        Version::parse(current),
    ) {
        (Some(goal), Some(current)) => goal > current,
        _ => false,
    }
}

fn fetch(url: &str) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(8))
        .redirects(0)
        .build()
        .get(url)
        .call()
        .map_err(|e| anyhow!("{e}"))?
        .into_reader()
        .take(4096)
        .read_to_end(&mut body)?;
    Ok(body)
}

impl Hub {
    /// The goal, read again when it is a few hours old. A panel told not to look for updates by
    /// itself does not ask for this either.
    pub async fn donation_goal(&self) -> Option<Goal> {
        if DONATE_URL.is_empty() || !self.update_auto() {
            return None;
        }
        self.goal_from(GOAL_URL, now()).await
    }

    async fn goal_from(&self, url: &'static str, at: i64) -> Option<Goal> {
        // Held while asking: several open browsers make one request.
        let mut seen = self.goal.lock().await;
        if at >= seen.next {
            let answer = tokio::task::spawn_blocking(move || fetch(url)).await;
            match answer {
                Ok(Ok(body)) => {
                    seen.goal = parse(&body);
                    seen.next = at + FRESH;
                }
                // GitHub out of reach: what was known stays.
                _ => seen.next = at + RETRY,
            }
        }
        seen.goal.clone().filter(|g| ahead(g, crate::version()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_sensible_goal_is_shown() {
        let ok = parse(br#"{"version":"3.1","goal":30,"raised":12.5}"#).unwrap();
        assert_eq!((ok.goal, ok.raised), (30.0, 12.5));
        for bad in [
            "{}",
            "null",
            "not json",
            r#"{"version":"3.1.0","goal":30,"raised":1}"#,
            r#"{"version":"<b>.1","goal":30,"raised":1}"#,
            r#"{"version":"3.1","goal":0,"raised":1}"#,
            r#"{"version":"3.1","goal":30,"raised":-1}"#,
            r#"{"version":"3.1","goal":30,"raised":1e999}"#,
        ] {
            assert_eq!(parse(bad.as_bytes()), None, "{bad}");
        }
    }

    #[test]
    fn a_goal_is_over_once_its_release_is_installed() {
        let goal = parse(br#"{"version":"3.1","goal":30,"raised":0}"#).unwrap();
        for (current, shown) in [
            ("3.0.0", true),
            ("3.0.9", true),
            ("3.1.0-beta.1", true),
            ("3.1.0", false),
            ("3.2.0", false),
        ] {
            assert_eq!(ahead(&goal, current), shown, "{current}");
        }
    }

    /// The address goes into the page's security policy, and the workflow puts a path after it.
    #[test]
    fn the_address_is_an_https_origin() {
        if DONATE_URL.is_empty() {
            return;
        }
        let host = DONATE_URL.strip_prefix("https://").expect("https");
        assert!(host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'));
    }

    #[tokio::test]
    async fn the_file_is_read_once_in_a_while() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url: &'static str =
            Box::leak(format!("http://{}/goal.json", listener.local_addr().unwrap()).into());
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let _ = s.read(&mut [0u8; 2048]).unwrap();
            let body = r#"{"version":"999.1","goal":30,"raised":12.5}"#;
            write!(
                s,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            // The listener closes here: any further request fails.
        });
        let dir = tempfile::tempdir().unwrap();
        let hub = Hub::new(
            crate::db::Db::open(&dir.path().join("panel.db")).unwrap(),
            dir.path().to_path_buf(),
        );
        let first = hub.goal_from(url, 1000).await;
        assert_eq!(first.as_ref().map(|g| g.raised), Some(12.5));
        server.join().unwrap();
        assert_eq!(hub.goal_from(url, 1000 + FRESH - 1).await, first);
        // It is asked for again, does not answer, and the last one stays.
        assert_eq!(hub.goal_from(url, 1000 + FRESH).await, first);
    }
}
