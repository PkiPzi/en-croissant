//! Storage for the opening trainer: imported guides, their cards and the review log.
//!
//! Kept in SQLite rather than the webview's localStorage, which the development
//! and installed builds do not share. Cards and chapter selections are JSON owned
//! by the frontend (src/trainer).

mod claude;

use std::{collections::HashMap, path::Path};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use specta::Type;
use tauri::Manager;

const SCHEMA: &str = "
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS guides (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL CHECK (color IN ('white', 'black')),
    pgn TEXT NOT NULL,
    chapters TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS cards (
    guide_id INTEGER NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    card TEXT NOT NULL,
    PRIMARY KEY (guide_id, id)
);
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY,
    guide_id INTEGER NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL,
    played TEXT NOT NULL,
    correct INTEGER NOT NULL,
    reviewed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS lessons (
    guide_id INTEGER NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
    line TEXT NOT NULL,
    learned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (guide_id, line)
);
CREATE TABLE IF NOT EXISTS extra_lessons (
    id INTEGER PRIMARY KEY,
    guide_id INTEGER NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
    pgn TEXT NOT NULL,
    added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (guide_id, pgn)
);
CREATE TABLE IF NOT EXISTS web_answers (
    id TEXT PRIMARY KEY,
    answer TEXT NOT NULL,
    asked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS game_reviews (
    id TEXT PRIMARY KEY,
    review TEXT NOT NULL,
    reviewed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS puzzle_attempts (
    id INTEGER PRIMARY KEY,
    puzzle_id INTEGER NOT NULL,
    correct INTEGER NOT NULL,
    rating INTEGER NOT NULL,
    tried_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS missed_puzzles (
    puzzle_id INTEGER PRIMARY KEY,
    saved TEXT NOT NULL
);
";

#[derive(Serialize, Type, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrainerGuide {
    id: u32,
    name: String,
    color: String,
    pgn: String,
    chapters: String,
    extras: Vec<TrainerExtra>,
}

/// A lesson the trainer made itself, for a popular move the guide does not cover.
/// Kept apart from the guide's own PGN, which is how a re-import recognises it.
#[derive(Serialize, Type, Debug, PartialEq)]
pub struct TrainerExtra {
    id: u32,
    pgn: String,
}

fn open(path: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.execute_batch(SCHEMA)?;
    Ok(db)
}

fn guides(db: &Connection) -> rusqlite::Result<Vec<TrainerGuide>> {
    let mut extras =
        db.prepare("SELECT id, pgn FROM extra_lessons WHERE guide_id = ?1 ORDER BY id")?;
    db.prepare("SELECT id, name, color, pgn, chapters FROM guides ORDER BY id")?
        .query_map([], |row| {
            let id: u32 = row.get(0)?;
            Ok(TrainerGuide {
                id,
                extras: extras
                    .query_map([id], |row| {
                        Ok(TrainerExtra {
                            id: row.get(0)?,
                            pgn: row.get(1)?,
                        })
                    })?
                    .collect::<rusqlite::Result<_>>()?,
                name: row.get(1)?,
                color: row.get(2)?,
                pgn: row.get(3)?,
                chapters: row.get(4)?,
            })
        })?
        .collect()
}

/// Importing the same guide again returns the existing one, so progress is kept.
fn add_guide(
    db: &Connection,
    name: &str,
    color: &str,
    pgn: &str,
    chapters: &str,
) -> rusqlite::Result<u32> {
    let existing = db
        .query_row(
            "SELECT id FROM guides WHERE color = ?1 AND pgn = ?2",
            params![color, pgn],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(id) = existing {
        return Ok(id);
    }
    db.query_row(
        "INSERT INTO guides (name, color, pgn, chapters) VALUES (?1, ?2, ?3, ?4) RETURNING id",
        params![name, color, pgn, chapters],
        |row| row.get(0),
    )
}

fn add_extra(db: &Connection, guide: u32, pgn: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO extra_lessons (guide_id, pgn) VALUES (?1, ?2) ON CONFLICT DO NOTHING",
        params![guide, pgn],
    )
    .map(|_| ())
}

fn cards(db: &Connection, guide: u32) -> rusqlite::Result<HashMap<String, String>> {
    db.prepare("SELECT id, card FROM cards WHERE guide_id = ?1")?
        .query_map([guide], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

fn save_review(
    db: &mut Connection,
    guide: u32,
    card_id: &str,
    card: &str,
    played: &str,
    correct: bool,
) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    tx.execute(
        "INSERT INTO cards (guide_id, id, card) VALUES (?1, ?2, ?3)
         ON CONFLICT (guide_id, id) DO UPDATE SET card = excluded.card",
        params![guide, card_id, card],
    )?;
    tx.execute(
        "INSERT INTO reviews (guide_id, card_id, played, correct) VALUES (?1, ?2, ?3, ?4)",
        params![guide, card_id, played, correct],
    )?;
    tx.commit()
}

fn lessons(db: &Connection, guide: u32) -> rusqlite::Result<Vec<String>> {
    db.prepare("SELECT line FROM lessons WHERE guide_id = ?1")?
        .query_map([guide], |row| row.get(0))?
        .collect()
}

fn finish_lesson(db: &Connection, guide: u32, line: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO lessons (guide_id, line) VALUES (?1, ?2) ON CONFLICT DO NOTHING",
        params![guide, line],
    )
    .map(|_| ())
}

fn saved_answer(db: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    db.query_row(
        "SELECT answer FROM web_answers WHERE id = ?1",
        [id],
        |row| row.get(0),
    )
    .optional()
}

fn save_answer(db: &Connection, id: &str, answer: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO web_answers (id, answer) VALUES (?1, ?2)
         ON CONFLICT (id) DO UPDATE SET answer = excluded.answer",
        params![id, answer],
    )
    .map(|_| ())
}

fn game_review(db: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    db.query_row(
        "SELECT review FROM game_reviews WHERE id = ?1",
        [id],
        |row| row.get(0),
    )
    .optional()
}

fn save_game_review(db: &Connection, id: &str, review: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO game_reviews (id, review) VALUES (?1, ?2)
         ON CONFLICT (id) DO UPDATE SET review = excluded.review",
        params![id, review],
    )
    .map(|_| ())
}

fn reviewed_games(db: &Connection) -> rusqlite::Result<Vec<String>> {
    db.prepare("SELECT id FROM game_reviews")?
        .query_map([], |row| row.get(0))?
        .collect()
}

#[derive(Serialize, Type, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrainerPuzzles {
    /// My puzzle rating after the last new puzzle.
    rating: Option<i32>,
    tried: u32,
    solved: u32,
    /// Puzzles to try again, as written by the frontend (src/puzzles).
    missed: Vec<String>,
}

