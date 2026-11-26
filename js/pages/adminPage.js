import { supabase } from '../supabaseClient.js';
import { appState } from '../state.js';

export function renderAdminPage(container) {
  if (!appState.profile?.is_owner) {
    container.innerHTML = `<div class="access-denied">Access Denied — Restricted to Platform Owner.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="page-scroll">
      <div class="page-container narrow form-stack">
        <div>
          <h1 class="gradient-text">🛡️ Owner Command Center</h1>
          <p class="muted text-xs">Send global announcements to every user’s pinned Owner thread and manage sponsored ads.</p>
        </div>

        <form id="broadcast-form" class="card-panel holo-card form-stack">
          <h3>📨 Global Broadcast Message</h3>
          <textarea
            id="broadcast-text"
            rows="3"
            required
            placeholder="Write an announcement that delivers directly into every user's pinned Owner chat..."
          ></textarea>
          <div class="form-footer">
            <span id="broadcast-status" class="success-text"></span>
            <button type="submit" class="btn btn-neon">Broadcast to All Users</button>
          </div>
        </form>

        <form id="ad-campaign-form" class="card-panel holo-card form-stack">
          <h3>📢 Launch Sponsored Ad Campaign</h3>
          <div class="two-col-grid">
            <input type="text" id="ad-title" required placeholder="Campaign Headline" />
            <select id="ad-placement">
              <option value="right_sidebar">Right Sidebar Card</option>
              <option value="chat_list_banner">Chat List Top Banner</option>
              <option value="discovery_feed">24h Discovery Feed Card</option>
            </select>
          </div>
          <input type="text" id="ad-desc" placeholder="Short promotional description" />
          <input type="url" id="ad-link" required value="https://" placeholder="https://destination-url.com" />
          <div class="form-footer">
            <span id="ad-status" class="success-text"></span>
            <button type="submit" class="btn btn-neon">Publish Ad</button>
          </div>
        </form>
      </div>
    </div>
  `;

  container.querySelector('#broadcast-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const textarea = container.querySelector('#broadcast-text');
    const statusEl = container.querySelector('#broadcast-status');
    const text = textarea.value.trim();
    if (!text) return;

    const { data, error } = await supabase.rpc('send_global_broadcast', { p_content: text });
    if (error) {
      alert(error.message);
    } else {
      statusEl.textContent = `Delivered broadcast to ${data} user threads!`;
      textarea.value = '';
    }
  });

  container.querySelector('#ad-campaign-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const titleEl = container.querySelector('#ad-title');
    const descEl = container.querySelector('#ad-desc');
    const linkEl = container.querySelector('#ad-link');
    const placementEl = container.querySelector('#ad-placement');
    const statusEl = container.querySelector('#ad-status');

    if (!titleEl.value.trim()) return;

    await supabase.from('ads').insert({
      title: titleEl.value.trim(),
      description: descEl.value.trim(),
      target_link: linkEl.value.trim(),
      placement: placementEl.value,
      is_active: true,
    });

    statusEl.textContent = '✓ Campaign published!';
    titleEl.value = '';
    descEl.value = '';
    setTimeout(() => {
      statusEl.textContent = '';
    }, 3000);
  });
}
