import { supabase } from './supabaseClient.js';

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function renderAdCardHtml(ad, variant = 'sidebar') {
  if (!ad) return '';
  const adData = encodeURIComponent(JSON.stringify(ad));

  if (variant === 'banner') {
    return `
      <div class="ad-banner">
        <div class="ad-banner-text">
          <div class="ad-badge">⚡ Sponsored</div>
          <p class="ad-banner-title">${escapeHtml(ad.title)}</p>
        </div>
        <button class="btn btn-neon btn-sm" data-ad="${adData}">
          ${escapeHtml(ad.cta_text || 'Open')}
        </button>
      </div>
    `;
  }

  return `
    <div class="ad-card holo-card">
      ${ad.media_url ? `<img src="${escapeHtml(ad.media_url)}" alt="${escapeHtml(ad.title)}" class="ad-card-img" />` : ''}
      <div class="ad-card-body">
        <span class="ad-pill">⚡ Sponsored Signal</span>
        <h4 class="ad-card-title">${escapeHtml(ad.title)}</h4>
        ${ad.description ? `<p class="ad-card-desc">${escapeHtml(ad.description)}</p>` : ''}
        <button class="btn btn-neon btn-full" data-ad="${adData}">
          ${escapeHtml(ad.cta_text || 'Explore')} ↗
        </button>
      </div>
    </div>
  `;
}

export function bindAdClicks(rootElement) {
  rootElement.querySelectorAll('[data-ad]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const ad = JSON.parse(decodeURIComponent(btn.dataset.ad));
        if (ad.id && !String(ad.id).startsWith('demo-') && !String(ad.id).startsWith('feed-ad-')) {
          await supabase
            .from('ads')
            .update({ clicks_count: (ad.clicks_count || 0) + 1 })
            .eq('id', ad.id);
        }
        window.open(ad.target_link, '_blank', 'noopener,noreferrer');
      } catch (e) {
        console.error('Ad click error', e);
      }
    });
  });
}
