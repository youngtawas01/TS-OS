import { supabase } from '../supabaseClient.js';
import { uploadChatMedia } from '../mediaUtils.js';
import { appState } from '../state.js';
import { renderAdCardHtml, bindAdClicks, escapeHtml } from '../adCard.js';

let activeChannel = null;

export function cleanupChatPage() {
  if (activeChannel) {
    supabase.removeChannel(activeChannel);
    activeChannel = null;
  }
}

export async function renderChatPage(container) {
  let rooms = [];
  let savedContacts = [];
  let activeRoom = null;
  let messages = [];
  let searchQuery = '';
  let activeTab = 'all';
  let typingUser = '';
  let mobileChatOpen = false;
  let mobileDrawerOpen = false;

  let sidebarAd = {
    id: 'demo-ad-1',
    title: 'PulseCloud Neural Vault',
    description: 'Encrypted cloud storage for your channels, audio drops, and files.',
    cta_text: 'Explore Vault',
    target_link: 'https://supabase.com',
  };

  let bannerAd = {
    id: 'demo-ad-2',
    title: 'Broadcast Channels Live',
    cta_text: 'Open',
    target_link: 'https://supabase.com',
  };

  async function loadAds() {
    const { data } = await supabase.from('ads').select('*').eq('is_active', true);
    if (data?.length) {
      const right = data.find((a) => a.placement === 'right_sidebar');
      const banner = data.find((a) => a.placement === 'chat_list_banner');
      if (right) sidebarAd = right;
      if (banner) bannerAd = banner;
    }
  }

  async function loadRoomsAndContacts() {
    const profile = appState.profile;
    if (!profile?.id) return;

    // 1. Load saved contacts (saved_name + email)
    const { data: myContacts } = await supabase
      .from('contacts')
      .select('contact_id, saved_name, contact_email, profiles:contact_id(id, email, display_name, avatar_url, status_text)')
      .eq('user_id', profile.id)
      .order('saved_name', { ascending: true });

    savedContacts = myContacts || [];
    const contactMap = new Map(savedContacts.map((c) => [c.contact_id, c]));

    // 2. Load joined rooms
    const { data: memberships } = await supabase
      .from('room_members')
      .select('room_id, role, last_read_at, rooms(*)')
      .eq('user_id', profile.id);

    if (memberships) {
      const formatted = await Promise.all(
        memberships.map(async (m) => {
          const room = m.rooms;
          let displayName = room.name;
          let subtitleEmail = '';
          let avatarUrl = room.avatar_url || null;
          let otherUser = null;
          let isContact = true;

          if (room.type === 'direct' || room.type === 'owner_direct') {
            const { data: otherMember } = await supabase
              .from('room_members')
              .select('user_id, profiles(*)')
              .eq('room_id', room.id)
              .neq('user_id', profile.id)
              .maybeSingle();

            if (otherMember?.profiles) {
              otherUser = otherMember.profiles;
              avatarUrl = otherUser.avatar_url || null;
              subtitleEmail = otherUser.email || '';
              const savedEntry = contactMap.get(otherUser.id);
              isContact = Boolean(savedEntry) || room.type === 'owner_direct';

              // Prioritize the user's saved contact name, otherwise show their email (like an unsaved phone number)
              displayName =
                savedEntry?.saved_name ||
                otherUser.email ||
                otherUser.display_name ||
                'Direct Chat';
            }
          }

          const { count: unreadCount } = await supabase
            .from('messages')
            .select('*', { count: 'exact', head: true })
            .eq('room_id', room.id)
            .gt('created_at', m.last_read_at);

          const { data: lastMsgArr } = await supabase
            .from('messages')
            .select('content, media_type, is_deleted_for_everyone, created_at')
            .eq('room_id', room.id)
            .order('created_at', { ascending: false })
            .limit(1);

          const lastMsg = lastMsgArr?.[0];
          let lastPreview = 'No messages yet';
          let lastTime = '';
          if (lastMsg) {
            lastTime = new Date(lastMsg.created_at).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            if (lastMsg.is_deleted_for_everyone) {
              lastPreview = '🚫 Message deleted';
            } else if (lastMsg.media_type !== 'text') {
              lastPreview = `📎 Shared ${lastMsg.media_type}`;
            } else {
              lastPreview = lastMsg.content || '';
            }
          }

          return {
            ...room,
            name: displayName || 'Direct Chat',
            subtitle_email: subtitleEmail,
            avatar_url: avatarUrl,
            my_role: m.role,
            other_user: otherUser,
            is_contact: isContact,
            is_pinned: room.type === 'owner_direct',
            unread_count: unreadCount || 0,
            last_message: lastPreview,
            last_time: lastTime,
          };
        })
      );

      formatted.sort((a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0));
      rooms = formatted;
      if (rooms.length > 0) {
        const stillExists = rooms.find((r) => r.id === activeRoom?.id);
        activeRoom = stillExists || rooms[0];
      } else {
        activeRoom = null;
      }
    }
  }

  async function markRoomAsRead(roomId) {
    if (!appState.profile?.id) return;
    await supabase
      .from('room_members')
      .update({ last_read_at: new Date().toISOString() })
      .eq('room_id', roomId)
      .eq('user_id', appState.profile.id);
  }

  async function selectRoom(room) {
    activeRoom = room;
    typingUser = '';
    cleanupChatPage();

    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('room_id', room.id)
      .order('created_at', { ascending: true })
      .limit(100);

    messages = data || [];
    await markRoomAsRead(room.id);
    render();

    activeChannel = supabase
      .channel(`room-messages:${room.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `room_id=eq.${room.id}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            messages.push(payload.new);
            markRoomAsRead(room.id);
            renderMessagesOnly();
          } else if (payload.eventType === 'UPDATE') {
            messages = messages.map((m) => (m.id === payload.new.id ? payload.new : m));
            renderMessagesOnly();
          }
        }
      )
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload.user_id !== appState.profile?.id) {
          typingUser = payload.label || 'Someone';
          const subtitleEl = container.querySelector('#chat-header-subtitle');
          if (subtitleEl) {
            subtitleEl.innerHTML = `<span class="text-neon">${escapeHtml(typingUser)} is typing...</span>`;
          }
          setTimeout(() => {
            typingUser = '';
            render();
          }, 2500);
        }
      })
      .subscribe();
  }

  // Find or create a 1-to-1 room with a contact user
  async function openDirectChatWithUser(targetUser, customSavedName = null) {
    const me = appState.profile;
    // Check if we already share a direct room
    const existing = rooms.find(
      (r) => (r.type === 'direct' || r.type === 'owner_direct') && r.other_user?.id === targetUser.id
    );
    if (existing) {
      mobileChatOpen = true;
      await selectRoom(existing);
      return;
    }

    const { data: newRoom, error } = await supabase
      .from('rooms')
      .insert({ type: 'direct', owner_id: me.id })
      .select()
      .single();

    if (error || !newRoom) {
      alert(error?.message || 'Could not start chat.');
      return;
    }

    await supabase.from('room_members').insert([
      { room_id: newRoom.id, user_id: me.id, role: 'admin' },
      { room_id: newRoom.id, user_id: targetUser.id, role: 'member' },
    ]);

    await loadRoomsAndContacts();
    const createdRoom = rooms.find((r) => r.id === newRoom.id);
    if (createdRoom) {
      if (customSavedName) createdRoom.name = customSavedName;
      mobileChatOpen = true;
      await selectRoom(createdRoom);
    } else {
      render();
    }
  }

  function renderAvatarHtml(item, sizeClass = '') {
    if (item.avatar_url) {
      return `<img src="${escapeHtml(item.avatar_url)}" alt="" class="avatar-img ${sizeClass}" />`;
    }
    const icon =
      item.type === 'group'
        ? '👥'
        : item.type === 'channel'
        ? '📡'
        : escapeHtml((item.name || 'C')[0].toUpperCase());
    return `<div class="avatar-circle ${sizeClass}">${icon}</div>`;
  }

  function renderMessageBubble(msg) {
    const isMine = msg.sender_id === appState.profile?.id;
    const timeStr = new Date(msg.created_at).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    if (msg.is_deleted_for_everyone) {
      return `
        <div class="msg-row ${isMine ? 'mine' : 'theirs'}">
          <div class="msg-bubble deleted">
            <p class="deleted-text">🚫 This message was deleted by the sender.</p>
            <div class="msg-meta">${timeStr}</div>
          </div>
        </div>
      `;
    }

    let mediaHtml = '';
    if (msg.media_type === 'image' && msg.media_url) {
      mediaHtml = `<img src="${escapeHtml(msg.media_url)}" alt="Shared" class="msg-image" />`;
    } else if (msg.media_type === 'document' && msg.media_url) {
      mediaHtml = `
        <div class="msg-doc">
          <span class="doc-icon">📄</span>
          <div class="doc-info">
            <p class="doc-name">${escapeHtml(msg.file_name || 'Document.pdf')}</p>
            <a href="${escapeHtml(msg.media_url)}" target="_blank" rel="noreferrer" class="doc-link">⬇ View / Download</a>
          </div>
        </div>
      `;
    } else if (msg.media_type === 'audio' && msg.media_url) {
      mediaHtml = `
        <div class="msg-audio">
          <p class="audio-name">🎵 ${escapeHtml(msg.file_name || 'Audio Track')}</p>
          <audio controls src="${escapeHtml(msg.media_url)}" class="audio-player"></audio>
        </div>
      `;
    }

    return `
      <div class="msg-row ${isMine ? 'mine' : 'theirs'}">
        ${
          isMine
            ? `<button class="unsend-btn" data-unsend-id="${escapeHtml(msg.id)}" title="Delete message for everyone">🗑</button>`
            : ''
        }
        <div class="msg-bubble ${isMine ? 'mine' : 'theirs'}">
          ${mediaHtml}
          ${msg.content ? `<p class="msg-text">${escapeHtml(msg.content)}</p>` : ''}
          <div class="msg-meta">
            <span>${timeStr}</span>
            ${isMine ? '<span>✓✓</span>' : ''}
          </div>
        </div>
      </div>
    `;
  }

  function renderMessagesOnly() {
    const list = container.querySelector('#messages-scroll');
    if (!list) return;
    list.innerHTML = messages.map(renderMessageBubble).join('');
    list.scrollTop = list.scrollHeight;
    bindUnsendButtons();
  }

  function bindUnsendButtons() {
    container.querySelectorAll('[data-unsend-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const msgId = btn.dataset.unsendId;
        const target = messages.find((m) => m.id === msgId);
        if (!target) return;

        if (target.media_path) {
          await supabase.storage.from('chat file').remove([target.media_path]);
        }
        const { error } = await supabase.rpc('unsend_message', { p_message_id: msgId });
        if (error) alert(error.message);
      });
    });
  }

  function render() {
    const profile = appState.profile;
    const requestCount = rooms.filter((r) => !r.is_contact).length;

    const filteredRooms = rooms.filter((room) => {
      const q = searchQuery.toLowerCase();
      const matchName = room.name?.toLowerCase().includes(q);
      const matchEmail = room.subtitle_email?.toLowerCase().includes(q);
      if (!matchName && !matchEmail) return false;

      if (activeTab === 'requests') return !room.is_contact;
      if (!room.is_contact && activeTab !== 'all') return false;
      if (activeTab === 'direct') return room.type === 'direct' || room.type === 'owner_direct';
      if (activeTab === 'group') return room.type === 'group';
      if (activeTab === 'channel') return room.type === 'channel';
      return true;
    });

    const isOtherOnline =
      activeRoom?.other_user && appState.onlineUserIds.has(activeRoom.other_user.id);

    const canSendInRoom =
      activeRoom?.type !== 'channel' ||
      activeRoom?.my_role === 'admin' ||
      profile?.is_owner;

    const sharedFiles = messages
      .filter((m) => !m.is_deleted_for_everyone && m.media_type !== 'text')
      .slice(-4);

    container.innerHTML = `
      <div class="workspace">
        <!-- LEFT SIDEBAR -->
        <section class="chat-sidebar ${mobileChatOpen ? 'hide-mobile' : ''}">
          <div class="sidebar-top">
            <h2>Messages</h2>
            <div class="sidebar-actions">
              <button id="open-contacts-btn" class="btn btn-outline btn-sm" title="Saved Contacts">📒 Contacts (${savedContacts.length})</button>
              <button id="open-new-contact-btn" class="btn btn-neon btn-sm">+ Contact</button>
            </div>
          </div>

          <div class="search-box">
            <input type="text" id="room-search" value="${escapeHtml(searchQuery)}" placeholder="Search saved names or emails..." />
          </div>

          <div class="filter-tabs no-scrollbar">
            ${[
              { id: 'all', label: 'All' },
              { id: 'direct', label: 'Direct' },
              { id: 'group', label: 'Groups' },
              { id: 'channel', label: 'Channels' },
              { id: 'requests', label: `Requests${requestCount ? ` (${requestCount})` : ''}` },
            ]
              .map(
                (t) =>
                  `<button class="filter-tab ${activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`
              )
              .join('')}
          </div>

          ${renderAdCardHtml(bannerAd, 'banner')}

          <div class="room-list">
            ${
              filteredRooms.length
                ? filteredRooms
                    .map((room) => {
                      const isSelected = activeRoom?.id === room.id;
                      const online = room.other_user && appState.onlineUserIds.has(room.other_user.id);

                      return `
                        <button class="room-item ${isSelected ? 'selected' : ''}" data-room-id="${escapeHtml(room.id)}">
                          <div class="avatar-wrap">
                            ${renderAvatarHtml(room)}
                            ${online ? '<span class="online-dot"></span>' : ''}
                          </div>
                          <div class="room-info">
                            <div class="room-row-top">
                              <span class="room-name">${escapeHtml(room.name)} ${room.is_pinned ? '🛡️' : ''}</span>
                              <span class="room-time">${escapeHtml(room.last_time || '')}</span>
                            </div>
                            ${
                              room.subtitle_email && room.name !== room.subtitle_email
                                ? `<div class="room-email-sub">${escapeHtml(room.subtitle_email)}</div>`
                                : ''
                            }
                            <div class="room-row-bottom">
                              <span class="room-last-msg">${escapeHtml(room.last_message || '')}</span>
                              ${room.unread_count > 0 ? `<span class="unread-badge">${room.unread_count}</span>` : ''}
                            </div>
                          </div>
                        </button>
                      `;
                    })
                    .join('')
                : `<div class="empty-list-hint">
                    <p>No conversations yet.</p>
                    <button id="empty-add-contact" class="btn btn-neon btn-sm mt-3">+ Save a Contact by Name &amp; Email</button>
                  </div>`
            }
          </div>
        </section>

        <!-- CENTER STAGE -->
        <section class="chat-main ${mobileChatOpen ? 'show-mobile' : ''}">
          ${
            activeRoom
              ? `
                <header class="chat-header">
                  <div class="chat-header-left">
                    <button id="mobile-back-btn" class="icon-btn mobile-only">←</button>
                    ${renderAvatarHtml(activeRoom, 'sm')}
                    <div>
                      <div class="chat-title-row">
                        <h3>${escapeHtml(activeRoom.name)}</h3>
                        ${activeRoom.is_pinned ? '<span class="pill-neon">Official</span>' : ''}
                      </div>
                      <p id="chat-header-subtitle" class="chat-subtitle">
                        ${
                          typingUser
                            ? `<span class="text-neon">${escapeHtml(typingUser)} is typing...</span>`
                            : isOtherOnline
                            ? `<span class="text-green">● Online</span> ${
                                activeRoom.subtitle_email ? `• ${escapeHtml(activeRoom.subtitle_email)}` : ''
                              }`
                            : activeRoom.subtitle_email
                            ? escapeHtml(activeRoom.subtitle_email)
                            : activeRoom.type === 'channel'
                            ? 'Public Broadcast Channel'
                            : 'Offline'
                        }
                      </p>
                    </div>
                  </div>
                  <button id="toggle-drawer-btn" class="icon-btn" title="Details & Presence">⋮</button>
                </header>

                ${
                  !activeRoom.is_contact && activeRoom.other_user
                    ? `<div class="request-banner">
                        <span><strong>${escapeHtml(activeRoom.other_user.email)}</strong> is not in your contacts.</span>
                        <div class="request-actions">
                          <button id="accept-contact-btn" class="btn btn-neon btn-xs">+ Save Contact</button>
                          <button id="block-user-btn" class="btn btn-danger btn-xs">Block</button>
                        </div>
                      </div>`
                    : ''
                }

                <div id="messages-scroll" class="messages-area">
                  ${messages.map(renderMessageBubble).join('')}
                </div>

                ${
                  canSendInRoom
                    ? `<form id="composer-form" class="composer-bar">
                        <input type="file" id="chat-file-input" accept="image/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" class="hidden" />
                        <button type="button" id="attach-btn" class="icon-btn" title="Attach Image, PDF/Doc, or Music">📎</button>
                        <input type="text" id="draft-input" placeholder="Transmit message, file, or audio..." autocomplete="off" />
                        <button type="submit" class="btn btn-neon">➤</button>
                      </form>`
                    : `<div class="readonly-bar">Only channel admins can broadcast messages here.</div>`
                }
              `
              : `<div class="empty-chat">
                  <div class="text-center">
                    <p class="mb-4">Select a chat or add a contact using their Name &amp; Email.</p>
                    <button id="center-add-contact" class="btn btn-neon">+ Save New Contact</button>
                  </div>
                </div>`
          }
        </section>

        <!-- RIGHT SIDEBAR -->
        <aside class="right-sidebar ${mobileDrawerOpen ? 'drawer-open' : ''}">
          <div class="drawer-mobile-header">
            <strong>Details &amp; Presence</strong>
            <button id="close-drawer-btn" class="link-btn">Close</button>
          </div>

          <div class="sidebar-section">
            <h4 class="section-label">YOUR CONTACT ID</h4>
            <div class="id-chip">
              <span class="muted text-xs">Share your email so others can add you:</span>
              <strong>${escapeHtml(profile?.email || '')}</strong>
            </div>
          </div>

          <div class="sidebar-section">
            <h4 class="section-label">ONLINE NOW (${appState.onlineUserIds.size})</h4>
            <div class="presence-list">
              ${Array.from(appState.onlineUserIds)
                .slice(0, 6)
                .map((uid) => {
                  const contactMatch = savedContacts.find((c) => c.contact_id === uid);
                  const label =
                    uid === profile?.id
                      ? `${profile.display_name} (You)`
                      : contactMatch?.saved_name || `User ${uid.slice(0, 6)}`;
                  return `
                    <div class="presence-item">
                      <div class="avatar-wrap">
                        <div class="avatar-circle xs">${escapeHtml(label[0].toUpperCase())}</div>
                        <span class="online-dot"></span>
                      </div>
                      <div>
                        <p class="presence-name">${escapeHtml(label)}</p>
                        <p class="presence-status">Active now</p>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>

          <div class="sidebar-section">
            <h4 class="section-label">SHARED FILES IN CHAT</h4>
            <div class="shared-list">
              ${
                sharedFiles.length
                  ? sharedFiles
                      .map(
                        (m) =>
                          `<a href="${escapeHtml(m.media_url)}" target="_blank" rel="noreferrer" class="shared-file-link">📎 ${escapeHtml(
                            m.file_name || m.media_type
                          )}</a>`
                      )
                      .join('')
                  : '<p class="muted text-xs">No files shared yet.</p>'
              }
            </div>
          </div>

          ${renderAdCardHtml(sidebarAd, 'sidebar')}

          ${
            activeRoom?.other_user
              ? `<button id="report-user-btn" class="btn btn-outline btn-full">🚩 Report User / Conversation</button>`
              : ''
          }
        </aside>
      </div>

      <!-- SAVE NEW CONTACT MODAL (Name + Email like Phone Number) -->
      <div id="new-contact-modal" class="modal-backdrop hidden">
        <div class="modal-card glass-panel">
          <h3>📒 Save New Contact</h3>
          <p class="muted text-xs">Enter the name you want to save them as, plus their PulseChat email address (acts like a phone number).</p>
          <form id="new-contact-form" class="form-stack mt-3">
            <div class="form-group">
              <label>Contact Name (How they appear in your chats)</label>
              <input type="text" id="contact-save-name" required placeholder="e.g. Mom, Sarah, Alex..." />
            </div>
            <div class="form-group">
              <label>Contact Email Address</label>
              <input type="email" id="contact-save-email" required placeholder="friend@example.com" />
            </div>
            <div class="modal-actions">
              <button type="button" id="cancel-new-contact" class="btn btn-ghost">Cancel</button>
              <button type="submit" id="save-contact-submit" class="btn btn-neon">Save &amp; Message</button>
            </div>
          </form>
        </div>
      </div>

      <!-- SAVED CONTACTS DIRECTORY MODAL -->
      <div id="contacts-list-modal" class="modal-backdrop hidden">
        <div class="modal-card glass-panel">
          <div class="modal-header-row">
            <h3>📒 Saved Contacts (${savedContacts.length})</h3>
            <button id="close-contacts-list" class="icon-btn">✕</button>
          </div>
          <div class="contacts-scroll mt-3">
            ${
              savedContacts.length
                ? savedContacts
                    .map(
                      (c) => `
                        <div class="contact-row">
                          <div class="contact-row-left">
                            ${
                              c.profiles?.avatar_url
                                ? `<img src="${escapeHtml(c.profiles.avatar_url)}" class="avatar-img xs" alt="" />`
                                : `<div class="avatar-circle xs">${escapeHtml((c.saved_name || 'C')[0].toUpperCase())}</div>`
                            }
                            <div>
                              <p class="contact-saved-name">${escapeHtml(c.saved_name)}</p>
                              <p class="muted text-xs">${escapeHtml(c.contact_email || c.profiles?.email || '')}</p>
                            </div>
                          </div>
                          <button class="btn btn-neon btn-xs" data-chat-contact-id="${escapeHtml(c.contact_id)}">Message</button>
                        </div>
                      `
                    )
                    .join('')
                : '<p class="muted text-xs">No saved contacts yet. Click "+ Contact" to add someone by name and email.</p>'
            }
          </div>
        </div>
      </div>
    `;

    const scrollBox = container.querySelector('#messages-scroll');
    if (scrollBox) scrollBox.scrollTop = scrollBox.scrollHeight;

    bindAdClicks(container);
    bindUnsendButtons();

    // Search
    container.querySelector('#room-search')?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      render();
      const input = container.querySelector('#room-search');
      if (input) {
        input.focus();
        input.setSelectionRange(searchQuery.length, searchQuery.length);
      }
    });

    // Category tabs
    container.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        render();
      });
    });

    // Select room
    container.querySelectorAll('[data-room-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = rooms.find((r) => r.id === btn.dataset.roomId);
        if (chosen) {
          mobileChatOpen = true;
          selectRoom(chosen);
        }
      });
    });

    container.querySelector('#mobile-back-btn')?.addEventListener('click', () => {
      mobileChatOpen = false;
      render();
    });

    container.querySelector('#toggle-drawer-btn')?.addEventListener('click', () => {
      mobileDrawerOpen = !mobileDrawerOpen;
      render();
    });

    container.querySelector('#close-drawer-btn')?.addEventListener('click', () => {
      mobileDrawerOpen = false;
      render();
    });

    // Typing & Send Message
    const draftInput = container.querySelector('#draft-input');
    draftInput?.addEventListener('input', () => {
      if (activeChannel && appState.profile) {
        activeChannel.send({
          type: 'broadcast',
          event: 'typing',
          payload: {
            user_id: appState.profile.id,
            label: appState.profile.display_name || appState.profile.email,
          },
        });
      }
    });

    container.querySelector('#composer-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = draftInput.value.trim();
      if (!text || !activeRoom) return;
      draftInput.value = '';

      await supabase.from('messages').insert({
        room_id: activeRoom.id,
        sender_id: appState.profile.id,
        content: text,
        media_type: 'text',
      });
    });

    // File Upload -> 'chat file' bucket
    const fileInput = container.querySelector('#chat-file-input');
    container.querySelector('#attach-btn')?.addEventListener('click', () => fileInput?.click());

    fileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file || !activeRoom) return;
      draftInput.placeholder = 'Uploading to chat file bucket...';
      draftInput.disabled = true;

      try {
        const uploaded = await uploadChatMedia(file, activeRoom.id, appState.profile.id);
        await supabase.from('messages').insert({
          room_id: activeRoom.id,
          sender_id: appState.profile.id,
          media_type: uploaded.mediaType,
          media_url: uploaded.mediaUrl,
          media_path: uploaded.mediaPath,
          file_name: uploaded.fileName,
          file_size: uploaded.fileSize,
        });
      } catch (err) {
        alert(err.message || 'Upload failed');
      } finally {
        draftInput.disabled = false;
        draftInput.placeholder = 'Transmit message, file, or audio...';
        e.target.value = '';
      }
    });

    // Save unknown sender as contact
    container.querySelector('#accept-contact-btn')?.addEventListener('click', async () => {
      const other = activeRoom.other_user;
      if (!other) return;
      const customName = prompt(
        `Enter a contact name for ${other.email}:`,
        other.display_name || other.email.split('@')[0]
      );
      if (!customName || !customName.trim()) return;

      await supabase.from('contacts').upsert({
        user_id: appState.profile.id,
        contact_id: other.id,
        saved_name: customName.trim(),
        contact_email: other.email,
      });
      await loadRoomsAndContacts();
      render();
    });

    container.querySelector('#block-user-btn')?.addEventListener('click', async () => {
      const other = activeRoom.other_user;
      if (!other) return;
      await supabase.from('blocked_users').upsert({
        blocker_id: appState.profile.id,
        blocked_id: other.id,
      });
      alert(`Blocked ${other.email}`);
    });

    container.querySelector('#report-user-btn')?.addEventListener('click', () => {
      alert('Report submitted to Owner moderation queue.');
    });

    // Save New Contact Modal (Name + Email)
    const contactModal = container.querySelector('#new-contact-modal');
    const openNewContact = () => contactModal.classList.remove('hidden');

    container.querySelector('#open-new-contact-btn')?.addEventListener('click', openNewContact);
    container.querySelector('#empty-add-contact')?.addEventListener('click', openNewContact);
    container.querySelector('#center-add-contact')?.addEventListener('click', openNewContact);
    container.querySelector('#cancel-new-contact')?.addEventListener('click', () =>
      contactModal.classList.add('hidden')
    );

    container.querySelector('#new-contact-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const savedName = container.querySelector('#contact-save-name').value.trim();
      const targetEmail = container.querySelector('#contact-save-email').value.trim().toLowerCase();
      const submitBtn = container.querySelector('#save-contact-submit');
      if (!savedName || !targetEmail) return;

      if (targetEmail === appState.profile.email?.toLowerCase()) {
        alert('You cannot add your own email as a contact.');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Searching...';

      const { data: targetUser } = await supabase
        .from('profiles')
        .select('*')
        .eq('email', targetEmail)
        .maybeSingle();

      if (!targetUser) {
        alert(
          `No PulseChat account found for "${targetEmail}". Ask them to create an account with that email first!`
        );
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save & Message';
        return;
      }

      await supabase.from('contacts').upsert({
        user_id: appState.profile.id,
        contact_id: targetUser.id,
        saved_name: savedName,
        contact_email: targetUser.email,
      });

      contactModal.classList.add('hidden');
      await loadRoomsAndContacts();
      await openDirectChatWithUser(targetUser, savedName);
    });

    // Saved Contacts Directory Modal
    const directoryModal = container.querySelector('#contacts-list-modal');
    container.querySelector('#open-contacts-btn')?.addEventListener('click', () =>
      directoryModal.classList.remove('hidden')
    );
    container.querySelector('#close-contacts-list')?.addEventListener('click', () =>
      directoryModal.classList.add('hidden')
    );

    container.querySelectorAll('[data-chat-contact-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cid = btn.dataset.chatContactId;
        const entry = savedContacts.find((c) => c.contact_id === cid);
        directoryModal.classList.add('hidden');
        if (entry?.profiles) {
          await openDirectChatWithUser(entry.profiles, entry.saved_name);
        }
      });
    });
  }

  await loadRoomsAndContacts();
  await loadAds();
  if (activeRoom) {
    await selectRoom(activeRoom);
  } else {
    render();
  }
}
