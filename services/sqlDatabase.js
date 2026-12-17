const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const dbFilePath = path.join(__dirname, '..', 'data', 'spend_logs.db');

let db = null;

function ensureDataDir() {
  const dataDir = path.dirname(dbFilePath);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

function getDb() {
  if (!db) {
    throw new Error('SQLite database has not been initialized. Call initDatabase() first.');
  }
  return db;
}

function runAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDb().run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function allAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDb().all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows || []);
    });
  });
}

function getAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDb().get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row || null);
    });
  });
}

async function initDatabase() {
  ensureDataDir();

  if (!db) {
    db = await new Promise((resolve, reject) => {
      const instance = new sqlite3.Database(dbFilePath, (err) => {
        if (err) return reject(err);
        resolve(instance);
      });
    });
  }

  await runAsync(`
    CREATE TABLE IF NOT EXISTS spend_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_name TEXT NOT NULL,
      invoice_id TEXT NOT NULL,
      quarter TEXT NOT NULL,
      billing_date TEXT,
      item_description TEXT NOT NULL,
      billed_units INTEGER NOT NULL,
      billed_rate REAL NOT NULL,
      total_amount REAL NOT NULL,
      created_at TEXT NOT NULL
    )
  `);

  await runAsync(`
    CREATE INDEX IF NOT EXISTS idx_spend_logs_vendor_quarter
    ON spend_logs (vendor_name, quarter)
  `);

  await runAsync(`
    CREATE TABLE IF NOT EXISTS contracts_meta (
      contract_id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      vendor_name TEXT NOT NULL,
      total_chunks INTEGER NOT NULL,
      uploaded_at TEXT NOT NULL
    )
  `);

  const countRow = await getAsync('SELECT COUNT(*) AS count FROM spend_logs');
  console.log(`SQLite Database initialized at ${dbFilePath} (${countRow ? countRow.count : 0} existing spend log records).`);
}

async function clearSpendLogs() {
  await runAsync('DELETE FROM spend_logs');
}

async function insertSpendLogs(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;

  const database = getDb();
  let insertedCount = 0;

  await runAsync('BEGIN TRANSACTION');
  try {
    const stmt = database.prepare(`
      INSERT INTO spend_logs (
        vendor_name, invoice_id, quarter, billing_date,
        item_description, billed_units, billed_rate, total_amount, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const row of rows) {
      const units = parseInt(row.billed_units || row.units || 1, 10) || 1;
      const rate = parseFloat(row.billed_rate || row.unit_rate || row.rate || 0) || 0;
      const parsedTotal = parseFloat(row.total_amount || row.total);
      const total = Number.isFinite(parsedTotal) ? parsedTotal : units * rate;

      const params = [
        String(row.vendor_name || row.vendor || 'Unknown Vendor').trim(),
        String(row.invoice_id || row.invoice || `INV-${Math.floor(1000 + Math.random() * 9000)}`).trim(),
        String(row.quarter || 'Q3').trim().toUpperCase(),
        String(row.billing_date || row.date || new Date().toISOString().split('T')[0]),
        String(row.item_description || row.description || 'Service Fee').trim(),
        units,
        rate,
        total,
        new Date().toISOString()
      ];

      await new Promise((resolve, reject) => {
        stmt.run(params, (err) => {
          if (err) return reject(err);
          insertedCount++;
          resolve();
        });
      });
    }

    await new Promise((resolve, reject) => {
      stmt.finalize((err) => (err ? reject(err) : resolve()));
    });

    await runAsync('COMMIT');
    return insertedCount;
  } catch (err) {
    await runAsync('ROLLBACK').catch(() => {});
    throw err;
  }
}

async function getAllSpendLogs() {
  return await allAsync('SELECT * FROM spend_logs ORDER BY id ASC');
}

async function getSpendLogCount() {
  const row = await getAsync('SELECT COUNT(*) AS count FROM spend_logs');
  return row ? row.count : 0;
}

async function executeSqlQuery(sqlString, params = []) {
  const cleaned = (sqlString || '').trim().replace(/;+\s*$/, '');
  if (!/^SELECT\b/i.test(cleaned) || cleaned.includes(';')) {
    throw new Error('Only single SELECT queries are permitted in executeSqlQuery.');
  }
  return await allAsync(cleaned, params);
}

async function getVendorQuarterSummary(vendorName, quarter) {
  const vLower = (vendorName || '').toLowerCase().trim();
  const qUpper = (quarter || 'Q3').toUpperCase().trim();

  return await allAsync(
    `
      SELECT
        vendor_name,
        quarter,
        item_description,
        COUNT(*) AS invoice_count,
        SUM(billed_units) AS total_units,
        AVG(billed_rate) AS avg_billed_rate,
        AVG(billed_rate) AS actual_billed_rate,
        MIN(billed_rate) AS min_billed_rate,
        MAX(billed_rate) AS max_billed_rate,
        SUM(total_amount) AS total_spent
      FROM spend_logs
      WHERE LOWER(vendor_name) LIKE ?
        AND UPPER(quarter) = ?
      GROUP BY vendor_name, quarter, item_description
      ORDER BY total_spent DESC
    `,
    [`%${vLower}%`, qUpper]
  );
}

// Contract metadata persistence helpers (used alongside Pinecone)
async function saveContractMeta({ contractId, filename, vendorName, totalChunks, uploadedAt }) {
  await runAsync(
    `
      INSERT OR REPLACE INTO contracts_meta (
        contract_id, filename, vendor_name, total_chunks, uploaded_at
      ) VALUES (?, ?, ?, ?, ?)
    `,
    [contractId, filename, vendorName || 'Unknown Vendor', totalChunks, uploadedAt || new Date().toISOString()]
  );
}

async function getContractMetas() {
  const rows = await allAsync(
    `
      SELECT
        contract_id AS contractId,
        filename,
        vendor_name AS vendorName,
        total_chunks AS totalChunks,
        uploaded_at AS uploadedAt
      FROM contracts_meta
      ORDER BY uploaded_at DESC
    `
  );
  return rows;
}

async function clearContractMetas() {
  await runAsync('DELETE FROM contracts_meta');
}

module.exports = {
  initDatabase,
  clearSpendLogs,
  insertSpendLogs,
  getAllSpendLogs,
  getSpendLogCount,
  executeSqlQuery,
  getVendorQuarterSummary,
  saveContractMeta,
  getContractMetas,
  clearContractMetas
};
