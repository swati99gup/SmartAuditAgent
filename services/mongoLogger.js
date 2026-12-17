const mongoose = require('mongoose');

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
  googleId: { type: String, default: '' },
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

function ensureMongoConnected() {
  if (!isConnectedToMongo || !AuditLogModel || !UserAccountModel || !UserLoginHistoryModel) {
    throw new Error('MongoDB Atlas is not connected. Call initMongo() with a valid MONGODB_URI in .env.');
  }
}

async function initMongo() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri || mongoUri.includes('<username>') || mongoUri.includes('<password>')) {
    throw new Error('MONGODB_URI is not configured. Set a real MongoDB Atlas URI in .env.');
  }

  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  AuditLogModel = mongoose.models.AuditComplianceLog || mongoose.model('AuditComplianceLog', AuditLogSchema);
  UserAccountModel = mongoose.models.UserAccount || mongoose.model('UserAccount', UserAccountSchema);
  UserLoginHistoryModel = mongoose.models.UserLoginHistory || mongoose.model('UserLoginHistory', UserLoginHistorySchema);
  isConnectedToMongo = true;
  console.log('Successfully connected to MongoDB Atlas.');
}

async function saveUserAccountToMongo(user) {
  ensureMongoConnected();
  await UserAccountModel.updateOne(
    { email: user.email.toLowerCase() },
    {
      $set: {
        userId: user.id,
        name: user.name,
        email: user.email.toLowerCase(),
        passwordHash: user.passwordHash || '',
        googleId: user.googleId || '',
        avatarUrl: user.avatarUrl,
        authProvider: user.authProvider || 'local',
        lastLoginAt: new Date()
      },
      $setOnInsert: {
        createdAt: user.createdAt ? new Date(user.createdAt) : new Date()
      }
    },
    { upsert: true }
  );
  console.log(`Saved user account ${user.email} into MongoDB Atlas UserAccount collection.`);
}

async function findMongoUserByEmail(email) {
  ensureMongoConnected();
  if (!email) return null;
  const doc = await UserAccountModel.findOne({ email: email.toLowerCase().trim() }).lean();
  if (!doc) return null;
  return {
    id: doc.userId,
    name: doc.name,
    email: doc.email,
    passwordHash: doc.passwordHash || '',
    googleId: doc.googleId || '',
    avatarUrl: doc.avatarUrl || '',
    authProvider: doc.authProvider || 'local',
    createdAt: doc.createdAt
  };
}

async function findMongoUserById(userId) {
  ensureMongoConnected();
  if (!userId) return null;
  const doc = await UserAccountModel.findOne({ userId }).lean();
  if (!doc) return null;
  return {
    id: doc.userId,
    name: doc.name,
    email: doc.email,
    passwordHash: doc.passwordHash || '',
    googleId: doc.googleId || '',
    avatarUrl: doc.avatarUrl || '',
    authProvider: doc.authProvider || 'local',
    createdAt: doc.createdAt
  };
}

async function logAuditFinding(reportData) {
  ensureMongoConnected();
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

  const doc = new AuditLogModel(auditEntry);
  await doc.save();
  console.log(`Audit finding saved to MongoDB Atlas (ID: ${auditEntry.auditId})`);
  return auditEntry;
}

async function logUserLoginEvent(user, status = 'SUCCESS') {
  ensureMongoConnected();
  const loginEntry = {
    loginId: `LOGIN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    userId: user.id,
    name: user.name,
    email: user.email,
    authProvider: user.authProvider || 'local',
    loginTimestamp: new Date(),
    status
  };

  const doc = new UserLoginHistoryModel(loginEntry);
  await doc.save();
  await saveUserAccountToMongo(user);
  console.log(`User login event recorded in MongoDB Atlas for ${user.email}`);
  return loginEntry;
}

async function getComplianceLogs() {
  ensureMongoConnected();
  return await AuditLogModel.find().sort({ timestamp: -1 }).limit(50);
}

async function getUserLoginHistory() {
  ensureMongoConnected();
  return await UserLoginHistoryModel.find().sort({ loginTimestamp: -1 }).limit(100);
}

async function getAllUserAccountsFromMongo() {
  ensureMongoConnected();
  return await UserAccountModel.find().sort({ createdAt: -1 });
}

module.exports = {
  initMongo,
  saveUserAccountToMongo,
  findMongoUserByEmail,
  findMongoUserById,
  logAuditFinding,
  logUserLoginEvent,
  getComplianceLogs,
  getUserLoginHistory,
  getAllUserAccountsFromMongo
};
