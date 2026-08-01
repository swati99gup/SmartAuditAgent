const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { logUserLoginEvent, saveUserAccountToMongo } = require('./mongoLogger');

const usersFilePath = path.join(__dirname, '..', 'data', 'users.json');
const JWT_SECRET = process.env.JWT_SECRET || 'vendor_audit_agent_super_secret_jwt_key_2026';

let usersList = [];

function loadUsers() {
  try {
    if (fs.existsSync(usersFilePath)) {
      const raw = fs.readFileSync(usersFilePath, 'utf8');
      usersList = JSON.parse(raw);
    }
  } catch (err) {
    console.error('Error loading users file:', err.message);
    usersList = [];
  }
}

function saveUsers() {
  try {
    const dataDir = path.dirname(usersFilePath);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(usersFilePath, JSON.stringify(usersList, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving users file:', err.message);
  }
}

async function initUserStore() {
  loadUsers();
  console.log(`UserStore initialized (${usersList.length} users registered).`);

  // Sync existing users into MongoDB Atlas if connected
  for (const u of usersList) {
    await saveUserAccountToMongo(u);
  }
}

function generateToken(user) {
  return jwt.sign(
    {
      id: user.id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl,
      authProvider: user.authProvider || 'local'
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return null;
  }
}

function findUserByEmail(email) {
  if (!email) return null;
  return usersList.find(u => u.email.toLowerCase() === email.toLowerCase().trim());
}

function findUserById(id) {
  return usersList.find(u => u.id === id);
}

async function registerUser({ name, email, password }) {
  const cleanEmail = email.toLowerCase().trim();
  const existing = findUserByEmail(cleanEmail);
  if (existing) {
    throw new Error('An account with this email address already exists.');
  }

  const salt = await bcrypt.genSalt(10);
  const passwordHash = await bcrypt.hash(password, salt);

  const newUser = {
    id: `usr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    name: name.trim(),
    email: cleanEmail,
    passwordHash,
    avatarUrl: `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(name.trim())}`,
    authProvider: 'local',
    createdAt: new Date().toISOString()
  };

  usersList.push(newUser);
  saveUsers();

  // Save user account & login event to MongoDB Atlas
  await saveUserAccountToMongo(newUser);
  await logUserLoginEvent(newUser, 'SIGNUP_SUCCESS');

  const token = generateToken(newUser);
  return { user: sanitizeUser(newUser), token };
}

async function loginUser({ email, password }) {
  const cleanEmail = email.toLowerCase().trim();
  const user = findUserByEmail(cleanEmail);
  if (!user) {
    throw new Error('Invalid email or password.');
  }

  if (user.authProvider === 'google' && !user.passwordHash) {
    throw new Error('This account was registered via Google Sign-In. Please click "Sign in with Google".');
  }

  const isMatch = await bcrypt.compare(password, user.passwordHash);
  if (!isMatch) {
    throw new Error('Invalid email or password.');
  }

  // Save user account & login event to MongoDB Atlas
  await saveUserAccountToMongo(user);
  await logUserLoginEvent(user, 'LOGIN_SUCCESS');

  const token = generateToken(user);
  return { user: sanitizeUser(user), token };
}

async function handleGoogleAuth({ googleId, email, name, avatarUrl }) {
  const cleanEmail = email.toLowerCase().trim();
  let user = findUserByEmail(cleanEmail);

  if (!user) {
    user = {
      id: `usr_google_${Date.now()}`,
      name: name || 'Google User',
      email: cleanEmail,
      googleId: googleId || `g_${Date.now()}`,
      avatarUrl: avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(cleanEmail)}`,
      authProvider: 'google',
      createdAt: new Date().toISOString()
    };
    usersList.push(user);
    saveUsers();
  } else if (!user.googleId && googleId) {
    user.googleId = googleId;
    if (avatarUrl) user.avatarUrl = avatarUrl;
    user.authProvider = 'google';
    saveUsers();
  }

  // Save user account & login event to MongoDB Atlas
  await saveUserAccountToMongo(user);
  await logUserLoginEvent(user, 'GOOGLE_LOGIN_SUCCESS');

  const token = generateToken(user);
  return { user: sanitizeUser(user), token };
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl,
    authProvider: user.authProvider,
    createdAt: user.createdAt
  };
}

module.exports = {
  initUserStore,
  registerUser,
  loginUser,
  handleGoogleAuth,
  verifyToken,
  findUserById,
  findUserByEmail,
  sanitizeUser
};
