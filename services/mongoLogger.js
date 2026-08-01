const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');

const localLogsPath = path.join(__dirname, '..', 'data', 'mongo_compliance_logs.json');
const localUserLoginsPath = path.join(__dirname, '..', 'data', 'mongo_user_logins.json');

// 1. Audit Compliance Log Schema in MongoDB
const AuditLogSchema = new mongoose.Schema({
  auditId: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
  vendorName: { type: String, required: true },
  quarter: { type: String, required: true },
  question: { type: String, required: true },
  agreedRate: { type: String, required: true },
  billedRate: { type: String, required: true },
  overchargeAmount: { type: Number, required: true },
  totalUnits: { type: Number, required: true },
  financialImpact: { type: Number, required: true },
  status: { type: String, enum: ['VIOLATION_DETECTED', 'COMPLIANT', 'INCONCLUSIVE'], required: true },
  riskScore: { type: String, enum: ['HIGH', 'MEDIUM', 'LOW'], required: true },
  summaryText: { type: String, required: true },
  vectorMatches: { type: Array, default: [] },
  sqlQueryExecuted: { type: String, default: '' }
});

// 2. User Account Schema in MongoDB
const UserAccountSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String },
  avatarUrl: { type: String },
  authProvider: { type: String, default: 'local' },
  createdAt: { type: Date, default: Date.now },
  lastLoginAt: { type: Date, default: Date.now }
});

// 3. User Login History Schema in MongoDB
const UserLoginHistorySchema = new mongoose.Schema({
  loginId: { type: String, required: true },
  userId: { type: String, required: true },
  name: { type: String, required: true },
  email: { type: String, required: true },
  authProvider: { type: String, required: true },
  loginTimestamp: { type: Date, default: Date.now },
  ipAddress: { type: String, default: '127.0.0.1' },
  status: { type: String, default: 'SUCCESS' }
});

let AuditLogModel = null;
let UserAccountModel = null;
let UserLoginHistoryModel = null;
let isConnectedToMongo = false;

let inMemoryLogs = [];
let inMemoryUserLogins = [];

function loadLocalData() {
  try {
    if (fs.existsSync(localLogsPath)) {
      inMemoryLogs = JSON.parse(fs.readFileSync(localLogsPath, 'utf8'));
    }
    if (fs.existsSync(localUserLoginsPath)) {
      inMemoryUserLogins = JSON.parse(fs.readFileSync(localUserLoginsPath, 'utf8'));
    }
  } catch (err) {
    console.error('Error loading local Mongo fallback files:', err.message);
  }
}

function saveLocalUserLogins() {
  try {
    const dataDir = path.dirname(localUserLoginsPath);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(localUserLoginsPath, JSON.stringify(inMemoryUserLogins, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving local user logins file:', err.message);
  }
}

async function initMongo() {
  loadLocalData();
  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/vendor_compliance_db';

  try {
    await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 3000 });
    AuditLogModel = mongoose.model('AuditComplianceLog', AuditLogSchema);
    UserAccountModel = mongoose.model('UserAccount', UserAccountSchema);
    UserLoginHistoryModel = mongoose.model('UserLoginHistory', UserLoginHistorySchema);
    isConnectedToMongo = true;
    console.log('Successfully connected to MongoDB Atlas at:', mongoUri);
  } catch (err) {
    console.log('MongoDB Atlas connection skipped/unavailable. Utilizing local JSON MongoDB compliance & user login store.');
    isConnectedToMongo = false;
  }
}

// Save or Update User Account directly in MongoDB
async function saveUserAccountToMongo(user) {
  if (isConnectedToMongo && UserAccountModel) {
    try {
      await UserAccountModel.updateOne(
        { email: user.email.toLowerCase() },
        {
          $set: {
            userId: user.id,
            name: user.name,
            email: user.email.toLowerCase(),
            passwordHash: user.passwordHash || '',
            avatarUrl: user.avatarUrl,
            authProvider: user.authProvider || 'local',
            lastLoginAt: new Date()
          }
        },
        { upsert: true }
      );
      console.log(`Saved user account ${user.email} into MongoDB Atlas UserAccount collection.`);
    } catch (err) {
      console.error('Error saving user account to MongoDB Atlas:', err.message);
    }
  }
}

