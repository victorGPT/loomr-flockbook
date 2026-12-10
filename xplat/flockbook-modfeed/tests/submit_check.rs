//! `send` when hc pressed Enter but the agent never started (a multiline paste whose Enter the TUI swallowed): one
//! more Enter only when the agent, still idle or done after a settle, visibly holds the message just sent in its box.
//! A multiline send hc says started (the terminal echoed the paste) is checked the same way; a one-line one is not.
#![cfg(unix)]

mod common;
use common::{claude, terminal, FakeHc};
use herdr_core::hc::{HcClient, HcSession};
use herdr_core::*;
use modfeedkit::{cards, locate};
use serde_json::json;
use std::sync::Arc;

const RULE: &str = "────────────────────────────────────────";
const MSG: &str = "Fix the composer.\nSecond line of the ask.\nThird line.";

fn agy_screen(box_rows: &str) -> String {
    format!("  Antigravity CLI\n\n{RULE}\n> {box_rows}\n{RULE}\n? for shortcuts")
}
fn agy(status: &str) -> serde_json::Value {
    terminal("t1", &["agy"], Some(4242), Some(status), None)
}
fn pane_of(hc: &HcClient) -> Pane {
    locate::pane(&hc.snapshot().unwrap(), "t1").unwrap().clone()
}
/// A fake core whose agy takes the paste into its box (and keeps it there when `swallow`), answering `reply`.
fn setup(status: &str, reply: serde_json::Value, swallow: bool) -> (FakeHc, HcClient, Pane) {
    let fake = FakeHc::start();
    fake.set_terminals(vec![agy(status)]);
    fake.set_screen("t1", &agy_screen(""));
    fake.send_reply(Some(reply));
    fake.on_send(Some(Arc::new(move |a, text, st| {
        let shown = if swallow { text.replace('\n', "\n  ") } else { String::new() };
        st.screens.insert(a.into(), agy_screen(&shown));
    })));
    let hc = HcClient::new(HcSession::new(&fake.path), 5, 10);
    let pane = pane_of(&hc);
    (fake, hc, pane)
}
fn send(hc: &HcClient, pane: &Pane) -> cards::Done {
    cards::send(pane, hc, MSG, &[], None, None, None, None)
}

#[test]
fn a_started_one_line_send_never_gets_another_enter() {
    // One line that hc says started: no look, no key, whatever the screen shows.
    for swallow in [false, true] {
        let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": true}), swallow);
        let d = cards::send(&pane, &hc, "Fix the composer.", &[], None, None, None, None);
        assert_eq!(d.result, "sent");
        assert!(fake.keys().is_empty(), "started: no key ({:?})", fake.keys());
        assert_eq!(fake.calls("terminal.send").len(), 1, "one send");
    }
}

#[test]
fn a_started_multiline_send_still_in_the_box_gets_one_enter() {
    // The repro: a multiline paste echoed by the terminal, so hc says started, yet the agent is idle and the text
    // sits in its box after the settle. One Enter, the text never typed twice.
    for status in ["idle", "working"] {
        let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": status, "started": true}), true);
        let d = send(&hc, &pane);
        assert_eq!(d.result, "sent", "{d:?}");
        assert_eq!(fake.keys(), vec![vec!["enter".to_string()]], "exactly one Enter (hc said {status})");
        assert_eq!(fake.calls("terminal.send").len(), 1, "the text is never typed twice");
    }
    // done is the same as idle.
    let (fake, hc, pane) = setup("done", json!({"turn": 3, "status": "done", "started": true}), true);
    assert_eq!(send(&hc, &pane).result, "sent");
    assert_eq!(fake.keys().len(), 1);
}

#[test]
fn a_started_multiline_send_that_went_gets_no_key() {
    // The box is empty after the settle: it went.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": true}), false);
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty(), "empty box: no key");
    // The agent is working now, even with the text still drawn in the box: no key.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": true}), true);
    fake.on_send(Some(Arc::new(|a, text, st| {
        st.screens.insert(a.into(), agy_screen(&text.replace('\n', "\n  ")));
        st.terminals = vec![agy("working")];
    })));
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty(), "working: no key");
}

#[test]
fn a_started_multiline_send_with_a_dialog_or_other_text_gets_no_key() {
    // Blocked now (a dialog would take the key): no key.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": true}), true);
    fake.on_send(Some(Arc::new(|a, text, st| {
        st.screens.insert(a.into(), agy_screen(&text.replace('\n', "\n  ")));
        st.terminals = vec![agy("blocked")];
    })));
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty(), "blocked: no key");
    // hc itself said blocked: no look, no key.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "blocked", "started": true}), true);
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty(), "hc said blocked: no key");
    // Unrelated text in the box: not ours, no key.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": true}), false);
    fake.on_send(Some(Arc::new(|a, _t, st| { st.screens.insert(a.into(), agy_screen("someone else's draft")); })));
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty(), "other text: no key");
}

