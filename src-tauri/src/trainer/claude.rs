//! One question to Claude, with web search if wanted, through the user's own Claude Code login.

use std::{io::ErrorKind, path::PathBuf, process::Stdio, time::Duration};

use serde_json::Value;
use tokio::{io::AsyncWriteExt, process::Command};

const TIME_LIMIT: Duration = Duration::from_secs(120);

/// Started from the desktop, the app may not have the shell's PATH.
fn programs() -> Vec<PathBuf> {
    let mut found = vec![PathBuf::from("claude")];
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        found.push(home.join(".local/bin/claude"));
        found.push(home.join(".claude/local/claude"));
    }
    found
}

fn valid_model(model: &str) -> bool {
    model.starts_with(|c: char| c.is_ascii_alphanumeric())
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-.[]".contains(c))
}

/// The JSON object Claude answered with, or why there is none.
fn read_answer(output: &str) -> Result<String, String> {
    let reply: Value =
        serde_json::from_str(output).map_err(|_| "Claude gave no answer.".to_string())?;
    if reply["is_error"].as_bool() == Some(true) {
        let reason = reply["result"]
            .as_str()
            .unwrap_or("Claude reported an error.");
        return Err(reason.chars().take(300).collect());
    }
    match &reply["structured_output"] {
        answer @ Value::Object(_) => Ok(answer.to_string()),
        _ => Err("Claude's answer was not in the expected form.".into()),
    }
}

pub async fn ask(
    model: &str,
    system: &str,
    prompt: &str,
    schema: &str,
    search: bool,
) -> Result<String, String> {
    if !valid_model(model) {
        return Err(format!("Unknown Claude model: {model}"));
    }
    // Web search is the only tool it can get: it cannot read files or run anything.
    let tools = if search { "WebSearch" } else { "" };
    for program in programs() {
        let mut command = Command::new(&program);
        command
            .args(["-p", "--tools", tools, "--allowedTools", tools])
            .args(["--safe-mode", "--strict-mcp-config"])
            .args(["--disable-slash-commands", "--no-session-persistence"])
            .args(["--output-format", "json", "--json-schema", schema])
            .args(["--model", model, "--system-prompt", system])
            // Use the subscription login, never a paid API key.
            .env_remove("ANTHROPIC_API_KEY")
            .env_remove("ANTHROPIC_AUTH_TOKEN")
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(e.to_string()),
        };
        let mut stdin = child.stdin.take().ok_or("Claude could not be asked.")?;
        let answer = tokio::time::timeout(TIME_LIMIT, async {
            stdin
                .write_all(prompt.as_bytes())
                .await
                .map_err(|e| e.to_string())?;
            drop(stdin);
            child.wait_with_output().await.map_err(|e| e.to_string())
        });
        let output = answer.await.map_err(|_| "Claude took too long.")??;
        return read_answer(&String::from_utf8_lossy(&output.stdout));
    }
    Err("Claude Code is not installed on this computer.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_and_errors_are_told_apart() {
        let good = r#"{"is_error":false,"structured_output":{"idea":"x"}}"#;
        assert_eq!(read_answer(good).unwrap(), r#"{"idea":"x"}"#);
        let limited = r#"{"is_error":true,"result":"You've hit your limit"}"#;
        assert_eq!(read_answer(limited).unwrap_err(), "You've hit your limit");
        assert!(read_answer(r#"{"is_error":false,"result":"hi"}"#).is_err());
        assert!(read_answer("").is_err());
    }

    #[test]
    fn a_model_name_cannot_be_an_option() {
        assert!(valid_model("haiku"));
        assert!(valid_model("claude-opus-5-6"));
        assert!(!valid_model("--dangerously-skip-permissions"));
        assert!(!valid_model("a b"));
        assert!(!valid_model(""));
    }
}