fn puzzles(db: &Connection) -> rusqlite::Result<TrainerPuzzles> {
    let rating = db
        .query_row(
            "SELECT rating FROM puzzle_attempts ORDER BY id DESC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    let (tried, solved) = db.query_row(
        "SELECT count(*), count(*) FILTER (WHERE correct) FROM puzzle_attempts",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let missed = db
        .prepare("SELECT saved FROM missed_puzzles ORDER BY rowid")?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(TrainerPuzzles {
        rating,
        tried,
        solved,
        missed,
    })
}

/// `rating` is only given for a new puzzle, `missed` as long as it should come back.
fn save_puzzle(
    db: &mut Connection,
    puzzle: i32,
    correct: bool,
    rating: Option<i32>,
    missed: Option<&str>,
) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    if let Some(rating) = rating {
        tx.execute(
            "INSERT INTO puzzle_attempts (puzzle_id, correct, rating) VALUES (?1, ?2, ?3)",
            params![puzzle, correct, rating],
        )?;
    }
    match missed {
        Some(saved) => tx.execute(
            "INSERT INTO missed_puzzles (puzzle_id, saved) VALUES (?1, ?2)
             ON CONFLICT (puzzle_id) DO UPDATE SET saved = excluded.saved",
            params![puzzle, saved],
        )?,
        None => tx.execute("DELETE FROM missed_puzzles WHERE puzzle_id = ?1", [puzzle])?,
    };
    tx.commit()
}

