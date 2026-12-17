// worldos/db.mjs — SQLite 数据层（Node 22+ 内置 node:sqlite，零依赖）
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

let db = null;

export function init(dbPath) {
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode=WAL');      // 追加写，快且支持并发
  db.exec('PRAGMA synchronous=NORMAL');     // 性能优先（掉电可能丢最后一回合，可接受）
  db.exec('PRAGMA cache_size=-32000');     // 32MB 内存缓存
  db.exec('PRAGMA foreign_keys=ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS kv (
      k TEXT PRIMARY KEY,
      v TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forces (
      id              TEXT PRIMARY KEY,
      faction         TEXT NOT NULL,
      name            TEXT NOT NULL,
      region_id       TEXT NOT NULL,
      divisions       INTEGER NOT NULL DEFAULT 4,
      equipment       REAL NOT NULL DEFAULT 0.6,
      readiness       REAL NOT NULL DEFAULT 0.5,
      supply_distance INTEGER NOT NULL DEFAULT 0,
      destroyed       INTEGER NOT NULL DEFAULT 0,
      created_at      INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_forces_faction ON forces(faction);
    CREATE INDEX IF NOT EXISTS idx_forces_region  ON forces(region_id);

    CREATE TABLE IF NOT EXISTS owners (
      region_id TEXT PRIMARY KEY,
      faction   TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS defense (
      region_id TEXT PRIMARY KEY,
      value     INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS events (
      id    INTEGER PRIMARY KEY AUTOINCREMENT,
      turn  INTEGER NOT NULL,
      clock TEXT,
      text  TEXT NOT NULL,
      at    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_turn ON events(turn);

    CREATE TABLE IF NOT EXISTS saves (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      turn       INTEGER NOT NULL,
      clock      TEXT,
      state_json TEXT NOT NULL,
      at         INTEGER NOT NULL
    );
  `);
}

export function close() { if (db) { db.close(); db = null; } }

// ========== 通用 KV（存 state 大对象、relations、cabinet 等）==========
export function getKV(k) {
  const r = db.prepare('SELECT v FROM kv WHERE k = ?').get(k);
  return r ? JSON.parse(r.v) : null;
}
export function setKV(k, v) {
  db.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').run(k, JSON.stringify(v));
}
export function deleteKV(k) {
  db.prepare('DELETE FROM kv WHERE k = ?').run(k);
}

// ========== Forces ==========
export function listForces(faction = null, includeDestroyed = false) {
  if (faction && includeDestroyed)
    return db.prepare('SELECT * FROM forces WHERE faction = ?').all(faction);
  if (faction)
    return db.prepare('SELECT * FROM forces WHERE faction = ? AND destroyed = 0').all(faction);
  if (includeDestroyed)
    return db.prepare('SELECT * FROM forces').all();
  return db.prepare('SELECT * FROM forces WHERE destroyed = 0').all();
}

export function upsertForce(f) {
  db.prepare(`INSERT OR REPLACE INTO forces
    (id, faction, name, region_id, divisions, equipment, readiness, supply_distance, destroyed, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    f.id, f.faction, f.name, f.region_id,
    f.divisions, f.equipment ?? 0.6, f.readiness ?? 0.5,
    f.supply_distance ?? 0, f.destroyed ?? 0,
    f.created_at || Date.now()
  );
}

export function updateForce(id, patch) {
  if (!patch || !Object.keys(patch).length) return;
  const sets = Object.keys(patch).map(k => `${k} = ?`).join(', ');
  const vals = [...Object.values(patch), id];
  db.prepare(`UPDATE forces SET ${sets} WHERE id = ?`).run(...vals);
}

export function moveForce(id, toRegion) {
  db.prepare('UPDATE forces SET region_id = ? WHERE id = ?').run(toRegion, id);
}

export function destroyForce(id) {
  db.prepare('UPDATE forces SET destroyed = 1 WHERE id = ?').run(id);
}

export function removeForce(id) {
  db.prepare('DELETE FROM forces WHERE id = ?').run(id);
}

export function getForceFiresAtRegion(regionId, faction) {
  return db.prepare('SELECT * FROM forces WHERE region_id = ? AND faction = ? AND destroyed = 0').all(regionId, faction);
}

// ========== Owners ==========
export function setOwner(regionId, faction, ts = Date.now()) {
  db.prepare('INSERT OR REPLACE INTO owners (region_id, faction, updated_at) VALUES (?, ?, ?)').run(regionId, faction, ts);
}

export function getOwner(regionId) {
  const r = db.prepare('SELECT faction FROM owners WHERE region_id = ?').get(regionId);
  return r?.faction || null;
}

export function listOwnersByFaction(faction) {
  return db.prepare('SELECT region_id FROM owners WHERE faction = ?').all(faction).map(r => r.region_id);
}

// ========== Defense ==========
export function setDefense(regionId, value) {
  db.prepare('INSERT OR REPLACE INTO defense (region_id, value) VALUES (?, ?)').run(regionId, value);
}

export function getDefense(regionId) {
  const r = db.prepare('SELECT value FROM defense WHERE region_id = ?').get(regionId);
  return r?.value ?? 25;
}

// ========== Events ==========
export function insertEvent(turn, clock, text, ts = Date.now()) {
  db.prepare('INSERT INTO events (turn, clock, text, at) VALUES (?, ?, ?, ?)').run(turn, clock, text, ts);
}

export function recentEvents(n = 20) {
  return db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(n).reverse();
}

// ========== Saves ==========
export function insertSave(turn, clock, stateJson, ts = Date.now()) {
  db.prepare('INSERT INTO saves (turn, clock, state_json, at) VALUES (?, ?, ?, ?)').run(turn, clock, stateJson, ts);
}

export function recentSaves(n = 10) {
  return db.prepare('SELECT * FROM saves ORDER BY id DESC LIMIT ?').all(n);
}

// ========== 事务批量变更 ==========
// 支持嵌套：已在外层事务里时直接执行（由外层统一提交/回滚）
let txDepth = 0;
export function transaction(fn) {
  if (txDepth > 0) return fn();
  txDepth++;
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  } finally {
    txDepth--;
  }
}

export function raw(sql, ...params) {
  return db.prepare(sql).all(...params);
}
export function rawExec(sql, ...params) {
  return db.prepare(sql).run(...params);
}
