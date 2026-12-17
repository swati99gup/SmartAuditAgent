const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const csvParser = require('csv-parser');
const { OAuth2Client } = require('google-auth-library');
require('dotenv').config();

const { initDatabase, insertSpendLogs, getAllSpendLogs } = require('./services/sqlDatabase');
const { initVectorStore, ingestPdfBuffer, ingestRawText, getContractMetadataList } = require('./services/vectorStore');
const {
  initMongo,
  getComplianceLogs,
  getUserLoginHistory,
  getAllUserAccountsFromMongo
} = require('./services/mongoLogger');
const { runSmartAuditAgent } = require('./services/auditAgent');
const { seedAllSampleData } = require('./services/seedData');
const {
  initUserStore,
  registerUser,
  loginUser,
  handleGoogleAuth,
  verifyToken,
  sanitizeUser,
  findUserById
} = require('./services/userStore');

const app = express();
let PORT = parseInt(process.env.PORT || '3000', 10);

// Configure file uploads (Multer)
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
const upload = multer({ dest: uploadDir });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------------------
// CONFIG & PUBLIC ENDPOINTS
// ------------------------------------------------------------------
app.get('/api/config', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const isConfigured = clientId && !clientId.includes('your_google_client_id_here');
  res.json({
    googleClientId: isConfigured ? clientId : ''
  });
});

// ------------------------------------------------------------------
// AUTHENTICATION MIDDLEWARE
// ------------------------------------------------------------------
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please log in to access this feature.' });
  }

  const token = authHeader.split(' ')[1];
  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
  }

  req.user = decoded;
  next();
}

