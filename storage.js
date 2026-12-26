import { DatabaseSync } from "node:sqlite";
import pg from "pg";

const postgresSchema = `
  CREATE TABLE IF NOT EXISTS users(
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email TEXT UNIQUE, salt TEXT, password BYTEA, state TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions(
    hash TEXT PRIMARY KEY, uid INTEGER REFERENCES users(id), expires BIGINT NOT NULL
  );`;

export async function openStore(
  { DATABASE_URL, DB_PATH, REQUIRE_POSTGRES } = process.env,
) {
  if (!DATABASE_URL && REQUIRE_POSTGRES === "1") {
    throw new Error("Persistent storage requires DATABASE_URL");
  }
  const backend = DATABASE_URL
    ? await postgres(DATABASE_URL)
    : await sqlite(DB_PATH || "twiggy.db");
  const { query } = backend;
  return {
    kind: backend.kind,
    close: backend.close,
    async insert(state, email = null, salt = null, password = null) {
      const row = await query(
        "INSERT INTO users(email,salt,password,state) VALUES($1,$2,$3,$4) RETURNING id",
        [email, salt, password, JSON.stringify(state)],
      );
      return row.id;
    },
    account: (email) =>
      query("SELECT id,salt,password FROM users WHERE email=$1", [email]),
    saveSession: (hash, uid, expires) =>
      query("INSERT INTO sessions(hash,uid,expires) VALUES($1,$2,$3)", [
        hash,
        uid,
        expires,
      ]),
    session: (hash) =>
      query("SELECT uid,expires FROM sessions WHERE hash=$1 AND expires>$2", [
        hash,
        Date.now(),
      ]),
    revoke: (hash) => query("DELETE FROM sessions WHERE hash=$1", [hash]),
    async read(id) {
      return JSON.parse(
        (await query("SELECT state FROM users WHERE id=$1", [id])).state,
      );
    },
    // Callbacks are synchronous. Return their result only after a successful commit.
    transact: backend.transact,
  };
}

async function sqlite(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA journal_mode=WAL;" +
      postgresSchema
        .replace(" GENERATED ALWAYS AS IDENTITY", "")
        .replace("BYTEA", "BLOB"),
  );
  function query(sql, params) {
    // SQLite numbers ?1, ?2, ... as named parameters, so use positional ?.
    const values = [];
    const statement = sql.replace(/\$(\d+)/g, (_, i) => {
      values.push(params[Number(i) - 1]);
      return "?";
    });
    return db.prepare(statement).get(...values);
  }
  return {
    kind: "sqlite",
    close: () => db.close(),
    query,
    transact(id, fn) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const { state } = query("SELECT state FROM users WHERE id=$1", [id]);
        const user = JSON.parse(state);
        const result = fn(user);
        const updated = JSON.stringify(user);
        if (state !== updated)
          query("UPDATE users SET state=$1 WHERE id=$2", [updated, id]);
        db.exec("COMMIT");
        return result;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

async function postgres(connectionString) {
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    url.searchParams.set("sslmode", "verify-full");
  }
  const pool = new pg.Pool({
    connectionString: url.href,
    max: 5,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });
  pool.on("error", () => console.warn("Postgres closed an idle connection"));
  try {
    await pool.query(postgresSchema);
  } catch {
    await pool.end();
    throw new Error("Cannot initialize Postgres. Check the database settings.");
  }
  return {
    kind: "postgres",
    close: () => pool.end(),
    query: async (sql, params) => (await pool.query(sql, params)).rows[0],
    async transact(id, fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          "SELECT state FROM users WHERE id=$1 FOR UPDATE",
          [id],
        );
        const user = JSON.parse(rows[0].state);
        const result = fn(user);
        const state = JSON.stringify(user);
        if (state !== rows[0].state)
          await client.query("UPDATE users SET state=$1 WHERE id=$2", [
            state,
            id,
          ]);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}
