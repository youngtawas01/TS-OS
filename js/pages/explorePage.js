import { supabase } from '../supabaseClient.js';
import { uploadChannelBanner } from '../mediaUtils.js';
import { appState } from '../state.js';
import { escapeHtml } from '../adCard.js';

export async function renderExplorePage(container) {
  let communities = [];
  let filterType = 'all';
  let searchText = '';

  async function loadPublicRooms() {
    if (!appState.profile?.id) return;
    const { data: publicRooms } = await supabase
      .from('rooms')
      .select('*')
      .eq('is_public', true)
      .order('created_at', { ascending: false });

    const { data: joined } = await supabase
      .from('room_members')
      .select('room_id')
      .eq('user_id', appState.profile.id);

    const joinedSet = new Set((joined || []).map((j) => j.room_id));
    communities = (publicRooms || []).map((r) => ({ ...r, joined: joinedSet.has(r.id) }));
  }

  function render() {
    const filtered = communities.filter((c) => {
      if (filterType !== 'all' && c.type !== filterType) return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        return (
          c.name?.toLowerCase().includes(q) || c.description?.toLowerCase().includes(q)
        );
      }
      return true;
    });

    container.innerHTML = `
      <div class="page-scroll">
        <div class="page-container">
          <!-- FUTURISTIC CHANNELS HERO -->
          <div class="futuristic-hero">
            <div class="hero-glow"></div>
            <div class="hero-content">
              <span class="cyber-chip">📡 HYPER-CHANNELS &amp; NEURAL HUBS</span>
              <h1 class="gradient-text">Explore Channels &amp; Hubs</h1>
              <p class="muted text-xs">
                Subscribe to high-signal broadcast channels or join live interactive hubs. Channel covers are stored in your <code>channels</code> bucket.
              </p>
            </div>
            <div class="hero-actions">
              <button id="open-create-community" class="btn btn-neon btn-lg">+ Launch Channel / Hub</button>
            </div>
          </div>

          <!-- FILTER & SEARCH BAR -->
          <div class="futuristic-toolbar">
            <div class="mode-tabs">
              <button class="mode-tab ${filterType === 'all' ? 'active' : ''}" data-ctype="all">All Frequencies (${communities.length})</button>
              <button class="mode-tab ${filterType === 'channel' ? 'active' : ''}" data-ctype="channel">📡 Broadcast Channels</button>
              <button class="mode-tab ${filterType === 'group' ? 'active' : ''}" data-ctype="group">🛸 Group Hubs</button>
            </div>
            <div class="toolbar-search">
              <input type="text" id="channel-search" value="${escapeHtml(searchText)}" placeholder="Search channels & hubs..." />
            </div>
          </div>

          ${
            filtered.length
              ? `<div class="channels-grid">
                  ${filtered
                    .map(
                      (item) => `
                        <div class="channel-card holo-card">
                          <div class="channel-banner-wrap">
                            ${
                              item.avatar_url
                                ? `<img src="${escapeHtml(item.avatar_url)}" alt="${escapeHtml(item.name)}" class="channel-banner-img" />`
                                : `<div class="channel-banner-fallback">${item.type === 'channel' ? '📡' : '🛸'}</div>`
                            }
                            <span class="channel-type-chip">${
                              item.type === 'channel' ? '📡 BROADCAST CHANNEL' : '🛸 GROUP HUB'
                            }</span>
                          </div>

                          <div class="channel-card-body">
                            <h3>${escapeHtml(item.name)}</h3>
                            <p class="muted text-xs channel-desc">${escapeHtml(
                              item.description || 'Open community frequency on PulseChat.'
                            )}</p>

                            <div class="channel-card-footer">
                              <span class="live-signal"><span class="pulse-dot"></span> Live Frequency</span>
                              <button
                                class="btn ${item.joined ? 'btn-joined' : 'btn-neon'} btn-sm"
                                data-join-id="${escapeHtml(item.id)}"
                                ${item.joined ? 'disabled' : ''}
                              >
                                ${item.joined ? '✓ Subscribed' : 'Connect +'}
                              </button>
                            </div>
                          </div>
                        </div>
                      `
                    )
                    .join('')}
                </div>`
              : `<div class="empty-futuristic-state glass-panel">
                  <div class="empty-icon">📡</div>
                  <h3>No Channels or Hubs Found</h3>
                  <p class="muted text-xs">Launch the first public broadcast channel or group hub.</p>
                  <button id="empty-create-channel" class="btn btn-neon mt-3">+ Create Channel</button>
                </div>`
          }
        </div>
      </div>

      <!-- CREATE CHANNEL / HUB MODAL -->
      <div id="create-community-modal" class="modal-backdrop hidden">
        <div class="modal-card glass-panel">
          <h3>📡 Launch Channel or Hub</h3>
          <form id="create-community-form" class="form-stack mt-3">
            <div class="form-group">
              <label>Frequency Type</label>
              <select id="comm-type">
                <option value="channel">Public Broadcast Channel (Only Admins Post)</option>
                <option value="group">Group Hub (All Members Post)</option>
              </select>
            </div>
            <div class="form-group">
              <label>Name</label>
              <input type="text" id="comm-name" required placeholder="e.g. Cyber Builders, Music Drops..." />
            </div>
            <div class="form-group">
              <label>Cover Image (Uploaded to 'channels' bucket)</label>
              <input type="file" id="comm-cover" accept="image/*" />
            </div>
            <div class="form-group">
              <label>Description</label>
              <textarea id="comm-desc" rows="3" placeholder="What is this frequency about?"></textarea>
            </div>
            <div class="modal-actions">
              <button type="button" id="cancel-create-comm" class="btn btn-ghost">Cancel</button>
              <button type="submit" id="submit-create-comm" class="btn btn-neon">Launch</button>
            </div>
          </form>
        </div>
      </div>
    `;

    container.querySelector('#channel-search')?.addEventListener('input', (e) => {
      searchText = e.target.value;
      render();
      const el = container.querySelector('#channel-search');
      if (el) {
        el.focus();
        el.setSelectionRange(searchText.length, searchText.length);
      }
    });

    container.querySelectorAll('[data-ctype]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterType = btn.dataset.ctype;
        render();
      });
    });

    container.querySelectorAll('[data-join-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const roomId = btn.dataset.joinId;
        await supabase.from('room_members').insert({
          room_id: roomId,
          user_id: appState.profile.id,
          role: 'member',
        });
        await loadPublicRooms();
        render();
      });
    });

    const modal = container.querySelector('#create-community-modal');
    const openCreate = () => modal.classList.remove('hidden');
    container.querySelector('#open-create-community')?.addEventListener('click', openCreate);
    container.querySelector('#empty-create-channel')?.addEventListener('click', openCreate);
    container.querySelector('#cancel-create-comm')?.addEventListener('click', () =>
      modal.classList.add('hidden')
    );

    container.querySelector('#create-community-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const type = container.querySelector('#comm-type').value;
      const name = container.querySelector('#comm-name').value.trim();
      const description = container.querySelector('#comm-desc').value.trim();
      const coverFile = container.querySelector('#comm-cover').files?.[0];
      const submitBtn = container.querySelector('#submit-create-comm');
      if (!name) return;

      submitBtn.disabled = true;
      submitBtn.textContent = 'Launching...';

      try {
        let avatarUrl = null;
        if (coverFile) {
          avatarUrl = await uploadChannelBanner(coverFile, appState.profile.id);
        }

        const { data: created, error } = await supabase
          .from('rooms')
          .insert({
            name,
            description,
            type,
            avatar_url: avatarUrl,
            is_public: true,
            owner_id: appState.profile.id,
          })
          .select()
          .single();

        if (error) throw error;

        if (created) {
          await supabase.from('room_members').insert({
            room_id: created.id,
            user_id: appState.profile.id,
            role: 'admin',
          });
        }
        await loadPublicRooms();
        modal.classList.add('hidden');
        render();
      } catch (err) {
        alert(err.message || 'Could not create channel.');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Launch';
      }
    });
  }

  await loadPublicRooms();
  render();
}
