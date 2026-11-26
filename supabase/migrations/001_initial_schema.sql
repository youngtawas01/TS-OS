-- ============================================================================
-- PULSECHAT SUPABASE SCHEMA & PATCH
-- Tailored for:
--   - Email + Password Auth (Email acts like the user's phone number / ID)
--   - Saving contacts using Custom Name + Email
--   - Buckets: 'profile-pictures', 'channels', 'discovery', 'chat file'
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. PROFILES TABLE (Includes email column so users can look up & save contacts by email)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  status_text TEXT DEFAULT 'Available',
  is_owner BOOLEAN DEFAULT FALSE,
  is_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- If you already ran the previous SQL, safely add the email column and backfill from auth.users
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT UNIQUE;
UPDATE public.profiles p
SET email = LOWER(u.email)
FROM auth.users u
WHERE p.id = u.id AND p.email IS NULL;

-- 2. CONTACTS & BLOCKED USERS (saved_name = custom contact name, contact_email = email ID)
CREATE TABLE IF NOT EXISTS public.contacts (
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  saved_name TEXT NOT NULL,
  contact_email TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, contact_id)
);
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS contact_email TEXT;

CREATE TABLE IF NOT EXISTS public.blocked_users (
  blocker_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id)
);

-- 3. ROOMS (Direct, Groups, Channels, Owner Direct)
CREATE TABLE IF NOT EXISTS public.rooms (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT,
  description TEXT,
  avatar_url TEXT,
  type TEXT NOT NULL CHECK (type IN ('direct', 'group', 'channel', 'owner_direct')),
  is_public BOOLEAN DEFAULT FALSE,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.room_members (
  room_id UUID REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  last_read_at TIMESTAMPTZ DEFAULT NOW(),
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

-- 4. MESSAGES
CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  room_id UUID REFERENCES public.rooms(id) ON DELETE CASCADE NOT NULL,
  sender_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  content TEXT,
  media_type TEXT DEFAULT 'text' CHECK (media_type IN ('text', 'image', 'document', 'audio')),
  media_url TEXT,
  media_path TEXT,
  file_name TEXT,
  file_size BIGINT,
  is_deleted_for_everyone BOOLEAN DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. 24-HOUR DISCOVERY FEED & LIKES
CREATE TABLE IF NOT EXISTS public.discovery_posts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  image_url TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  caption TEXT,
  visibility_scope TEXT NOT NULL DEFAULT 'public' CHECK (visibility_scope IN ('public', 'groups_channels_only')),
  target_room_ids UUID[] DEFAULT '{}',
  likes_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '24 hours')
);

CREATE TABLE IF NOT EXISTS public.discovery_likes (
  post_id UUID REFERENCES public.discovery_posts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (post_id, user_id)
);

CREATE OR REPLACE FUNCTION public.handle_discovery_like()
RETURNS TRIGGER AS $$
BEGIN
  IF (TG_OP = 'INSERT') THEN
    UPDATE public.discovery_posts SET likes_count = likes_count + 1 WHERE id = NEW.post_id;
    RETURN NEW;
  ELSIF (TG_OP = 'DELETE') THEN
    UPDATE public.discovery_posts SET likes_count = GREATEST(likes_count - 1, 0) WHERE id = OLD.post_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_discovery_like_change ON public.discovery_likes;
CREATE TRIGGER on_discovery_like_change
AFTER INSERT OR DELETE ON public.discovery_likes
FOR EACH ROW EXECUTE FUNCTION public.handle_discovery_like();

