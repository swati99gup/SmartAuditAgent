document.addEventListener('DOMContentLoaded', () => {
  // Auth State
  let authToken = localStorage.getItem('audit_auth_token') || null;
  let currentUser = null;

  // DOM Elements - Auth Portal
  const authPortalOverlay = document.getElementById('authPortalOverlay');
  const tabAuthLogin = document.getElementById('tabAuthLogin');
  const tabAuthSignup = document.getElementById('tabAuthSignup');
  const loginForm = document.getElementById('loginForm');
  const signupForm = document.getElementById('signupForm');
  const loginEmail = document.getElementById('loginEmail');
  const loginPassword = document.getElementById('loginPassword');
  const loginError = document.getElementById('loginError');
  const signupName = document.getElementById('signupName');
  const signupEmail = document.getElementById('signupEmail');
  const signupPassword = document.getElementById('signupPassword');
  const signupError = document.getElementById('signupError');
  const googleSignInButton = document.getElementById('googleSignInButton');
  const googleAuthError = document.getElementById('googleAuthError');

  // DOM Elements - Navbar & Profile
  const userProfilePill = document.getElementById('userProfilePill');
  const userAvatarImg = document.getElementById('userAvatarImg');
  const userNameText = document.getElementById('userNameText');
  const userEmailText = document.getElementById('userEmailText');
  const btnLogout = document.getElementById('btnLogout');

  // DOM Elements - Main App
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabContents = document.querySelectorAll('.tab-content');
  const btnSeedData = document.getElementById('btnSeedData');
  const btnRunAudit = document.getElementById('btnRunAudit');
  const auditQueryInput = document.getElementById('auditQueryInput');
  const contractFileInput = document.getElementById('contractFileInput');
  const spendFileInput = document.getElementById('spendFileInput');
  
  // Pipeline Step Elements
  const stepACard = document.getElementById('stepACard');
  const stepBCard = document.getElementById('stepBCard');
  const stepCCard = document.getElementById('stepCCard');
  const agreedRateVal = document.getElementById('agreedRateVal');
  const vectorClauseText = document.getElementById('vectorClauseText');
  const billedRateVal = document.getElementById('billedRateVal');
  const sqlQueryText = document.getElementById('sqlQueryText');
  const varianceVal = document.getElementById('varianceVal');
  const volumeVal = document.getElementById('volumeVal');
  const financialImpactVal = document.getElementById('financialImpactVal');
  const llmSummaryOutput = document.getElementById('llmSummaryOutput');
  const complianceLogBody = document.getElementById('complianceLogBody');
  const contractsList = document.getElementById('contractsList');
  const spendTableBody = document.getElementById('spendTableBody');

  // Initialize Auth Check & Real Google OAuth Button
  checkExistingSession();
  initGoogleSignIn();

  // -------------------------------------------------------------
  // AUTHENTICATION LOGIC
  // -------------------------------------------------------------
  async function checkExistingSession() {
    if (!authToken) {
      showAuthPortal();
      return;
    }

    try {
      const res = await fetch('/api/auth/me', {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (data.success && data.user) {
        setLoggedInState(data.user, authToken);
      } else {
        logout();
      }
    } catch (err) {
      console.error('Session check error:', err);
      showAuthPortal();
    }
  }

  function setLoggedInState(user, token) {
    currentUser = user;
    authToken = token;
    localStorage.setItem('audit_auth_token', token);

    userNameText.innerText = user.name || 'Auditor';
    userEmailText.innerText = user.email || '';
    if (user.avatarUrl) userAvatarImg.src = user.avatarUrl;

    authPortalOverlay.classList.remove('active');

    refreshDataViews();
    refreshComplianceLogs();
  }

  function logout() {
    currentUser = null;
    authToken = null;
    localStorage.removeItem('audit_auth_token');
    showAuthPortal();
  }

  function showAuthPortal() {
    authPortalOverlay.classList.add('active');
  }

  // Auth Tabs
  tabAuthLogin.addEventListener('click', () => {
    tabAuthLogin.classList.add('active');
    tabAuthSignup.classList.remove('active');
    loginForm.classList.add('active');
    signupForm.classList.remove('active');
  });

  tabAuthSignup.addEventListener('click', () => {
    tabAuthSignup.classList.add('active');
    tabAuthLogin.classList.remove('active');
    signupForm.classList.add('active');
    loginForm.classList.remove('active');
  });

  // Handle Login Form
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.innerText = '';
    const email = loginEmail.value.trim();
    const password = loginPassword.value;

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (data.success) {
        setLoggedInState(data.user, data.token);
      } else {
        loginError.innerText = data.error || 'Login failed.';
      }
    } catch (err) {
      loginError.innerText = 'Network error. Please try again.';
    }
  });

  // Handle Signup Form
  signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    signupError.innerText = '';
    const name = signupName.value.trim();
    const email = signupEmail.value.trim();
    const password = signupPassword.value;

    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password })
      });
      const data = await res.json();
      if (data.success) {
        setLoggedInState(data.user, data.token);
      } else {
        signupError.innerText = data.error || 'Registration failed.';
      }
    } catch (err) {
      signupError.innerText = 'Network error. Please try again.';
    }
  });

  // Google Sign-In Callback (receives signed Google ID token credential)
  window.handleGoogleSignInResponse = async function(response) {
    if (!response || !response.credential) {
      if (googleAuthError) googleAuthError.innerText = 'Google Sign-In did not return a credential.';
      return;
    }

    if (googleAuthError) googleAuthError.innerText = '';
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential })
      });
      const data = await res.json();
      if (data.success) {
        setLoggedInState(data.user, data.token);
      } else if (googleAuthError) {
        googleAuthError.innerText = data.error || 'Google Sign-In verification failed.';
      }
    } catch (err) {
      console.error('Google Auth Error:', err);
      if (googleAuthError) googleAuthError.innerText = 'Network error during Google Sign-In.';
    }
  };

  async function initGoogleSignIn() {
    if (!googleSignInButton) return;
    try {
      const res = await fetch('/api/config');
      const cfg = await res.json();
      const clientId = cfg.googleClientId;

      if (!clientId) {
        if (googleAuthError) googleAuthError.innerText = 'Google OAuth Client ID is not configured on the server.';
        return;
      }

      const renderGoogleButton = (attempts = 0) => {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          window.google.accounts.id.initialize({
            client_id: clientId,
            callback: window.handleGoogleSignInResponse
          });
          window.google.accounts.id.renderButton(googleSignInButton, {
            theme: 'outline',
            size: 'large',
            width: 340,
            text: 'continue_with',
            shape: 'rectangular'
          });
        } else if (attempts < 25) {
          setTimeout(() => renderGoogleButton(attempts + 1), 200);
        } else if (googleAuthError) {
          googleAuthError.innerText = 'Could not load Google Sign-In SDK.';
        }
      };

      renderGoogleButton();
    } catch (err) {
      console.error('Failed to initialize Google Sign-In:', err);
      if (googleAuthError) googleAuthError.innerText = 'Failed to load Google OAuth configuration.';
    }
  }

  // Logout Button
  btnLogout.addEventListener('click', () => {
    logout();
  });

  // -------------------------------------------------------------
  // DASHBOARD UI LOGIC
  // -------------------------------------------------------------
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      const targetTab = document.getElementById(btn.dataset.tab);
      if (targetTab) targetTab.classList.add('active');
    });
  });

  window.setQuery = function(text) {
    auditQueryInput.value = text;
  };

  // Load Sample Data
  btnSeedData.addEventListener('click', async () => {
    btnSeedData.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Loading...`;
    try {
      const res = await fetch('/api/seed', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (data.success) {
        await refreshDataViews();
        alert('Sample contract PDFs and Q3 Spend Logs loaded successfully!');
      }
    } catch (err) {
      console.error('Error seeding data:', err);
    } finally {
      btnSeedData.innerHTML = `<i class="fa-solid fa-database"></i> Load Sample Data`;
    }
  });

  // PDF Contract Upload
  contractFileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('contractFile', file);
    formData.append('vendorName', file.name.split('.')[0]);

    try {
      const res = await fetch('/api/upload/contract', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` },
        body: formData
      });
      const data = await res.json();
      if (data.success) {
        alert(`Contract '${file.name}' embedded into Vector DB!`);
        refreshDataViews();
      } else {
        alert('Error: ' + data.error);
      }
    } catch (err) {
      console.error('Upload error:', err);
    }
  });

  // CSV Spend Log Upload
  spendFileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('spendCsvFile', file);

    try {
      const res = await fetch('/api/upload/spend', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` },
        body: formData
      });
      const data = await res.json();
      if (data.success) {
        alert(`Loaded ${data.insertedCount} spend logs into SQLite database!`);
        refreshDataViews();
      } else {
        alert('Error: ' + data.error);
      }
    } catch (err) {
      console.error('CSV upload error:', err);
    }
  });

  // Run Smart Audit Agent
  btnRunAudit.addEventListener('click', async () => {
    const question = auditQueryInput.value.trim();
    if (!question) return;

    btnRunAudit.disabled = true;
    btnRunAudit.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Auditing...`;

    stepACard.classList.add('active-step');
    stepBCard.classList.remove('active-step');
    stepCCard.classList.remove('active-step');

    agreedRateVal.innerText = 'Searching Vector DB...';
    vectorClauseText.innerText = 'Extracting PDF embeddings & matching pricing clauses...';

    try {
      setTimeout(() => {
        stepBCard.classList.add('active-step');
        billedRateVal.innerText = 'Querying SQLite...';
        sqlQueryText.innerText = 'SELECT vendor_name, AVG(billed_rate) FROM spend_logs...';
      }, 400);

      setTimeout(() => {
        stepCCard.classList.add('active-step');
      }, 800);

      const res = await fetch('/api/audit/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({ question })
      });

      const auditData = await res.json();

      if (res.ok) {
        renderAuditResults(auditData);
        await refreshComplianceLogs();
      } else {
        if (res.status === 401) {
          alert('Session expired. Please log in again.');
          logout();
        } else {
          alert('Audit Agent Error: ' + (auditData.error || 'Failed to complete audit'));
        }
      }
    } catch (err) {
      console.error('Audit execution error:', err);
    } finally {
      btnRunAudit.disabled = false;
      btnRunAudit.innerHTML = `<i class="fa-solid fa-bolt"></i> Run Audit Agent`;
    }
  });

  function renderAuditResults(data) {
    const stepA = data.stepA || {};
    const stepB = data.stepB || {};
    const stepC = data.stepC || {};

    agreedRateVal.innerText = stepA.agreedRate || '$0 per unit';
    vectorClauseText.innerText = stepA.matchedClause || 'No contract clause retrieved.';

    billedRateVal.innerText = stepB.actualBilledRate || '$0 per unit';
    sqlQueryText.innerText = stepB.sqlQuery || 'SELECT * FROM spend_logs';

    varianceVal.innerText = `+${stepC.overchargePerUnit || '$0.00'}/unit (${stepC.percentageMarkup || '0%'})`;
    volumeVal.innerText = `${stepC.totalUnits || 0} units`;
    
    const impact = parseFloat(stepC.financialImpact || 0);
    financialImpactVal.innerText = `$${impact.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    let formattedHtml = (stepC.llmSummary || '')
      .replace(/### (.*)/g, '<h3>$1</h3>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/- (.*)/g, '<li>$1</li>');

    if (formattedHtml.includes('<li>')) {
      formattedHtml = formattedHtml.replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>');
    }

    llmSummaryOutput.innerHTML = formattedHtml;
  }

  async function refreshDataViews() {
    try {
      const cRes = await fetch('/api/contracts');
      const cData = await cRes.json();
      if (cData.success) {
        document.getElementById('contractCountBadge').innerText = `${cData.contracts.length} Contracts`;
        contractsList.innerHTML = cData.contracts.map(c => `
          <div class="contract-item">
            <i class="fa-solid fa-file-pdf"></i>
            <div>
              <strong>${c.filename}</strong>
              <div style="font-size: 10px; color: var(--text-muted);">${c.vendorName} • ${c.totalChunks} vector chunks</div>
            </div>
          </div>
        `).join('');
      }

      const sRes = await fetch('/api/spend-logs');
      const sData = await sRes.json();
      if (sData.success) {
        document.getElementById('spendCountBadge').innerText = `${sData.spendLogs.length} Records`;
        spendTableBody.innerHTML = sData.spendLogs.slice(0, 10).map(row => `
          <tr>
            <td><strong>${row.vendor_name}</strong></td>
            <td>${row.quarter}</td>
            <td>${row.item_description}</td>
            <td>${row.billed_units}</td>
            <td><span class="text-yellow">$${parseFloat(row.billed_rate).toFixed(2)}</span></td>
          </tr>
        `).join('');
      }
    } catch (err) {
      console.error('Error refreshing data views:', err);
    }
  }

  async function refreshComplianceLogs() {
    try {
      const res = await fetch('/api/compliance/logs');
      const data = await res.json();

      if (data.success && data.logs) {
        complianceLogBody.innerHTML = data.logs.map(log => {
          const isViolation = log.status === 'VIOLATION_DETECTED';
          const impact = parseFloat(log.financialImpact || 0);

          return `
            <tr>
              <td><code>${log.auditId}</code></td>
              <td>${new Date(log.timestamp).toLocaleTimeString()}</td>
              <td><strong>${log.vendorName}</strong></td>
              <td><span class="badge">${log.quarter}</span></td>
              <td><span class="text-green">${log.agreedRate}</span></td>
              <td><span class="text-yellow">${log.billedRate}</span></td>
              <td><strong class="${isViolation ? 'text-danger' : 'text-green'}">$${impact.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong></td>
              <td><span class="${log.riskScore === 'HIGH' ? 'risk-high' : 'risk-medium'}">${log.riskScore}</span></td>
              <td>
                <span class="status-badge ${isViolation ? 'status-violation' : 'status-compliant'}">
                  ${isViolation ? 'VIOLATION' : 'COMPLIANT'}
                </span>
              </td>
            </tr>
          `;
        }).join('');
      }
    } catch (err) {
      console.error('Error fetching compliance logs:', err);
    }
  }
});
