# PulseChat — Futuristic HTML, CSS & JavaScript + Supabase

## What's Configured
- **Supabase Project URL & Key** pre-configured in `js/config.js`
- **Storage Buckets** mapped to your exact bucket names:
  - `profile-pictures` (Settings → Upload Profile Picture)
  - `channels` (Channels → Create Channel / Hub cover image)
  - `discovery` (Pulse 24h → Broadcast 24h Pulse)
  - `chat file` (Chat composer → Attach images, audio, and documents)
- **Authentication First**: Opening the app prompts you to **Sign In** or **Create Account** with **Email + Password**.
- **Contacts by Name + Email**: Users save contacts by typing a custom contact name and their friend's email address (which acts like a phone number).

## Important One-Time SQL Step
Because we added the `email` column on `profiles`, `contact_email` on `contacts`, and storage policies for your 4 buckets (`profile-pictures`, `channels`, `discovery`, `chat file`), run **`supabase/migrations/001_initial_schema.sql`** in your Supabase **SQL Editor** once so everything connects cleanly.