-- 6. ADS & REPORTS
CREATE TABLE IF NOT EXISTS public.ads (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL,
  description TEXT,
  media_url TEXT,
  target_link TEXT NOT NULL,
  cta_text TEXT DEFAULT 'Learn More',
  placement TEXT NOT NULL CHECK (placement IN ('discovery_feed', 'chat_list_banner', 'right_sidebar')),
  target_audience TEXT DEFAULT 'all' CHECK (target_audience IN ('all', 'specific_channels', 'unverified_users')),
  target_channel_ids UUID[] DEFAULT '{}',
  is_active BOOLEAN DEFAULT TRUE,
  impressions_count INTEGER DEFAULT 0,
  clicks_count INTEGER DEFAULT 0,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reports (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  reporter_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('message', 'discovery_post', 'user')),
  target_id UUID NOT NULL,
  reason TEXT NOT NULL,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================================
-- TRIGGER: AUTO-CREATE PROFILE WITH EMAIL + DISPLAY NAME ON SIGNUP
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  clean_email TEXT;
  extracted_username TEXT;
  display_label TEXT;
  owner_uuid UUID;
  new_room_id UUID;
  is_first_admin BOOLEAN;
BEGIN
  clean_email := LOWER(TRIM(NEW.email));
  extracted_username := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'username'), ''),
    split_part(clean_email, '@', 1) || '_' || substr(NEW.id::text, 1, 4)
  );
  display_label := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'display_name'), ''),
    split_part(clean_email, '@', 1)
  );

  -- First user or 'admin@...' becomes Platform Owner
  SELECT NOT EXISTS (SELECT 1 FROM public.profiles WHERE is_owner = TRUE)
    AND (LOWER(extracted_username) = 'admin' OR clean_email LIKE 'admin@%')
  INTO is_first_admin;

  INSERT INTO public.profiles (id, email, username, display_name, is_owner, is_verified)
  VALUES (
    NEW.id,
    clean_email,
    LOWER(extracted_username),
    display_label,
    is_first_admin,
    is_first_admin
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    display_name = EXCLUDED.display_name;

  SELECT id INTO owner_uuid FROM public.profiles WHERE is_owner = TRUE LIMIT 1;

  IF owner_uuid IS NOT NULL AND owner_uuid <> NEW.id THEN
    INSERT INTO public.rooms (name, type, is_public, owner_id)
    VALUES ('Official Support & Announcements', 'owner_direct', FALSE, owner_uuid)
    RETURNING id INTO new_room_id;

    INSERT INTO public.room_members (room_id, user_id, role)
    VALUES
      (new_room_id, owner_uuid, 'admin'),
      (new_room_id, NEW.id, 'member');

    INSERT INTO public.contacts (user_id, contact_id, saved_name, contact_email)
    SELECT NEW.id, owner_uuid, 'Official Owner', p.email
    FROM public.profiles p WHERE p.id = owner_uuid
    ON CONFLICT DO NOTHING;

    INSERT INTO public.messages (room_id, sender_id, content, media_type)
    VALUES (
      new_room_id,
      owner_uuid,
      'Welcome to PulseChat! Save contacts using their name and email address to start messaging.',
      'text'
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- RPC: UNSEND MESSAGE & GLOBAL BROADCAST
-- ============================================================================
CREATE OR REPLACE FUNCTION public.unsend_message(p_message_id UUID)
RETURNS VOID AS $$
DECLARE
  v_sender_id UUID;
BEGIN
  SELECT sender_id INTO v_sender_id FROM public.messages WHERE id = p_message_id;
  IF v_sender_id IS NULL THEN
    RAISE EXCEPTION 'Message not found';
  END IF;

  IF v_sender_id <> auth.uid() AND NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_owner = TRUE
  ) THEN
    RAISE EXCEPTION 'Not authorized to unsend this message';
  END IF;

  UPDATE public.messages
  SET
    content = NULL,
    media_url = NULL,
    media_path = NULL,
    file_name = NULL,
    is_deleted_for_everyone = TRUE,
    deleted_at = NOW()
  WHERE id = p_message_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.send_global_broadcast(p_content TEXT)
RETURNS INTEGER AS $$
DECLARE
  v_owner_id UUID := auth.uid();
  v_count INTEGER := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_owner_id AND is_owner = TRUE) THEN
    RAISE EXCEPTION 'Only the platform owner can send global broadcasts';
  END IF;

  INSERT INTO public.messages (room_id, sender_id, content, media_type)
  SELECT r.id, v_owner_id, p_content, 'text'
  FROM public.rooms r
  WHERE r.type = 'owner_direct';

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- RLS POLICIES
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Profiles viewable by authenticated users" ON public.profiles;
CREATE POLICY "Profiles viewable by authenticated users" ON public.profiles
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE TO authenticated USING (auth.uid() = id);

DROP POLICY IF EXISTS "Manage own contacts" ON public.contacts;
CREATE POLICY "Manage own contacts" ON public.contacts
  FOR ALL TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Manage own blocks" ON public.blocked_users;
CREATE POLICY "Manage own blocks" ON public.blocked_users
  FOR ALL TO authenticated USING (auth.uid() = blocker_id);

DROP POLICY IF EXISTS "View joined or public rooms" ON public.rooms;
CREATE POLICY "View joined or public rooms" ON public.rooms
  FOR SELECT TO authenticated USING (
    is_public = TRUE OR
    EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = id AND rm.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Authenticated users create rooms" ON public.rooms;
CREATE POLICY "Authenticated users create rooms" ON public.rooms
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owners update rooms" ON public.rooms;
CREATE POLICY "Owners update rooms" ON public.rooms
  FOR UPDATE TO authenticated USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS "View members of accessible rooms" ON public.room_members;
CREATE POLICY "View members of accessible rooms" ON public.room_members
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = room_id AND (r.is_public = TRUE OR EXISTS (
        SELECT 1 FROM public.room_members rm2 WHERE rm2.room_id = r.id AND rm2.user_id = auth.uid()
      ))
    )
  );

