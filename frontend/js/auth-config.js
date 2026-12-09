/**
 * ACCOUNT SETTINGS: where sign-up and sign-in happen (Supabase Auth).
 *
 * supabaseUrl      Your project's URL, e.g. "https://abcd1234.supabase.co"
 *                  (Supabase: Project Settings > API > Project URL).
 * supabaseAnonKey  The "publishable" key (sb_publishable_...) or the older
 *                  "anon" key (eyJ...) from Project Settings > API Keys. It's
 *                  made to be public: it only lets visitors sign up and sign
 *                  in, and your database's row-level security decides what else.
 *
 * NEVER put a "secret" key (sb_secret_...), the "service_role" key or your
 * database password here: this folder is public on GitHub Pages.
 *
 * Leave both empty and the site still works on your own computer (localhost)
 * without accounts; on the internet, the app pages ask visitors to sign in,
 * and the sign-in page says accounts aren't set up yet.
 */
export const authConfig = {
  supabaseUrl: "https://kwptvkhbxbwwxtbcjnwm.supabase.co",
  supabaseAnonKey: "sb_publishable_NQUHXd6VsEZT4XpF6DNhcw_14YAeQYV",
};