async function logAuditFinding(reportData) {
  const auditEntry = {
    auditId: `AUDIT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date(),
    vendorName: reportData.vendorName || 'Unknown Vendor',
    quarter: reportData.quarter || 'Q3',
    question: reportData.question || '',
    agreedRate: reportData.agreedRate || '$0',
    billedRate: reportData.billedRate || '$0',
    overchargeAmount: parseFloat(reportData.overchargeAmount || 0),
    totalUnits: parseInt(reportData.totalUnits || 0, 10),
    financialImpact: parseFloat(reportData.financialImpact || 0),
    status: reportData.status || 'VIOLATION_DETECTED',
    riskScore: reportData.riskScore || 'HIGH',
    summaryText: reportData.summaryText || '',
    vectorMatches: reportData.vectorMatches || [],
    sqlQueryExecuted: reportData.sqlQueryExecuted || ''
  };

  if (isConnectedToMongo && AuditLogModel) {
    try {
      const doc = new AuditLogModel(auditEntry);
      await doc.save();
      console.log(`Audit finding saved to MongoDB Atlas (ID: ${auditEntry.auditId})`);
      return auditEntry;
    } catch (err) {
      console.error('Error writing audit finding to MongoDB Atlas:', err.message);
    }
  }

  inMemoryLogs.unshift(auditEntry);
  return auditEntry;
}

// Log User Login Event to MongoDB Atlas
async function logUserLoginEvent(user, status = 'SUCCESS') {
  const loginEntry = {
    loginId: `LOGIN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    userId: user.id,
    name: user.name,
    email: user.email,
    authProvider: user.authProvider || 'local',
    loginTimestamp: new Date(),
    status
  };

  if (isConnectedToMongo && UserLoginHistoryModel) {
    try {
      const doc = new UserLoginHistoryModel(loginEntry);
      await doc.save();
      await saveUserAccountToMongo(user);
      console.log(`User login event recorded in MongoDB Atlas for ${user.email}`);
      return loginEntry;
    } catch (err) {
      console.error('Error saving user login event to MongoDB Atlas:', err.message);
    }
  }

  inMemoryUserLogins.unshift(loginEntry);
  saveLocalUserLogins();
  console.log(`User login event recorded in local MongoDB logger for ${user.email}`);
  return loginEntry;
}

async function getComplianceLogs() {
  if (isConnectedToMongo && AuditLogModel) {
    try {
      return await AuditLogModel.find().sort({ timestamp: -1 }).limit(50);
    } catch (err) {
      console.error('Error reading compliance logs from MongoDB Atlas:', err.message);
    }
  }
  return inMemoryLogs;
}

async function getUserLoginHistory() {
  if (isConnectedToMongo && UserLoginHistoryModel) {
    try {
      return await UserLoginHistoryModel.find().sort({ loginTimestamp: -1 }).limit(100);
    } catch (err) {
      console.error('Error reading user login history from MongoDB Atlas:', err.message);
    }
  }
  return inMemoryUserLogins;
}

async function getAllUserAccountsFromMongo() {
  if (isConnectedToMongo && UserAccountModel) {
    try {
      return await UserAccountModel.find().sort({ createdAt: -1 });
    } catch (err) {
      console.error('Error reading user accounts from MongoDB Atlas:', err.message);
    }
  }
  return [];
}

module.exports = {
  initMongo,
  saveUserAccountToMongo,
  logAuditFinding,
  logUserLoginEvent,
  getComplianceLogs,
  getUserLoginHistory,
  getAllUserAccountsFromMongo
};
