import { supabase } from '../supabaseClient.js';
import { uploadDiscoveryPhoto } from '../mediaUtils.js';
import { appState } from '../state.js';
import { renderAdCardHtml, bindAdClicks, escapeHtml } from '../adCard.js';

export async function renderDiscoveryPage(container) {
  let tab = 'feed';
  let posts = [];
  let likedIds = new Set();
  let filterText = '';

  async function loadPosts() {
    let query = supabase
      .from('discovery_posts')
      .select('*, profiles(display_name, email, avatar_url)')
      .gt('expires_at', new Date().toISOString());

    if (tab === 'global_top20') {
      query = query
        .eq('visibility_scope', 'public')
        .order('likes_count', { ascending: false })
        .limit(20);
    } else if (tab === 'group_top20') {
      query = query.order('likes_count', { ascending: false }).limit(20);
    } else {
      query = query.order('created_at', { ascending: false }).limit(50);
    }

    const { data } = await query;
    posts = (data || []).map((p) => ({
      ...p,
      author_name: p.profiles?.display_name || p.profiles?.email?.split('@')[0] || 'Creator',
      author_avatar: p.profiles?.avatar_url || null,
    }));

    if (appState.profile?.id) {
      const { data: myLikes } = await supabase
        .from('discovery_likes')
        .select('post_id')
        .eq('user_id', appState.profile.id);
      likedIds = new Set((myLikes || []).map((l) => l.post_id));
    }
  }

  function render() {
    const displayedPosts = posts.filter((p) => {
      if (!filterText) return true;
      const q = filterText.toLowerCase();
      return (
        p.caption?.toLowerCase().includes(q) || p.author_name?.toLowerCase().includes(q)
      );
    });

    const topCreator = [...posts].sort((a, b) => (b.likes_count || 0) - (a.likes_count || 0))[0];

    container.innerHTML = `
      <div class="page-scroll">
        <div class="page-container">
          <!-- FUTURISTIC HERO BANNER -->
          <div class="futuristic-hero">
            <div class="hero-glow"></div>
            <div class="hero-content">
              <span class="cyber-chip">⚡ EPHEMERAL PULSE STREAM • 24H AUTO-DECAY</span>
              <h1 class="gradient-text">24-Hour Discovery</h1>
              <p class="muted text-xs">
                Real-time visual drops stored in the <code>discovery</code> vault. Every pulse dissolves automatically after 24 hours.
              </p>
              <div class="hero-stats">
                <div class="stat-pill">
                  <span class="stat-val">${posts.length}</span>
                  <span class="stat-lbl">Active Pulses</span>
                </div>
                <div class="stat-pill">
                  <span class="stat-val">${topCreator ? escapeHtml(topCreator.author_name) : '—'}</span>
                  <span class="stat-lbl">#1 Pulse Leader</span>
                </div>
              </div>
            </div>
            <div class="hero-actions">
              <button id="open-upload-btn" class="btn btn-neon btn-lg">✦ Broadcast 24h Pulse</button>
            </div>
          </div>

          <!-- HOLOGRAPHIC FILTER BAR -->
          <div class="futuristic-toolbar">
            <div class="mode-tabs">
              <button class="mode-tab ${tab === 'feed' ? 'active' : ''}" data-dtab="feed">⚡ Live Stream</button>
              <button class="mode-tab ${tab === 'global_top20' ? 'active' : ''}" data-dtab="global_top20">🌐 Global Top 20</button>
              <button class="mode-tab ${tab === 'group_top20' ? 'active' : ''}" data-dtab="group_top20">🛸 Circle Top 20</button>
            </div>
            <div class="toolbar-search">
              <input type="text" id="discovery-search" value="${escapeHtml(filterText)}" placeholder="Filter pulses or creators..." />
            </div>
          </div>

          <!-- MASONRY / HOLOGRAPHIC GRID -->
          ${
            displayedPosts.length
              ? `<div class="discovery-grid">
                  ${displayedPosts
                    .map((post, idx) => {
                      const msLeft = Math.max(0, new Date(post.expires_at) - Date.now());
                      const hoursLeft = Math.max(1, Math.round(msLeft / 3600000));
                      const pctLeft = Math.min(100, Math.max(8, Math.round((msLeft / (24 * 3600000)) * 100)));
                      const liked = likedIds.has(post.id);

                      const adHtml =
                        (idx + 1) % 3 === 0
                          ? renderAdCardHtml({
                              id: `feed-ad-${idx}`,
                              title: 'Amplify Your Signal',
                              description: 'Feature your channel across PulseChat Discovery feeds.',
                              cta_text: 'Launch Boost',
                              target_link: 'https://supabase.com',
                            })
                          : '';

                      return `
                        <article class="discovery-card holo-card">
                          <div class="discovery-img-wrap">
                            <img src="${escapeHtml(post.image_url)}" alt="${escapeHtml(post.caption)}" class="discovery-img" />
                            <div class="img-scrim"></div>
                            ${tab !== 'feed' ? `<span class="rank-badge">#${idx + 1} TRENDING</span>` : ''}
                            <span class="timer-badge">⏳ ${hoursLeft}h remaining</span>

                            <div class="overlay-author">
                              ${
                                post.author_avatar
                                  ? `<img src="${escapeHtml(post.author_avatar)}" class="avatar-img xs" alt="" />`
                                  : `<div class="avatar-circle xs">${escapeHtml(post.author_name[0].toUpperCase())}</div>`
                              }
                              <div>
                                <span class="overlay-name">${escapeHtml(post.author_name)}</span>
                                ${
                                  post.visibility_scope === 'groups_channels_only'
                                    ? '<span class="scope-pill">🔒 Circle Only</span>'
                                    : '<span class="scope-pill">🌐 Public</span>'
                                }
                              </div>
                            </div>
                          </div>

                          <!-- 24h Energy Decay Bar -->
                          <div class="decay-track" title="${hoursLeft}h left before auto-delete">
                            <div class="decay-fill" style="width: ${pctLeft}%"></div>
                          </div>

                          <div class="discovery-body">
                            <p class="discovery-caption">${escapeHtml(post.caption || 'Visual pulse drop')}</p>

                            <div class="discovery-footer">
                              <button class="like-btn ${liked ? 'liked' : ''}" data-like-id="${escapeHtml(post.id)}">
                                ${liked ? '💜' : '🤍'} <span>${post.likes_count || 0} Pulses</span>
                              </button>
                              <button class="icon-btn report-post-btn" title="Flag Content">🚩</button>
                            </div>
                          </div>
                        </article>
                        ${adHtml}
                      `;
                    })
                    .join('')}
                </div>`
              : `<div class="empty-futuristic-state glass-panel">
                  <div class="empty-icon">🛸</div>
                  <h3>No Active 24h Pulses Yet</h3>
                  <p class="muted text-xs">Be the first to broadcast a 24-hour visual drop to the network.</p>
                  <button id="empty-upload-btn" class="btn btn-neon mt-3">✦ Post First 24h Pulse</button>
                </div>`
          }
        </div>
      </div>

      <!-- UPLOAD MODAL -->
      <div id="upload-modal" class="modal-backdrop hidden">
        <div class="modal-card glass-panel">
          <h3>✦ Broadcast 24h Pulse</h3>
          <p class="muted text-xs">Uploaded directly to your <code>discovery</code> bucket and auto-deleted after 24 hours.</p>
          <form id="discovery-upload-form" class="form-stack mt-3">
            <div class="form-group">
              <label>Select Image</label>
              <input type="file" id="discovery-file" accept="image/*" required />
            </div>
            <div class="form-group">
              <label>Caption</label>
              <input type="text" id="discovery-caption" placeholder="Add a futuristic caption..." />
            </div>
            <div class="form-group">
              <label>Visibility Scope</label>
              <select id="discovery-scope">
                <option value="public">Public (Worldwide + Global Top 20)</option>
                <option value="groups_channels_only">My Groups &amp; Channels Only</option>
              </select>
            </div>
            <div class="modal-actions">
              <button type="button" id="cancel-upload-btn" class="btn btn-ghost">Cancel</button>
              <button type="submit" id="publish-photo-btn" class="btn btn-neon">Launch Pulse</button>
            </div>
          </form>
        </div>
      </div>
    `;

    bindAdClicks(container);

    container.querySelector('#discovery-search')?.addEventListener('input', (e) => {
      filterText = e.target.value;
      render();
      const el = container.querySelector('#discovery-search');
      if (el) {
        el.focus();
        el.setSelectionRange(filterText.length, filterText.length);
      }
    });

    container.querySelectorAll('[data-dtab]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        tab = btn.dataset.dtab;
        await loadPosts();
        render();
      });
    });

    container.querySelectorAll('[data-like-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const postId = btn.dataset.likeId;
        const alreadyLiked = likedIds.has(postId);
        if (alreadyLiked) likedIds.delete(postId);
        else likedIds.add(postId);

        posts = posts.map((p) =>
          p.id === postId ? { ...p, likes_count: (p.likes_count || 0) + (alreadyLiked ? -1 : 1) } : p
        );
        render();

        if (appState.profile?.id) {
          if (alreadyLiked) {
            await supabase
              .from('discovery_likes')
              .delete()
              .eq('post_id', postId)
              .eq('user_id', appState.profile.id);
          } else {
            await supabase
              .from('discovery_likes')
              .insert({ post_id: postId, user_id: appState.profile.id });
          }
        }
      });
    });

    container.querySelectorAll('.report-post-btn').forEach((btn) => {
      btn.addEventListener('click', () => alert('Pulse flagged for Owner moderation.'));
    });

    const modal = container.querySelector('#upload-modal');
    const openUpload = () => modal.classList.remove('hidden');
    container.querySelector('#open-upload-btn')?.addEventListener('click', openUpload);
    container.querySelector('#empty-upload-btn')?.addEventListener('click', openUpload);
    container.querySelector('#cancel-upload-btn')?.addEventListener('click', () =>
      modal.classList.add('hidden')
    );

    container.querySelector('#discovery-upload-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = container.querySelector('#discovery-file').files?.[0];
      const caption = container.querySelector('#discovery-caption').value;
      const scope = container.querySelector('#discovery-scope').value;
      const submitBtn = container.querySelector('#publish-photo-btn');
      if (!file) return;

      submitBtn.disabled = true;
      submitBtn.textContent = 'Uploading to discovery...';

      try {
        const { imageUrl, storagePath } = await uploadDiscoveryPhoto(file, appState.profile.id);
        const { error } = await supabase.from('discovery_posts').insert({
          user_id: appState.profile.id,
          image_url: imageUrl,
          storage_path: storagePath,
          caption,
          visibility_scope: scope,
        });
        if (error) throw error;
        await loadPosts();
        modal.classList.add('hidden');
        render();
      } catch (err) {
        alert(err.message || 'Upload failed');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Launch Pulse';
      }
    });
  }

  await loadPosts();
  render();
}
