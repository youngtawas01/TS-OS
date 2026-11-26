import { appState, initAuth, subscribeState, toggleDarkMode, signOutUser } from './state.js';
import { renderAuthPage } from './pages/authPage.js';
import { renderChatPage, cleanupChatPage } from './pages/chatPage.js';
import { renderDiscoveryPage } from './pages/discoveryPage.js';
import { renderExplorePage } from './pages/explorePage.js';
import { renderSettingsPage } from './pages/settingsPage.js';
import { renderAdminPage } from './pages/adminPage.js';
import { escapeHtml } from './adCard.js';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

const root = document.getElementById('root');
let lastAuthStatus = null;

function navigate(route) {
  appState.route = route;
  renderApp();
}

function renderShell() {
  const profile = appState.profile;
  const navItems = [
    { id: 'chat', icon: '💬', label: 'Chats' },
    { id: 'discovery', icon: '🔥', label: 'Pulse 24h' },
    { id: 'explore', icon: '📡', label: 'Channels' },
    { id: 'settings', icon: '⚙️', label: 'Profile' },
  ];

  if (profile?.is_owner) {
    navItems.push({ id: 'admin', icon: '🛡️', label: 'Admin' });
  }

  root.innerHTML = `
    <div class="app-shell">
      <aside class="nav-rail">
        <div class="nav-top">
          <div class="brand-badge">⚡</div>
          <nav class="nav-list">
            ${navItems
              .map(
                (item) => `
                  <button class="nav-btn ${appState.route === item.id ? 'active' : ''}" data-nav="${item.id}" title="${item.label}">
                    <span class="nav-icon">${item.icon}</span>
                    <span class="nav-label">${item.label}</span>
                  </button>
                `
              )
              .join('')}
          </nav>
        </div>

        <div class="nav-bottom">
          <button id="theme-toggle-btn" class="nav-icon-btn" title="Toggle Dark/Light Mode">
            ${appState.darkMode ? '☀️' : '🌙'}
          </button>
          <button id="logout-btn" class="nav-icon-btn danger" title="Sign Out">🚪</button>
          <button class="me-avatar-btn" data-nav="settings" title="Profile">
            <img
              src="${escapeHtml(
                profile?.avatar_url ||
                  `https://placehold.co/80x80/06b6d4/090d16?text=${(profile?.display_name || 'U')[0].toUpperCase()}`
              )}"
              alt="Me"
            />
            <span class="online-dot"></span>
          </button>
        </div>
      </aside>

      <main id="page-mount" class="main-stage"></main>

      <nav class="mobile-nav">
        ${navItems
          .map(
            (item) => `
              <button class="mobile-nav-btn ${appState.route === item.id ? 'active' : ''}" data-nav="${item.id}">
                <span>${item.icon}</span>
                <small>${item.label}</small>
              </button>
            `
          )
          .join('')}
      </nav>
    </div>
  `;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  root.querySelector('#theme-toggle-btn')?.addEventListener('click', toggleDarkMode);
  root.querySelector('#logout-btn')?.addEventListener('click', signOutUser);
}

async function renderApp() {
  if (!appState.authReady) return;

  const isLoggedIn = Boolean(appState.profile);

  if (!isLoggedIn) {
    cleanupChatPage();
    lastAuthStatus = false;
    renderAuthPage(root);
    return;
  }

  renderShell();
  const mount = document.getElementById('page-mount');
  if (appState.route !== 'chat') {
    cleanupChatPage();
  }

  switch (appState.route) {
    case 'discovery':
      await renderDiscoveryPage(mount);
      break;
    case 'explore':
      await renderExplorePage(mount);
      break;
    case 'settings':
      renderSettingsPage(mount);
      break;
    case 'admin':
      renderAdminPage(mount);
      break;
    case 'chat':
    default:
      await renderChatPage(mount);
      break;
  }
}

subscribeState(() => {
  if (!appState.authReady) return;
  const nowLoggedIn = Boolean(appState.profile);
  if (lastAuthStatus !== nowLoggedIn) {
    lastAuthStatus = nowLoggedIn;
    renderApp();
  }
});

initAuth();
