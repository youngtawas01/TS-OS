import { signInWithEmail, signUpWithEmail } from '../state.js';

export function renderAuthPage(container) {
  let isRegister = false;

  function render() {
    container.innerHTML = `
      <div class="auth-wrapper">
        <div class="cyber-orb orb-1"></div>
        <div class="cyber-orb orb-2"></div>

        <div class="auth-card glass-panel">
          <div class="auth-header">
            <div class="brand-logo-lg">⚡</div>
            <div>
              <h1 class="gradient-text">PulseChat</h1>
              <p class="muted text-xs">Next-Gen Encrypted Messaging, Channels &amp; 24h Pulse</p>
            </div>
          </div>

          <div class="auth-tabs">
            <button type="button" id="tab-signin" class="auth-tab ${!isRegister ? 'active' : ''}">Sign In</button>
            <button type="button" id="tab-signup" class="auth-tab ${isRegister ? 'active' : ''}">Create Account</button>
          </div>

          <form id="auth-form" class="form-stack">
            ${
              isRegister
                ? `<div class="form-group">
                    <label>Your Display Name</label>
                    <input type="text" id="auth-display" required placeholder="e.g. Young Tawas" />
                  </div>`
                : ''
            }

            <div class="form-group">
              <label>Email Address (Your Unique Contact ID)</label>
              <input type="email" id="auth-email" required placeholder="you@example.com" />
            </div>

            <div class="form-group">
              <label>Password</label>
              <input type="password" id="auth-password" required minlength="6" placeholder="Minimum 6 characters" />
            </div>

            <p id="auth-info" class="info-box hidden"></p>
            <p id="auth-error" class="error-box hidden"></p>

            <button type="submit" id="auth-submit-btn" class="btn btn-neon btn-full btn-lg">
              ${isRegister ? 'Initialize Account →' : 'Launch PulseChat →'}
            </button>
          </form>

          <p class="auth-footer">
            Your email works like a phone number — friends save you by name &amp; email to connect instantly.
          </p>
        </div>
      </div>
    `;

    container.querySelector('#tab-signin').addEventListener('click', () => {
      isRegister = false;
      render();
    });

    container.querySelector('#tab-signup').addEventListener('click', () => {
      isRegister = true;
      render();
    });

    container.querySelector('#auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = container.querySelector('#auth-email').value;
      const password = container.querySelector('#auth-password').value;
      const displayName = container.querySelector('#auth-display')?.value || '';
      const errorBox = container.querySelector('#auth-error');
      const infoBox = container.querySelector('#auth-info');
      const submitBtn = container.querySelector('#auth-submit-btn');

      errorBox.classList.add('hidden');
      infoBox.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.textContent = isRegister ? 'Creating Account...' : 'Authenticating...';

      try {
        if (isRegister) {
          const data = await signUpWithEmail(email, password, displayName);
          if (data?.user && !data?.session) {
            infoBox.textContent =
              'Account created! Check your email inbox to confirm your address, or disable "Confirm email" in Supabase Auth settings for instant login.';
            infoBox.classList.remove('hidden');
            submitBtn.disabled = false;
            submitBtn.textContent = 'Initialize Account →';
          }
        } else {
          await signInWithEmail(email, password);
        }
      } catch (err) {
        errorBox.textContent = err.message || 'Authentication failed.';
        errorBox.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = isRegister ? 'Initialize Account →' : 'Launch PulseChat →';
      }
    });
  }

  render();
}
