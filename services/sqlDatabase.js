const fs = require('fs');
const path = require('path');

const dbFilePath = path.join(__dirname, '..', 'data', 'spend_logs_db.json');

// Ensure data directory exists
const dataDir = path.dirname(dbFilePath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

let spendLogsTable = [];

function loadFromDisk() {
  try {
    if (fs.existsSync(dbFilePath)) {
      const raw = fs.readFileSync(dbFilePath, 'utf8');
      spendLogsTable = JSON.parse(raw);
    }
  } catch (err) {
    console.error('Error loading SQL database file:', err.message);
    spendLogsTable = [];
  }
}

function saveToDisk() {
  try {
    fs.writeFileSync(dbFilePath, JSON.stringify(spendLogsTable, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving SQL database file:', err.message);
  }
}

async function initDatabase() {
  loadFromDisk();
  console.log(`Pure JS SQL Database initialized (${spendLogsTable.length} existing records).`);
}

async function clearSpendLogs() {
  spendLogsTable = [];
  saveToDisk();
}

async function insertSpendLogs(rows) {
  let insertedCount = 0;
  rows.forEach((row) => {
    const units = parseInt(row.billed_units || row.units || 1, 10);
    const rate = parseFloat(row.billed_rate || row.unit_rate || row.rate || 0);
    const total = parseFloat(row.total_amount || row.total || (units * rate));

    const entry = {
      id: spendLogsTable.length + 1,
      vendor_name: (row.vendor_name || row.vendor || 'Unknown Vendor').trim(),
      invoice_id: (row.invoice_id || row.invoice || `INV-${Math.floor(1000 + Math.random() * 9000)}`).trim(),
      quarter: (row.quarter || 'Q3').trim().toUpperCase(),
      billing_date: row.billing_date || row.date || new Date().toISOString().split('T')[0],
      item_description: (row.item_description || row.description || 'Service Fee').trim(),
      billed_units: units,
      billed_rate: rate,
      total_amount: total,
      created_at: new Date().toISOString()
    };

    spendLogsTable.push(entry);
    insertedCount++;
  });

  saveToDisk();
  return insertedCount;
}

async function getAllSpendLogs() {
  return spendLogsTable;
}

async function executeSqlQuery(sqlString, params = []) {
  // Simple SQL Parser & Executor for SELECT queries
  const sql = sqlString.trim();

  let filtered = [...spendLogsTable];

  // Apply WHERE clause if vendor_name or quarter filtering is present
  if (/WHERE/i.test(sql)) {
    const vendorMatch = sql.match(/vendor_name\s*LIKE\s*'%([^%]+)%'|vendor_name\s*=\s*'([^']+)'/i);
    const quarterMatch = sql.match(/quarter\s*=\s*'([^']+)'|quarter\s*LIKE\s*'%([^%]+)%'|quarter\s*=\s*LOWER\('([^']+)'\)/i);

    const vendorFilter = vendorMatch ? (vendorMatch[1] || vendorMatch[2] || '').toLowerCase() : null;
    const quarterFilter = quarterMatch ? (quarterMatch[1] || quarterMatch[2] || quarterMatch[3] || '').toLowerCase() : null;

    filtered = filtered.filter(row => {
      let matches = true;
      if (vendorFilter) {
        matches = matches && row.vendor_name.toLowerCase().includes(vendorFilter);
      }
      if (quarterFilter) {
        matches = matches && row.quarter.toLowerCase() === quarterFilter;
      }
      return matches;
    });
  }

  // Handle Aggregations (GROUP BY item_description or global aggregate)
  if (/SUM|AVG|COUNT|GROUP BY/i.test(sql)) {
    const groups = {};

    filtered.forEach(row => {
      const key = row.item_description || 'General Services';
      if (!groups[key]) {
        groups[key] = {
          vendor_name: row.vendor_name,
          quarter: row.quarter,
          item_description: key,
          invoice_count: 0,
          total_units: 0,
          sum_rate: 0,
          total_spent: 0,
          min_rate: Infinity,
          max_rate: -Infinity
        };
      }

      groups[key].invoice_count += 1;
      groups[key].total_units += row.billed_units;
      groups[key].sum_rate += row.billed_rate;
      groups[key].total_spent += row.total_amount;
      if (row.billed_rate < groups[key].min_rate) groups[key].min_rate = row.billed_rate;
      if (row.billed_rate > groups[key].max_rate) groups[key].max_rate = row.billed_rate;
    });

    return Object.values(groups).map(g => ({
      vendor_name: g.vendor_name,
      quarter: g.quarter,
      item_description: g.item_description,
      invoice_count: g.invoice_count,
      total_units: g.total_units,
      avg_billed_rate: g.invoice_count > 0 ? (g.sum_rate / g.invoice_count) : 0,
      actual_billed_rate: g.invoice_count > 0 ? (g.sum_rate / g.invoice_count) : 0,
      billed_rate: g.invoice_count > 0 ? (g.sum_rate / g.invoice_count) : 0,
      min_billed_rate: g.min_rate,
      max_billed_rate: g.max_rate,
      total_spent: g.total_spent,
      total_amount: g.total_spent
    }));
  }

  return filtered;
}

async function getVendorQuarterSummary(vendorName, quarter) {
  const vLower = (vendorName || '').toLowerCase().trim();
  const qUpper = (quarter || 'Q3').toUpperCase().trim();

  const matching = spendLogsTable.filter(row => {
    return row.vendor_name.toLowerCase().includes(vLower) &&
           row.quarter.toUpperCase() === qUpper;
  });

  if (matching.length === 0) {
    return [];
  }

  const groups = {};
  matching.forEach(row => {
    const key = row.item_description;
    if (!groups[key]) {
      groups[key] = {
        vendor_name: row.vendor_name,
        quarter: row.quarter,
        item_description: key,
        invoice_count: 0,
        total_units: 0,
        sum_rate: 0,
        total_spent: 0
      };
    }
    groups[key].invoice_count += 1;
    groups[key].total_units += row.billed_units;
    groups[key].sum_rate += row.billed_rate;
    groups[key].total_spent += row.total_amount;
  });

  return Object.values(groups).map(g => ({
    vendor_name: g.vendor_name,
    quarter: g.quarter,
    item_description: g.item_description,
    invoice_count: g.invoice_count,
    total_units: g.total_units,
    avg_billed_rate: g.sum_rate / g.invoice_count,
    actual_billed_rate: g.sum_rate / g.invoice_count,
    total_spent: g.total_spent
  }));
}

module.exports = {
  initDatabase,
  clearSpendLogs,
  insertSpendLogs,
  getAllSpendLogs,
  executeSqlQuery,
  getVendorQuarterSummary
};
