/**
 * Accounts: sign up, sign in, sign out, and keeping the app pages
 * (dashboard, jobs, applications...) for signed-in people only.
 *
 * Supabase Auth does the real work (passwords, email confirmation,
 * sessions). Its JavaScript library loads from a CDN only when it's needed,
 * so pages that don't touch accounts load nothing extra.
 *
 * About the page guard: the website is static, so hiding pages in the
 * browser is a convenience, not a lock. Anything private must come from a
 * server that checks the user's session (Supabase row-level security, or the
 * backend), never from files in this folder.
 */
import { authConfig } from "./auth-config.js";

const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.1/+esm";

export const accountsConfigured = Boolean(
  authConfig.supabaseUrl && authConfig.supabaseAnonKey,
);

const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(
  globalThis.location?.hostname,
);

/** Where Supabase keeps the session in this browser (its default key name). */
function storageKey() {
  try {
    const ref = new URL(authConfig.supabaseUrl).hostname.split(".")[0];
    return `sb-${ref}-auth-token`;
  } catch {
    return null;
  }
}

function storedSession() {
  const key = storageKey();
  if (!key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // storage blocked (private mode) or unreadable
  }
}

/** Fast, offline guess: is someone signed in on this browser? */
export function hasStoredSession() {
  const s = storedSession();
  return Boolean(s && s.refresh_token && s.user);
}

/** The signed-in person's email, from the stored session (no network). */
export function storedEmail() {
  return storedSession()?.user?.email ?? null;
}

let clientPromise = null;
/** The Supabase client, loaded on first use. */
export function getClient() {
  if (!accountsConfigured)
    return Promise.reject(new Error("Accounts aren't set up yet."));
  clientPromise ??= import(SUPABASE_JS).then(({ createClient }) =>
    createClient(authConfig.supabaseUrl, authConfig.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    }),
  );
  return clientPromise;
}

/** The signed-in user (checked with Supabase), or null. */
export async function currentUser() {
  if (!accountsConfigured) return null;
  const client = await getClient();
  const { data } = await client.auth.getSession();
  return data.session?.user ?? null;
}

/**
 * Only allow coming back to one of this site's own pages, never another
 * website (so a crafted ?next= link can't send people elsewhere).
 */
export function safeNext(next, fallback = "dashboard.html") {
  return typeof next === "string" && /^[a-z0-9-]+\.html(\?[^#\s]*)?$/i.test(next)
    ? next
    : fallback;
}

/** The current page's address, as a ?next= value. */
export function currentPageForNext() {
  const page = location.pathname.split("/").pop() || "index.html";
  return `${page}${location.search}`;
}

export function signInUrl(next = currentPageForNext(), mode = "signin") {
  const params = new URLSearchParams({ next });
  if (mode === "signup") params.set("mode", "signup");
  return `signin.html?${params}`;
}

/**
 * Called first on every app page. Sends signed-out visitors to the sign-in
 * page and returns false; returns true when the page may show.
 * On your own computer with accounts not set up, pages stay open so you can
 * keep developing.
 */
export function guardPage() {
  if (!accountsConfigured && isLocal) return true;
  if (!hasStoredSession()) {
    location.replace(signInUrl());
    return false;
  }
  // The stored session looks fine; confirm with Supabase in the background
  // (it may have been signed out elsewhere or expired).
  currentUser()
    .then((user) => {
      if (!user) location.replace(signInUrl());
    })
    .catch(() => {}); // offline: keep showing the page
  return true;
}

function friendly(error) {
  const text = error?.message ?? String(error);
  if (/invalid login credentials/i.test(text))
    return "That email and password don't match an account.";
  if (/email not confirmed/i.test(text))
    return "Confirm your email first: open the link we sent you, then sign in.";
  if (/already registered|already exists/i.test(text))
    return "There's already an account with that email. Sign in instead.";
  if (/password/i.test(text) && /least|short|weak/i.test(text))
    return "Choose a longer password: at least 8 characters.";
  if (/failed to fetch|network/i.test(text))
    return "Can't reach the account service. Check your connection and try again.";
  return text;
}

export async function signIn(email, password) {
  const client = await getClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(friendly(error));
  return data.user;
}

/**
 * Create an account. Returns { user, needsConfirmation }: when Supabase
 * requires email confirmation, there's no session until the link is opened.
 */
export async function signUp(email, password, next) {
  const client = await getClient();
  const back = new URL(signInUrl(next), location.href);
  back.searchParams.set("confirmed", "1");
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: back.href },
  });
  if (error) throw new Error(friendly(error));
  // Supabase hides whether an email is taken: an existing address comes back
  // with no identities. Say so plainly instead of waiting for an email.
  if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length)
    throw new Error(friendly({ message: "already registered" }));
  return { user: data.user, needsConfirmation: !data.session };
}

export async function sendPasswordReset(email) {
  const client = await getClient();
  const back = new URL("signin.html?mode=reset", location.href);
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: back.href });
  if (error) throw new Error(friendly(error));
}

export async function updatePassword(password) {
  const client = await getClient();
  const { error } = await client.auth.updateUser({ password });
  if (error) throw new Error(friendly(error));
}

export async function signOut() {
  if (accountsConfigured) {
    const client = await getClient();
    await client.auth.signOut();
  }
  location.href = "index.html";
}