// ------------------------------------------------------------------
// AUTHENTICATION ROUTES & MONGO USER LOGINS
// ------------------------------------------------------------------
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const authResult = await registerUser({ name, email, password });
    res.json({ success: true, ...authResult });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const authResult = await loginUser({ email, password });
    res.json({ success: true, ...authResult });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential } = req.body;
    const googleClientId = process.env.GOOGLE_CLIENT_ID;

    if (!googleClientId || googleClientId.includes('your_google_client_id_here')) {
      return res.status(500).json({ error: 'GOOGLE_CLIENT_ID is not configured on the server.' });
    }

    if (!credential) {
      return res.status(400).json({ error: 'Missing Google ID token credential.' });
    }

    const oauthClient = new OAuth2Client(googleClientId);
    const ticket = await oauthClient.verifyIdToken({
      idToken: credential,
      audience: googleClientId
    });
    const payload = ticket.getPayload();

    if (!payload || !payload.email || !payload.email_verified) {
      return res.status(401).json({ error: 'Google account email is missing or not verified.' });
    }

    const authResult = await handleGoogleAuth({
      googleId: payload.sub,
      email: payload.email,
      name: payload.name || payload.email.split('@')[0],
      avatarUrl: payload.picture
    });

    res.json({ success: true, ...authResult });
  } catch (err) {
    console.error('Google OAuth verification failed:', err.message);
    res.status(401).json({ error: 'Google ID token verification failed: ' + err.message });
  }
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const user = await findUserById(req.user.id);
    if (!user) {
      return res.json({ success: true, user: req.user });
    }
    res.json({ success: true, user: sanitizeUser(user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/users', async (req, res) => {
  try {
    const users = await getAllUserAccountsFromMongo();
    res.json({ success: true, users });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/users/logins', async (req, res) => {
  try {
    const loginHistory = await getUserLoginHistory();
    res.json({ success: true, loginHistory });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ------------------------------------------------------------------
// PROTECTED DOMAIN API ROUTES
// ------------------------------------------------------------------
app.post('/api/upload/contract', requireAuth, upload.single('contractFile'), async (req, res) => {
  try {
    const file = req.file;
    const vendorName = req.body.vendorName || (file ? file.originalname.split('.')[0] : 'Vendor');

    if (!file) {
      if (req.body.contractText) {
        const meta = await ingestRawText(req.body.filename || 'contract.txt', req.body.contractText, { vendorName });
        return res.json({ success: true, message: 'Contract text ingested into Vector DB', meta });
      }
      return res.status(400).json({ error: 'No contract file or text provided' });
    }

    const buffer = fs.readFileSync(file.path);
    let result;

    if (file.originalname.endsWith('.pdf')) {
      result = await ingestPdfBuffer(buffer, file.originalname, { vendorName });
    } else {
      const text = buffer.toString('utf8');
      result = await ingestRawText(file.originalname, text, { vendorName });
    }

    fs.unlinkSync(file.path);

    res.json({
      success: true,
      message: `Successfully embedded contract into Vector DB (${result.chunkCount} chunks)`,
      filename: file.originalname,
      vendorName,
      chunkCount: result.chunkCount
    });
  } catch (err) {
    console.error('Error handling contract upload:', err);
    res.status(500).json({ error: err.message || 'Failed to ingest contract' });
  }
});

app.post('/api/upload/spend', requireAuth, upload.single('spendCsvFile'), async (req, res) => {
  try {
    const file = req.file;
    let rows = [];

    if (file) {
      const results = [];
      await new Promise((resolve, reject) => {
        fs.createReadStream(file.path)
          .pipe(csvParser())
          .on('data', (data) => results.push(data))
          .on('end', resolve)
          .on('error', reject);
      });
      rows = results;
      fs.unlinkSync(file.path);
    } else if (req.body.csvText) {
      const lines = req.body.csvText.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length > 1) {
        const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
        for (let i = 1; i < lines.length; i++) {
          const vals = lines[i].split(',').map(v => v.trim());
          const obj = {};
          headers.forEach((h, idx) => obj[h] = vals[idx] || '');
          rows.push(obj);
        }
      }
    } else if (Array.isArray(req.body.spendRows)) {
      rows = req.body.spendRows;
    } else {
      return res.status(400).json({ error: 'No CSV file or CSV spend rows provided' });
    }

    const insertedCount = await insertSpendLogs(rows);
    res.json({
      success: true,
      message: `Successfully loaded ${insertedCount} spend log entries into SQLite database`,
      insertedCount
    });
  } catch (err) {
    console.error('Error handling spend log upload:', err);
    res.status(500).json({ error: err.message || 'Failed to parse and load CSV spend logs' });
  }
});

app.post('/api/audit/query', requireAuth, async (req, res) => {
  try {
    const { question } = req.body;
    if (!question || question.trim().length === 0) {
      return res.status(400).json({ error: 'Question prompt is required.' });
    }

    const auditResult = await runSmartAuditAgent(question);
    res.json(auditResult);
  } catch (err) {
    console.error('Error running audit agent:', err);
    res.status(500).json({ error: err.message || 'Audit Agent execution failed' });
  }
});

app.get('/api/compliance/logs', async (req, res) => {
  try {
    const logs = await getComplianceLogs();
    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/contracts', async (req, res) => {
  try {
    const contracts = await getContractMetadataList();
    res.json({ success: true, contracts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/spend-logs', async (req, res) => {
  try {
    const rows = await getAllSpendLogs();
    res.json({ success: true, spendLogs: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/seed', requireAuth, async (req, res) => {
  try {
    const summary = await seedAllSampleData();
    res.json({ success: true, message: 'Sample contracts & spend logs loaded successfully!', summary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function startServer() {
  await initDatabase();
  await initMongo();
  await initUserStore();
  await initVectorStore();

  try {
    const autoSeedOverwrite = process.env.AUTO_SEED_ON_START === 'true';
    await seedAllSampleData({ onlyIfEmpty: !autoSeedOverwrite });
  } catch (e) {
    console.error('Auto seed error:', e);
  }

  const server = app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`Vendor Audit Agent App is running at http://localhost:${PORT}`);
    console.log(`=======================================================`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Port ${PORT} is busy. Trying fallback port ${PORT + 1}...`);
      PORT = PORT + 1;
      app.listen(PORT, () => {
        console.log(`=======================================================`);
        console.log(`Vendor Audit Agent App is running at http://localhost:${PORT}`);
        console.log(`=======================================================`);
      });
    } else {
      console.error('Server error:', err);
    }
  });
}

startServer();
