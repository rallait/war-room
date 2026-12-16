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
  db.exec('PRAGMA busy_timeout=5000');     // 外部进程（init-forces 等）占用时等待而不是直接抛 SQLITE_BUSY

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
  if (!r) return null;
  // 单个损坏的 KV 不应拖垮整个 /api/bootstrap
  try { return JSON.parse(r.v); }
  catch (e) {
    console.warn(`[db] KV "${k}" JSON 解析失败，按空值处理: ${e.message}`);
    return null;
  }
}
// 数组型 KV 读取：兼容旧存档里"把 JSON.stringify 结果再存一次"的双重编码
export function getKVList(k) {
  const v = getKV(k);
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try { const p = JSON.parse(v); if (Array.isArray(p)) return p; } catch {}
  }
  return [];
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
  // 只保留最近 200 回合的数据库存档，避免长期运行后单库无限膨胀
  db.prepare('DELETE FROM saves WHERE id <= (SELECT id FROM saves ORDER BY id DESC LIMIT 1 OFFSET 200)').run();
}

export function recentSaves(n = 10) {
  return db.prepare('SELECT * FROM saves ORDER BY id DESC LIMIT ?').all(n);
}

// ========== 事务批量变更 ==========
// 支持嵌套：内层用 SAVEPOINT，避免 "cannot start a transaction within a transaction"
let txDepth = 0;
export function transaction(fn) {
  if (txDepth > 0) {
    const sp = `sp_${txDepth}`;
    db.exec(`SAVEPOINT ${sp}`);
    txDepth++;
    try {
      const r = fn();
      db.exec(`RELEASE ${sp}`);
      txDepth--;
      return r;
    } catch (e) {
      try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); }
      catch (e2) { console.error('[db] 回滚保存点失败:', e2.message); }
      txDepth--;
      throw e;
    }
  }
  db.exec('BEGIN IMMEDIATE');
  txDepth = 1;
  try {
    const r = fn();
    db.exec('COMMIT');
    txDepth = 0;
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); }
    catch (e2) { console.error('[db] 回滚失败:', e2.message); }
    txDepth = 0;
    throw e;
  }
}

export function raw(sql, ...params) {
  return db.prepare(sql).all(...params);
}
export function rawExec(sql, ...params) {
  return db.prepare(sql).run(...params);
}
