import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async (_req) => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  );

  const { data: expiredPosts, error: fetchError } = await supabase
    .from('discovery_posts')
    .select('id, storage_path')
    .lte('expires_at', new Date().toISOString());

  if (fetchError) {
    return new Response(JSON.stringify({ error: fetchError.message }), { status: 500 });
  }

  if (!expiredPosts || expiredPosts.length === 0) {
    return new Response(JSON.stringify({ deleted: 0 }), { status: 200 });
  }

  const paths = expiredPosts.map((p) => p.storage_path).filter(Boolean);
  if (paths.length > 0) {
    await supabase.storage.from('discovery').remove(paths);
  }

  const ids = expiredPosts.map((p) => p.id);
  await supabase.from('discovery_posts').delete().in('id', ids);

  return new Response(JSON.stringify({ deleted: ids.length }), {
    headers: { 'Content-Type': 'application/json' },
    status: 200,
  });
});
