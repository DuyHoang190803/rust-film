use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, Mutex},
    time::Instant,
};

use serde::Serialize;
use serde_json::Value;
use tauri::{State, WebviewWindow};
use url::Url;

const LIMIT: usize = 200;

#[derive(Clone, Default)]
pub struct NetworkPanel(Arc<Mutex<Capture>>);

#[derive(Default)]
struct Capture {
    #[cfg(windows)]
    subscriptions: Vec<(&'static str, i64)>,
    revision: u64,
    transferred_bytes: u64,
    rows: VecDeque<NetworkRow>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NetworkRow {
    id: u64,
    #[serde(skip)]
    session: String,
    #[serde(skip)]
    request: String,
    #[serde(skip)]
    timestamp: Option<f64>,
    #[serde(skip)]
    started: Instant,
    method: String,
    kind: String,
    url: String,
    status: Option<u16>,
    mime: Option<String>,
    bytes: Option<u64>,
    duration_ms: Option<u64>,
    cached: bool,
    finished: bool,
    error: Option<String>,
    request_headers: BTreeMap<String, String>,
    response_headers: BTreeMap<String, String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkSnapshot {
    revision: u64,
    transferred_bytes: u64,
    rows: Vec<NetworkRow>,
}

fn public_url(value: &str) -> Option<String> {
    let mut url = Url::parse(value).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || matches!(url.host_str(), Some("tauri.localhost" | "ipc.localhost"))
    {
        return None;
    }
    url.set_username("").ok()?;
    url.set_password(None).ok()?;
    url.set_query(None);
    url.set_fragment(None);
    Some(url.as_str().chars().take(800).collect())
}

fn headers(value: &Value) -> BTreeMap<String, String> {
    value
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(key, value)| {
            let name = key.to_ascii_lowercase();
            match name.as_str() {
                "accept" | "accept-encoding" | "range" | "content-type" | "content-length"
                | "content-range" | "content-encoding" | "cache-control" | "age"
                | "cf-cache-status" => Some((name, value.as_str()?.chars().take(256).collect())),
                _ => None,
            }
        })
        .collect()
}

impl NetworkRow {
    fn response(&mut self, response: &Value) {
        self.status = response["status"].as_f64().map(|number| number as u16);
        self.mime = response["mimeType"]
            .as_str()
            .map(|value| value.chars().take(120).collect());
        self.response_headers = headers(&response["headers"]);
        self.cached |= ["fromDiskCache", "fromServiceWorker", "fromPrefetchCache"]
            .iter()
            .any(|key| response[*key] == true);
    }

    fn finish(&mut self, event: &Value) {
        self.finished = true;
        self.duration_ms = self
            .timestamp
            .zip(event["timestamp"].as_f64())
            .map(|(start, end)| ((end - start).max(0.0) * 1000.0).round() as u64)
            .or_else(|| Some(self.elapsed_ms()));
    }

    fn elapsed_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    fn transferred_bytes(&self) -> u64 {
        if self.cached {
            return 0;
        }
        self.bytes.unwrap_or_default()
    }
}

impl Capture {
    fn clear(&mut self) {
        self.rows.clear();
        self.transferred_bytes = 0;
        self.revision += 1;
    }

    fn snapshot(&self, after: Option<u64>) -> Option<NetworkSnapshot> {
        if after == Some(self.revision) && self.rows.iter().all(|row| row.finished) {
            return None;
        }
        Some(NetworkSnapshot {
            revision: self.revision,
            transferred_bytes: self.transferred_bytes,
            rows: self
                .rows
                .iter()
                .rev()
                .cloned()
                .map(|mut row| {
                    if !row.finished {
                        row.duration_ms = Some(row.elapsed_ms());
                    }
                    row
                })
                .collect(),
        })
    }

    fn record(&mut self, name: &str, session: &str, event: &Value) {
        if name == "Target.detachedFromTarget" {
            if let Some(detached) = event["sessionId"].as_str() {
                for row in &mut self.rows {
                    if row.session == detached && !row.finished {
                        row.finish(event);
                        row.error = Some("Canceled".into());
                    }
                }
                self.revision += 1;
            }
            return;
        }
        let Some(request) = event["requestId"].as_str() else {
            return;
        };
        let previous = self
            .rows
            .iter_mut()
            .rev()
            .find(|row| row.session == session && row.request == request);
        if name == "Network.requestWillBeSent" {
            if let Some(previous) = previous.filter(|_| event["redirectResponse"].is_object()) {
                let before = previous.transferred_bytes();
                let response = &event["redirectResponse"];
                previous.response(response);
                if let Some(bytes) = response["encodedDataLength"].as_f64() {
                    previous.bytes = Some(bytes as u64);
                }
                previous.finish(event);
                self.transferred_bytes =
                    self.transferred_bytes - before + previous.transferred_bytes();
                self.revision += 1;
            }
            let Some(url) = event["request"]["url"].as_str().and_then(public_url) else {
                return;
            };
            if self.rows.len() == LIMIT {
                let oldest_finished = self.rows.iter().position(|row| row.finished).unwrap_or(0);
                self.rows.remove(oldest_finished);
            }
            self.rows.push_back(NetworkRow {
                id: self.revision,
                session: session.into(),
                request: request.into(),
                timestamp: event["timestamp"].as_f64(),
                started: Instant::now(),
                method: event["request"]["method"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(16)
                    .collect(),
                kind: event["type"].as_str().unwrap_or("Other").into(),
                url,
                status: None,
                mime: None,
                bytes: None,
                duration_ms: None,
                cached: false,
                finished: false,
                error: None,
                request_headers: headers(&event["request"]["headers"]),
                response_headers: BTreeMap::new(),
            });
        } else if let Some(row) = previous.filter(|row| !row.finished) {
            let before = row.transferred_bytes();
            match name {
                "Network.responseReceived" => {
                    let response = &event["response"];
                    row.response(response);
                    if let Some(bytes) = response["encodedDataLength"].as_f64() {
                        row.bytes = Some(bytes as u64);
                    }
                    if let Some(kind) = event["type"].as_str() {
                        row.kind = kind.into();
                    }
                }
                "Network.requestServedFromCache" => row.cached = true,
                "Network.dataReceived" => {
                    let bytes = event["encodedDataLength"].as_u64().unwrap_or_default();
                    if bytes == 0 || row.cached {
                        return;
                    }
                    row.bytes = Some(row.bytes.unwrap_or_default() + bytes);
                }
                "Network.loadingFinished" => {
                    if let Some(bytes) = event["encodedDataLength"].as_f64() {
                        row.bytes = Some(bytes as u64);
                    }
                    row.finish(event);
                }
                "Network.loadingFailed" => {
                    row.finish(event);
                    row.error = Some(
                        event["errorText"]
                            .as_str()
                            .unwrap_or("Network error")
                            .chars()
                            .take(100)
                            .collect(),
                    );
                }
                _ => return,
            }
            self.transferred_bytes = self.transferred_bytes - before + row.transferred_bytes();
        } else {
            return;
        }
        self.revision += 1;
    }
}

#[tauri::command]
pub fn network_snapshot(
    panel: State<'_, NetworkPanel>,
    after: Option<u64>,
    clear: Option<bool>,
) -> Option<NetworkSnapshot> {
    let mut capture = panel.0.lock().ok()?;
    if clear == Some(true) {
        capture.clear();
    }
    capture.snapshot(after)
}

#[tauri::command]
pub async fn set_network_capture(
    window: WebviewWindow,
    panel: State<'_, NetworkPanel>,
    enabled: bool,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let capture = panel.inner().clone();
        let (send, receive) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |webview| {
                let result = unsafe { webview.controller().CoreWebView2() }
                    .and_then(|core| win::set_capture(&core, capture, enabled));
                let _ = send.send(result.map_err(|error| error.to_string()));
            })
            .map_err(|error| error.to_string())?;
        receive.await.map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, panel, enabled);
        Err("WebView2 network capture requires Windows.".into())
    }
}

