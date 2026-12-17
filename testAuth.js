require('dotenv').config();
const { initMongo } = require('./services/mongoLogger');
const { initUserStore, registerUser, loginUser, handleGoogleAuth, verifyToken } = require('./services/userStore');

async function runAuthTests() {
  console.log('====================================================');
  console.log('RUNNING AUTHENTICATION & GOOGLE OAUTH SUITE');
  console.log('====================================================');

  // 1. Initialize MongoDB Atlas & UserStore
  console.log('\n[1/5] Connecting MongoDB Atlas & Initializing User Store...');
  await initMongo();
  await initUserStore();
  console.log('✅ User Store initialized cleanly.');

  // 2. Test User Registration (Signup)
  console.log('\n[2/5] Testing User Registration (Signup)...');
  const testEmail = `auditor_${Date.now()}@testenterprise.com`;
  const signupResult = await registerUser({
    name: 'Sarah Connor',
    email: testEmail,
    password: 'SecurePassword2026!'
  });

  console.log(`✅ Registration successful! User ID: ${signupResult.user.id}, Name: ${signupResult.user.name}`);
  console.log(`   JWT Token generated: ${signupResult.token.substring(0, 30)}...`);

  // 3. Test User Login
  console.log('\n[3/5] Testing User Login...');
  const loginResult = await loginUser({
    email: testEmail,
    password: 'SecurePassword2026!'
  });
  console.log(`✅ Login successful! Logged in user: ${loginResult.user.email}`);

  // Test invalid password rejection
  try {
    await loginUser({ email: testEmail, password: 'WrongPassword' });
    console.error('❌ Failed: Invalid password was accepted!');
    process.exit(1);
  } catch (err) {
    console.log(`✅ Rejected invalid password correctly: "${err.message}"`);
  }

  // 4. Test Google OAuth Sign-In Flow
  console.log('\n[4/5] Testing Google OAuth Sign-In...');
  const googleAuthResult = await handleGoogleAuth({
    googleId: 'google_sub_id_99887766',
    email: 'google.compliance.officer@gmail.com',
    name: 'Google Compliance Officer',
    avatarUrl: 'https://lh3.googleusercontent.com/a/default-avatar'
  });

  console.log(`✅ Google OAuth successful! User ID: ${googleAuthResult.user.id}, Auth Provider: ${googleAuthResult.user.authProvider}`);
  console.log(`   User Avatar: ${googleAuthResult.user.avatarUrl}`);

  // 5. Test JWT Token Verification
  console.log('\n[5/5] Testing JWT Token Verification...');
  const decodedPayload = verifyToken(googleAuthResult.token);
  if (decodedPayload && decodedPayload.email === 'google.compliance.officer@gmail.com') {
    console.log(`✅ JWT Payload verified! Email: ${decodedPayload.email}`);
  } else {
    console.error('❌ Failed to verify JWT token!');
    process.exit(1);
  }

  console.log('\n====================================================');
  console.log('✅ ALL AUTHENTICATION TESTS PASSED SUCCESSFULLY!');
  console.log('====================================================');
  process.exit(0);
}

runAuthTests().catch(err => {
  console.error('Auth Test Suite Failed:', err);
  process.exit(1);
});