#[test]
fn a_tall_paste_is_known_by_its_last_line() {
    // The box scrolled: only the tail of the message shows. Still ours, one Enter.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": true}), false);
    fake.on_send(Some(Arc::new(|a, _t, st| { st.screens.insert(a.into(), agy_screen("Third line.")); })));
    assert_eq!(send(&hc, &pane).result, "sent");
    assert_eq!(fake.keys().len(), 1);
}

#[test]
fn a_swallowed_enter_on_an_idle_agent_gets_one_more() {
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": false}), true);
    let d = send(&hc, &pane);
    assert_eq!(d.result, "sent", "{d:?}");
    assert_eq!(fake.keys(), vec![vec!["enter".to_string()]], "exactly one Enter");
    assert_eq!(fake.calls("terminal.send").len(), 1, "the text is never typed twice");
    // done (a turn that ended) is the same as idle.
    let (fake, hc, pane) = setup("done", json!({"turn": 3, "status": "done", "started": false}), true);
    assert_eq!(send(&hc, &pane).result, "sent");
    assert_eq!(fake.keys().len(), 1);
}

#[test]
fn a_box_without_the_message_gets_no_key() {
    // Not started, but the box is empty (it went, the status was slow): nothing more.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": false}), false);
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty());
    // Other text in the box: not ours, no key.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": false}), false);
    fake.on_send(Some(Arc::new(|a, _t, st| { st.screens.insert(a.into(), agy_screen("someone else's draft")); })));
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty());
    // A dialog instead of the box (no box found): no key, it could answer the dialog.
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": false}), false);
    fake.on_send(Some(Arc::new(|a, _t, st| {
        st.screens.insert(a.into(), "Do you trust the contents of this project?\n> Yes, I trust this folder\n  No, exit".into());
    })));
    assert_eq!(send(&hc, &pane).result, "sent");
    assert!(fake.keys().is_empty());
}

#[test]
fn doubt_in_what_hc_said_gets_no_key() {
    for reply in [
        json!({"turn": 0, "status": "working", "started": false}),   // busy: the agent may queue it
        json!({"turn": 0, "status": "blocked", "started": false}),   // a dialog would take the key
        json!({"turn": 0, "status": null, "started": null}),         // no status: nobody can tell
        json!({"turn": 0}),                                          // an older hc
    ] {
        let (fake, hc, pane) = setup("idle", reply.clone(), true);
        assert_eq!(send(&hc, &pane).result, "sent", "{reply}");
        assert!(fake.keys().is_empty(), "no key for {reply}");
    }
}

#[test]
fn the_extra_enter_is_gated() {
    let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": false}), true);
    // Another program took the pane while the text went in: no key, and the composer is told it did not go.
    fake.on_send(Some(Arc::new(|a, text, st| {
        st.screens.insert(a.into(), agy_screen(&text.replace('\n', "\n  ")));
        st.terminals = vec![terminal("t1", &["codex"], Some(5151), Some("idle"), None)];
    })));
    let d = send(&hc, &pane);
    assert_eq!(d.result, "unsubmitted", "{d:?}");
    assert_eq!(d.message.as_deref(), Some(cards::UNSUBMITTED));
    assert!(fake.keys().is_empty());
}

#[test]
fn claude_code_and_folded_pastes_are_read_too() {
    // Claude Code: "❯" box between rules; read as typed text even with prompt suggestions on.
    let fake = FakeHc::start();
    fake.set_terminals(vec![claude("t1", "idle", "")]);
    let shot = |rows: &str| format!("{RULE}\n❯ {rows}\n{RULE}\n  ? for shortcuts");
    fake.set_screen("t1", &shot(""));
    fake.send_reply(Some(json!({"turn": 0, "status": "idle", "started": false})));
    fake.on_send(Some(Arc::new(move |a, _t, st| { st.screens.insert(a.into(), format!("{RULE}\n❯ [Pasted text #1 +3 lines]\n{RULE}\n  ? for shortcuts")); })));
    let hc = HcClient::new(HcSession::new(&fake.path), 5, 10);
    let pane = pane_of(&hc);
    assert_eq!(send(&hc, &pane).result, "sent");
    assert_eq!(fake.keys(), vec![vec!["enter".to_string()]], "a folded paste is the message just sent");
}