DROP POLICY IF EXISTS "Join public rooms or added by admin" ON public.room_members;
CREATE POLICY "Join public rooms or added by admin" ON public.room_members
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid() OR
    EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = room_id AND rm.user_id = auth.uid() AND rm.role = 'admin')
  );

DROP POLICY IF EXISTS "Update own read receipt" ON public.room_members;
CREATE POLICY "Update own read receipt" ON public.room_members
  FOR UPDATE TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Read messages in joined rooms" ON public.messages;
CREATE POLICY "Read messages in joined rooms" ON public.messages
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = room_id AND rm.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Send messages respecting channel admin rules and blocks" ON public.messages;
CREATE POLICY "Send messages respecting channel admin rules and blocks" ON public.messages
  FOR INSERT TO authenticated WITH CHECK (
    sender_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.room_members rm
      JOIN public.rooms r ON r.id = rm.room_id
      WHERE rm.room_id = room_id
        AND rm.user_id = auth.uid()
        AND (r.type <> 'channel' OR rm.role = 'admin')
    )
  );

DROP POLICY IF EXISTS "Sender can update/unsend own message" ON public.messages;
CREATE POLICY "Sender can update/unsend own message" ON public.messages
  FOR UPDATE TO authenticated USING (sender_id = auth.uid());

DROP POLICY IF EXISTS "View non-expired discovery posts by scope" ON public.discovery_posts;
CREATE POLICY "View non-expired discovery posts by scope" ON public.discovery_posts
  FOR SELECT TO authenticated USING (
    expires_at > NOW() AND (
      visibility_scope = 'public'
      OR user_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.room_members rm1
        JOIN public.room_members rm2 ON rm1.room_id = rm2.room_id
        WHERE rm1.user_id = auth.uid() AND rm2.user_id = discovery_posts.user_id
      )
    )
  );

DROP POLICY IF EXISTS "Create discovery posts" ON public.discovery_posts;
CREATE POLICY "Create discovery posts" ON public.discovery_posts
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Delete own discovery posts or owner moderation" ON public.discovery_posts;
CREATE POLICY "Delete own discovery posts or owner moderation" ON public.discovery_posts
  FOR DELETE TO authenticated USING (
    user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_owner = TRUE)
  );

DROP POLICY IF EXISTS "View likes" ON public.discovery_likes;
CREATE POLICY "View likes" ON public.discovery_likes FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "Toggle own like" ON public.discovery_likes;
CREATE POLICY "Toggle own like" ON public.discovery_likes FOR ALL TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "View active ads" ON public.ads;
CREATE POLICY "View active ads" ON public.ads FOR SELECT TO authenticated USING (is_active = TRUE);

DROP POLICY IF EXISTS "Owner manages ads" ON public.ads;
CREATE POLICY "Owner manages ads" ON public.ads FOR ALL TO authenticated USING (
  EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_owner = TRUE)
);

DROP POLICY IF EXISTS "Users submit reports" ON public.reports;
CREATE POLICY "Users submit reports" ON public.reports FOR INSERT TO authenticated WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS "Owner manages reports" ON public.reports;
CREATE POLICY "Owner manages reports" ON public.reports FOR ALL TO authenticated USING (
  EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_owner = TRUE)
);

-- ============================================================================
-- STORAGE BUCKETS & POLICIES FOR YOUR 4 BUCKETS:
-- 'profile-pictures', 'channels', 'discovery', 'chat file'
-- ============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('profile-pictures', 'profile-pictures', TRUE),
  ('channels', 'channels', TRUE),
  ('discovery', 'discovery', TRUE),
  ('chat file', 'chat file', TRUE)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Allow authenticated uploads across app buckets" ON storage.objects;
CREATE POLICY "Allow authenticated uploads across app buckets" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('profile-pictures', 'channels', 'discovery', 'chat file'));

DROP POLICY IF EXISTS "Allow authenticated updates across app buckets" ON storage.objects;
CREATE POLICY "Allow authenticated updates across app buckets" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id IN ('profile-pictures', 'channels', 'discovery', 'chat file'));

DROP POLICY IF EXISTS "Allow authenticated deletes across app buckets" ON storage.objects;
CREATE POLICY "Allow authenticated deletes across app buckets" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id IN ('profile-pictures', 'channels', 'discovery', 'chat file'));

DROP POLICY IF EXISTS "Allow public read across app buckets" ON storage.objects;
CREATE POLICY "Allow public read across app buckets" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id IN ('profile-pictures', 'channels', 'discovery', 'chat file'));
