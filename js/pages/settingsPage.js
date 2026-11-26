import { supabase } from '../supabaseClient.js';
import { uploadProfilePicture } from '../mediaUtils.js';
import { appState, notifyState } from '../state.js';
import { escapeHtml } from '../adCard.js';

export function renderSettingsPage(container) {
  const profile = appState.profile;

  container.innerHTML = `
    <div class="page-scroll">
      <div class="page-container compact">
        <h1 class="gradient-text mb-4">⚙️ Profile &amp; Identity</h1>

        <form id="settings-form" class="card-panel holo-card form-stack">
          <div class="profile-summary">
            <div class="profile-avatar-edit">
              ${
                profile?.avatar_url
                  ? `<img src="${escapeHtml(profile.avatar_url)}" id="avatar-preview" class="avatar-img lg" alt="Profile Picture" />`
                  : `<div id="avatar-preview-fallback" class="avatar-circle lg">${escapeHtml(
                      (profile?.display_name || 'U')[0].toUpperCase()
                    )}</div>`
              }
            </div>
            <div>
              <h3>${escapeHtml(profile?.display_name || '')}</h3>
              <p class="text-neon text-xs">Email ID: ${escapeHtml(profile?.email || '')}</p>
              <p class="muted text-xs mt-3">
                <label for="avatar-file-input" class="btn btn-outline btn-sm" style="cursor:pointer;">
                  📷 Upload Profile Picture
                </label>
                <input type="file" id="avatar-file-input" accept="image/*" class="hidden" />
              </p>
              <span id="avatar-upload-status" class="muted text-xs"></span>
            </div>
          </div>

          <div class="form-group">
            <label>Your Display Name</label>
            <input type="text" id="set-display-name" value="${escapeHtml(profile?.display_name || '')}" />
          </div>

          <div class="form-group">
            <label>Availability Status</label>
            <select id="set-status-text">
              ${['Available', 'Busy', 'In a meeting', 'Invisible']
                .map(
                  (opt) =>
                    `<option value="${opt}" ${
                      (profile?.status_text || 'Available') === opt ? 'selected' : ''
                    }>${opt}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="form-footer">
            <span id="settings-saved-msg" class="success-text"></span>
            <button type="submit" class="btn btn-neon">💾 Save Profile</button>
          </div>
        </form>
      </div>
    </div>
  `;

  // Upload profile picture to 'profile-pictures' bucket immediately on selection
  container.querySelector('#avatar-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !profile?.id) return;
    const statusEl = container.querySelector('#avatar-upload-status');
    statusEl.textContent = 'Uploading to profile-pictures...';

    try {
      const publicUrl = await uploadProfilePicture(file, profile.id);
      const { error } = await supabase
        .from('profiles')
        .update({ avatar_url: publicUrl })
        .eq('id', profile.id);

      if (error) throw error;

      appState.profile = { ...appState.profile, avatar_url: publicUrl };
      notifyState();
      statusEl.textContent = '✓ Profile picture updated!';
      renderSettingsPage(container);
    } catch (err) {
      statusEl.textContent = '';
      alert(err.message || 'Failed to upload profile picture.');
    }
  });

  container.querySelector('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const displayName = container.querySelector('#set-display-name').value.trim();
    const statusText = container.querySelector('#set-status-text').value;
    const savedMsg = container.querySelector('#settings-saved-msg');

    if (profile?.id) {
      await supabase
        .from('profiles')
        .update({ display_name: displayName, status_text: statusText })
        .eq('id', profile.id);
    }

    appState.profile = { ...appState.profile, display_name: displayName, status_text: statusText };
    notifyState();
    savedMsg.textContent = '✓ Profile updated!';
    setTimeout(() => {
      savedMsg.textContent = '';
    }, 2500);
  });
}