#[cfg(windows)]
mod win {
    use super::*;
    use webview2_com::{
        take_pwstr, CallDevToolsProtocolMethodCompletedHandler,
        DevToolsProtocolEventReceivedEventHandler,
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2, ICoreWebView2DevToolsProtocolEventReceivedEventArgs2, ICoreWebView2_11,
        },
    };
    use windows::core::{Interface, Result, HSTRING, PWSTR};

    const EVENTS: &[&str] = &[
        "Target.attachedToTarget",
        "Target.detachedFromTarget",
        "Network.requestWillBeSent",
        "Network.responseReceived",
        "Network.requestServedFromCache",
        "Network.dataReceived",
        "Network.loadingFinished",
        "Network.loadingFailed",
    ];
    const AUTO_ATTACH: &str =
        r#"{"autoAttach":true,"waitForDebuggerOnStart":false,"flatten":true}"#;
    const BUFFER_LIMITS: &str =
        r#"{"maxTotalBufferSize":16384,"maxResourceBufferSize":4096,"maxPostDataSize":0}"#;

    fn call(core: &ICoreWebView2_11, session: &str, method: &str, params: &str) -> Result<()> {
        let callback = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        unsafe {
            core.CallDevToolsProtocolMethodForSession(
                &HSTRING::from(session),
                &HSTRING::from(method),
                &HSTRING::from(params),
                &callback,
            )
        }
    }

    fn remove(core: &ICoreWebView2, subscriptions: Vec<(&str, i64)>) {
        for (name, token) in subscriptions {
            unsafe {
                if let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(&HSTRING::from(name)) {
                    let _ = receiver.remove_DevToolsProtocolEventReceived(token);
                }
            }
        }
    }

    pub fn set_capture(core: &ICoreWebView2, panel: NetworkPanel, enabled: bool) -> Result<()> {
        let cdp = core.cast::<ICoreWebView2_11>()?;
        if !enabled {
            let mut capture = panel.0.lock().unwrap();
            let subscriptions = std::mem::take(&mut capture.subscriptions);
            capture.clear();
            drop(capture);
            if !subscriptions.is_empty() {
                remove(core, subscriptions);
                let _ = call(
                    &cdp,
                    "",
                    "Target.setAutoAttach",
                    r#"{"autoAttach":false,"waitForDebuggerOnStart":false,"flatten":true}"#,
                );
                let _ = call(&cdp, "", "Network.disable", "{}");
            }
            return Ok(());
        }

        if !panel.0.lock().unwrap().subscriptions.is_empty() {
            return Ok(());
        }
        let mut subscriptions = Vec::new();
        let result = (|| {
            for &name in EVENTS {
                let receiver =
                    unsafe { core.GetDevToolsProtocolEventReceiver(&HSTRING::from(name))? };
                let panel = panel.clone();
                let callback = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |sender, args| {
                        let Some(args) = args else { return Ok(()) };
                        let mut content = PWSTR::null();
                        unsafe { args.ParameterObjectAsJson(&mut content)? };
                        let Ok(event) = serde_json::from_str::<Value>(&take_pwstr(content)) else {
                            return Ok(());
                        };
                        if name == "Target.attachedToTarget" {
                            if let (Some(cdp), Some(session)) = (
                                sender.and_then(|sender| sender.cast::<ICoreWebView2_11>().ok()),
                                event["sessionId"].as_str(),
                            ) {
                                let _ = call(&cdp, session, "Network.enable", BUFFER_LIMITS);
                                let _ = call(&cdp, session, "Target.setAutoAttach", AUTO_ATTACH);
                            }
                        } else {
                            let mut session = PWSTR::null();
                            if let Ok(args) =
                                args.cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>()
                            {
                                let _ = unsafe { args.SessionId(&mut session) };
                            }
                            panel
                                .0
                                .lock()
                                .unwrap()
                                .record(name, &take_pwstr(session), &event);
                        }
                        Ok(())
                    },
                ));
                let mut token = 0;
                unsafe { receiver.add_DevToolsProtocolEventReceived(&callback, &mut token)? };
                subscriptions.push((name, token));
            }
            call(&cdp, "", "Network.enable", BUFFER_LIMITS)?;
            call(&cdp, "", "Target.setAutoAttach", AUTO_ATTACH)
        })();
        if result.is_ok() {
            panel.0.lock().unwrap().subscriptions = subscriptions;
        } else {
            remove(core, subscriptions);
            let _ = call(&cdp, "", "Network.disable", "{}");
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pairs_child_requests_and_discards_credentials() {
        let mut capture = Capture::default();
        capture.record("Network.requestWillBeSent", "child", &json!({
            "requestId":"1", "timestamp":1.0,
            "request":{"url":"https://user:pass@cdn.test/a.png?token=secret#fragment",
                       "method":"GET","headers":{"Authorization":"secret","Range":"bytes=0-512"}}
        }));
        capture.record(
            "Network.responseReceived",
            "other",
            &json!({"requestId":"1","response":{"status":404}}),
        );
        capture.record(
            "Network.responseReceived",
            "child",
            &json!({
                "requestId":"1", "type":"XHR", "response":{"status":206,
                "headers":{"Content-Type":"image/png","Set-Cookie":"secret"}}
            }),
        );
        capture.record(
            "Network.loadingFinished",
            "child",
            &json!({"requestId":"1","timestamp":1.25,"encodedDataLength":512}),
        );
        let row = &capture.rows[0];
        assert_eq!(row.url, "https://cdn.test/a.png");
        assert_eq!(row.status, Some(206));
        assert_eq!(row.duration_ms, Some(250));
        assert_eq!(row.bytes, Some(512));
        assert_eq!(row.request_headers.len(), 1);
        assert_eq!(row.response_headers.len(), 1);
    }

    #[test]
    fn reports_pending_transfer_and_reconciles_finished_size() {
        let mut capture = Capture::default();
        capture.record(
            "Network.requestWillBeSent",
            "child",
            &json!({
                "requestId": "1", "timestamp": 2.0, "request": {"url": "https://cdn.test/a.png"}
            }),
        );
        capture.rows[0].started -= std::time::Duration::from_millis(250);
        let pending = capture.snapshot(Some(capture.revision)).unwrap();
        assert!(!pending.rows[0].finished);
        assert!(pending.rows[0].duration_ms.unwrap() >= 250);
        for bytes in [400, 600] {
            capture.record(
                "Network.dataReceived",
                "child",
                &json!({"requestId": "1", "encodedDataLength": bytes}),
            );
        }
        let pending = capture.snapshot(Some(capture.revision)).unwrap();
        assert_eq!(pending.rows[0].bytes, Some(1000));
        assert_eq!(pending.transferred_bytes, 1000);

        capture.record(
            "Network.loadingFinished",
            "child",
            &json!({"requestId": "1", "timestamp": 3.0, "encodedDataLength": 1050}),
        );
        let finished = capture.snapshot(None).unwrap();
        assert_eq!(finished.rows[0].bytes, Some(1050));
        assert_eq!(finished.rows[0].duration_ms, Some(1000));
        assert_eq!(finished.transferred_bytes, 1050);
        assert!(capture.snapshot(Some(capture.revision)).is_none());

        capture.clear();
        assert_eq!(capture.snapshot(None).unwrap().transferred_bytes, 0);
    }
}
