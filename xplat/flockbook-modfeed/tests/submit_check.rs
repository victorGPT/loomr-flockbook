//! `send` when hc pressed Enter but the agent never started (a multiline paste whose Enter the TUI swallowed): one
//! more Enter only when the agent's box visibly holds the message just sent; never after a send that started.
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
fn a_started_send_never_gets_another_enter() {
    for swallow in [false, true] {
        let (fake, hc, pane) = setup("idle", json!({"turn": 0, "status": "idle", "started": true}), swallow);
        let d = send(&hc, &pane);
        assert_eq!(d.result, "sent");
        assert!(fake.keys().is_empty(), "started: no key, whatever the screen shows ({:?})", fake.keys());
        assert_eq!(fake.calls("terminal.send").len(), 1, "one send");
    }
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
