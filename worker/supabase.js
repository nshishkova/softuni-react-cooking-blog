// Small helpers for calling Supabase from the Worker.

// In production the key is a Worker secret (SUPABASE_ANON_KEY). In local development it is VITE_API_KEY from .env.local.
export function getSupabaseKey(env) {
  return env.SUPABASE_ANON_KEY || env.VITE_API_KEY;
}

// Reads from the Supabase REST API as the logged-in user, so the database rules (RLS) still apply.
export async function supabaseGet(context, path) {
  const { env, accessToken } = context;

  const response = await fetch(`${env.SUPABASE_URL}/rest/v1${path}`, {
    headers: {
      apikey: getSupabaseKey(env),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  });

  if (!response.ok) {
    throw new Error(`Supabase request failed with status ${response.status}`);
  }

  return response.json();
}

// Asks Supabase who the access token belongs to. Returns null if the token is invalid or expired.
export async function getUser(env, accessToken) {
  try {
    const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: getSupabaseKey(env),
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      return null;
    }

    const user = await response.json();

    return user?.id ? user : null;
  } catch {
    return null;
  }
}