fn app_db(app: &tauri::AppHandle) -> Result<Connection, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    open(&dir.join("trainer.db")).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_guides(app: tauri::AppHandle) -> Result<Vec<TrainerGuide>, String> {
    guides(&app_db(&app)?).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_add_guide(
    name: String,
    color: String,
    pgn: String,
    chapters: String,
    app: tauri::AppHandle,
) -> Result<u32, String> {
    add_guide(&app_db(&app)?, &name, &color, &pgn, &chapters).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_set_chapters(
    guide: u32,
    chapters: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    app_db(&app)?
        .execute(
            "UPDATE guides SET chapters = ?2 WHERE id = ?1",
            params![guide, chapters],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_delete_guide(guide: u32, app: tauri::AppHandle) -> Result<(), String> {
    app_db(&app)?
        .execute("DELETE FROM guides WHERE id = ?1", [guide])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_add_extra(guide: u32, pgn: String, app: tauri::AppHandle) -> Result<(), String> {
    add_extra(&app_db(&app)?, guide, &pgn).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_delete_extra(extra: u32, app: tauri::AppHandle) -> Result<(), String> {
    app_db(&app)?
        .execute("DELETE FROM extra_lessons WHERE id = ?1", [extra])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_cards(guide: u32, app: tauri::AppHandle) -> Result<HashMap<String, String>, String> {
    cards(&app_db(&app)?, guide).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_save_review(
    guide: u32,
    card_id: String,
    card: String,
    played: String,
    correct: bool,
    app: tauri::AppHandle,
) -> Result<(), String> {
    save_review(&mut app_db(&app)?, guide, &card_id, &card, &played, correct)
        .map_err(|e| e.to_string())
}

/// The lines whose lesson was finished, as written by the frontend.
#[tauri::command(async)]
#[specta::specta]
pub fn trainer_lessons(guide: u32, app: tauri::AppHandle) -> Result<Vec<String>, String> {
    lessons(&app_db(&app)?, guide).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_finish_lesson(
    guide: u32,
    line: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    finish_lesson(&app_db(&app)?, guide, &line).map_err(|e| e.to_string())
}

/// Stockfish's look at each position of a game, as written by the frontend (src/review).
#[tauri::command(async)]
#[specta::specta]
pub fn trainer_game_review(id: String, app: tauri::AppHandle) -> Result<Option<String>, String> {
    game_review(&app_db(&app)?, &id).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_save_game_review(
    id: String,
    review: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    save_game_review(&app_db(&app)?, &id, &review).map_err(|e| e.to_string())
}

/// The ids of the games that have a saved review.
#[tauri::command(async)]
#[specta::specta]
pub fn trainer_reviewed_games(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    reviewed_games(&app_db(&app)?).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_puzzles(app: tauri::AppHandle) -> Result<TrainerPuzzles, String> {
    puzzles(&app_db(&app)?).map_err(|e| e.to_string())
}

#[tauri::command(async)]
#[specta::specta]
pub fn trainer_save_puzzle(
    puzzle: i32,
    correct: bool,
    rating: Option<i32>,
    missed: Option<String>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    save_puzzle(
        &mut app_db(&app)?,
        puzzle,
        correct,
        rating,
        missed.as_deref(),
    )
    .map_err(|e| e.to_string())
}

/// Asks once per `id`; after that the saved answer is returned. `search` allows web search.
#[tauri::command]
#[specta::specta]
pub async fn trainer_ask_claude(
    id: String,
    model: String,
    system: String,
    prompt: String,
    schema: String,
    search: bool,
    app: tauri::AppHandle,
) -> Result<String, String> {
    if let Some(answer) = saved_answer(&app_db(&app)?, &id).map_err(|e| e.to_string())? {
        return Ok(answer);
    }
    let answer = claude::ask(&model, &system, &prompt, &schema, search).await?;
    save_answer(&app_db(&app)?, &id, &answer).map_err(|e| e.to_string())?;
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_survives_reopening_and_reimporting() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("trainer.db");
        let mut db = open(&path).unwrap();
        let id = add_guide(&db, "Guide", "white", "1. e4 *", "[0]").unwrap();
        save_review(&mut db, id, "pos|e4", "first", "d4", false).unwrap();
        save_review(&mut db, id, "pos|e4", "second", "e4", true).unwrap();
        drop(db);

        let db = open(&path).unwrap();
        assert_eq!(
            add_guide(&db, "Again", "white", "1. e4 *", "[]").unwrap(),
            id
        );
        assert_ne!(
            add_guide(&db, "Guide", "black", "1. e4 *", "[0]").unwrap(),
            id
        );
        assert_eq!(guides(&db).unwrap()[0].chapters, "[0]");
        assert_eq!(cards(&db, id).unwrap()["pos|e4"], "second");
        let log: u32 = db
            .query_row("SELECT count(*) FROM reviews", [], |r| r.get(0))
            .unwrap();
        assert_eq!(log, 2);
    }

    #[test]
    fn missed_puzzles_stay_until_they_are_known() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = open(&dir.path().join("trainer.db")).unwrap();
        assert_eq!(puzzles(&db).unwrap().rating, None);
        save_puzzle(&mut db, 7, false, Some(960), Some("first")).unwrap();
        save_puzzle(&mut db, 8, true, Some(990), None).unwrap();
        save_puzzle(&mut db, 7, true, None, Some("second")).unwrap();
        let state = puzzles(&db).unwrap();
        assert_eq!((state.rating, state.tried, state.solved), (Some(990), 2, 1));
        assert_eq!(state.missed, ["second"]);
        save_puzzle(&mut db, 7, true, None, None).unwrap();
        assert!(puzzles(&db).unwrap().missed.is_empty());
    }

    #[test]
    fn deleting_a_guide_removes_only_its_progress() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = open(&dir.path().join("trainer.db")).unwrap();
        let a = add_guide(&db, "A", "white", "1. e4 *", "[0]").unwrap();
        let b = add_guide(&db, "B", "white", "1. d4 *", "[0]").unwrap();
        for id in [a, b] {
            save_review(&mut db, id, "pos|m", "card", "m", true).unwrap();
            finish_lesson(&db, id, "e4 e5").unwrap();
            finish_lesson(&db, id, "e4 e5").unwrap();
            add_extra(&db, id, "1. e4 c5 *").unwrap();
            add_extra(&db, id, "1. e4 c5 *").unwrap();
        }
        db.execute("DELETE FROM guides WHERE id = ?1", [a]).unwrap();
        assert!(cards(&db, a).unwrap().is_empty());
        let left = guides(&db).unwrap();
        assert_eq!((left.len(), left[0].id, left[0].extras.len()), (1, b, 1));
        assert_eq!(left[0].extras[0].pgn, "1. e4 c5 *");
        let extras: u32 = db
            .query_row("SELECT count(*) FROM extra_lessons", [], |r| r.get(0))
            .unwrap();
        assert_eq!(extras, 1);
        assert_eq!(cards(&db, b).unwrap().len(), 1);
        assert_eq!(game_review(&db, "lichess:a").unwrap(), None);
        save_game_review(&db, "lichess:a", "[]").unwrap();
        save_game_review(&db, "lichess:a", "[1]").unwrap();
        assert_eq!(
            game_review(&db, "lichess:a").unwrap().as_deref(),
            Some("[1]")
        );
        assert_eq!(reviewed_games(&db).unwrap(), ["lichess:a"]);
        assert_eq!(saved_answer(&db, "pos").unwrap(), None);
        save_answer(&db, "pos", "first").unwrap();
        save_answer(&db, "pos", "second").unwrap();
        assert_eq!(saved_answer(&db, "pos").unwrap().as_deref(), Some("second"));
        assert!(lessons(&db, a).unwrap().is_empty());
        assert_eq!(lessons(&db, b).unwrap(), ["e4 e5"]);
    }
}
