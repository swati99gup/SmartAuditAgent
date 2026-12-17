const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const {
  logUserLoginEvent,
  saveUserAccountToMongo,
  findMongoUserByEmail,
  findMongoUserById
} = require('./mongoLogger');

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret === 'your_jwt_secret_key_here' || secret.length < 16) {
    throw new Error('JWT_SECRET is not configured properly. Set a strong JWT_SECRET in .env.');
  }
  return secret;
}

async function initUserStore() {
  getJwtSecret();
  console.log('UserStore initialized (strict JWT + MongoDB Atlas user accounts).');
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
    getJwtSecret(),
    { expiresIn: '7d' }
  );
}

function verifyToken(token) {
  try {
    return jwt.verify(token, getJwtSecret());
  } catch (err) {
    return null;
  }
}

async function findUserByEmail(email) {
  return await findMongoUserByEmail(email);
}

async function findUserById(id) {
  return await findMongoUserById(id);
}

async function registerUser({ name, email, password }) {
  const cleanEmail = email.toLowerCase().trim();
  const existing = await findUserByEmail(cleanEmail);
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

  await saveUserAccountToMongo(newUser);
  await logUserLoginEvent(newUser, 'SIGNUP_SUCCESS');

  const token = generateToken(newUser);
  return { user: sanitizeUser(newUser), token };
}

async function loginUser({ email, password }) {
  const cleanEmail = email.toLowerCase().trim();
  const user = await findUserByEmail(cleanEmail);
  if (!user) {
    throw new Error('Invalid email or password.');
  }

  if (user.authProvider === 'google' && !user.passwordHash) {
    throw new Error('This account was registered via Google Sign-In. Please click "Continue with Google".');
  }

  const isMatch = await bcrypt.compare(password, user.passwordHash);
  if (!isMatch) {
    throw new Error('Invalid email or password.');
  }

  await saveUserAccountToMongo(user);
  await logUserLoginEvent(user, 'LOGIN_SUCCESS');

  const token = generateToken(user);
  return { user: sanitizeUser(user), token };
}

async function handleGoogleAuth({ googleId, email, name, avatarUrl }) {
  const cleanEmail = email.toLowerCase().trim();
  let user = await findUserByEmail(cleanEmail);

  if (!user) {
    user = {
      id: `usr_google_${Date.now()}`,
      name: name || 'Google User',
      email: cleanEmail,
      googleId: googleId || '',
      avatarUrl: avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(cleanEmail)}`,
      authProvider: 'google',
      createdAt: new Date().toISOString()
    };
  } else {
    if (googleId) user.googleId = googleId;
    if (avatarUrl) user.avatarUrl = avatarUrl;
    if (name) user.name = name;
    user.authProvider = 'google';
  }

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
