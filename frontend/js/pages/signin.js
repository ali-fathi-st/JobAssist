/**
 * Sign in (signin.html), one page for every account step:
 *   ?mode=signin  (default) email + password
 *   ?mode=signup  create an account (Supabase may email a confirmation link)
 *   ?mode=forgot  email a password-reset link
 *   ?mode=reset   choose a new password (the reset email links here)
 * ?next=page.html says where to go afterwards (only this site's pages).
 */
import { h, render, $, withBusy } from "../lib/dom.js";
import { getParams } from "../lib/url.js";
import { icon } from "../ui/icons.js";
import {
  accountsConfigured,
  currentUser,
  getClient,
  safeNext,
  sendPasswordReset,
  signIn,
  signInUrl,
  signUp,
  updatePassword,
} from "../auth.js";

const params = getParams();
const next = safeNext(params.next);
const mode = ["signin", "signup", "forgot", "reset"].includes(params.mode) ? params.mode : "signin";

const TITLES = {
  signin: "Sign in",
  signup: "Create your account",
  forgot: "Reset your password",
  reset: "Choose a new password",
};

function goNext() {
  location.replace(next);
}

function alertBox(kind, text) {
  return h(
    "div",
    { class: "alert", role: kind === "error" ? "alert" : "status" },
    icon(kind === "error" ? "error" : "check-circle"),
    h("div", { class: "alert__text" }, h("span", {}, text)),
  );
}

function tabs() {
  const link = (m, label) =>
    h(
      "a",
      { href: signInUrl(next, m), "aria-current": mode === m ? "page" : null },
      label,
    );
  return h("nav", { class: "auth-tabs", "aria-label": "Account" }, link("signin", "Sign in"), link("signup", "Create account"));
}

function field(id, label, attrs, hint) {
  return h(
    "div",
    { class: "field" },
    h("label", { for: id }, label),
    h("input", { class: "input", id, name: id, required: true, ...attrs }),
    hint ? h("p", { class: "field__hint" }, hint) : null,
  );
}

/** A form whose submit runs action(values); errors show above the button. */
function authForm(fields, submitLabel, busyLabel, action, extra = null) {
  const message = h("div", { "aria-live": "polite" });
  const submit = h("button", { type: "submit", class: "btn btn--primary" }, submitLabel);
  const form = h("form", { class: "auth-form", novalidate: false }, ...fields, message, submit, extra);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    render(message);
    const values = Object.fromEntries(new FormData(form));
    await withBusy(submit, busyLabel, async () => {
      try {
        await action(values, message);
      } catch (error) {
        render(message, alertBox("error", error.message));
      }
    });
  });
  return form;
}

function signInView() {
  return [
    tabs(),
    params.confirmed ? alertBox("ok", "Your email is confirmed. Sign in to continue.") : null,
    authForm(
      [
        field("email", "Email", { type: "email", autocomplete: "email" }),
        field("password", "Password", { type: "password", autocomplete: "current-password" }),
      ],
      "Sign in",
      "Signing in…",
      async ({ email, password }) => {
        await signIn(email.trim(), password);
        goNext();
      },
      h("p", { class: "small" }, h("a", { href: `signin.html?mode=forgot&next=${encodeURIComponent(next)}` }, "Forgot your password?")),
    ),
  ];
}

function signUpView() {
  return [
    tabs(),
    authForm(
      [
        field("email", "Email", { type: "email", autocomplete: "email" }),
        field(
          "password",
          "Password",
          { type: "password", autocomplete: "new-password", minlength: 8 },
          "At least 8 characters.",
        ),
      ],
      "Create account",
      "Creating…",
      async ({ email, password }, message) => {
        const { needsConfirmation } = await signUp(email.trim(), password, next);
        if (!needsConfirmation) return goNext();
        render(
          $("#auth-content"),
          alertBox("ok", `Almost done: we sent a link to ${email.trim()}. Open it to confirm your email, then sign in.`),
          h("p", { class: "small ink-2" }, "No email after a few minutes? Check your spam folder."),
          h("a", { class: "btn", href: signInUrl(next) }, "Back to sign in"),
        );
      },
      h("p", { class: "small muted" }, "Free. JobAssist never applies for you or contacts employers."),
    ),
  ];
}

function forgotView() {
  return [
    h("p", { class: "ink-2" }, "Enter your account's email and we'll send a link to choose a new password."),
    authForm(
      [field("email", "Email", { type: "email", autocomplete: "email" })],
      "Send reset link",
      "Sending…",
      async ({ email }) => {
        await sendPasswordReset(email.trim());
        render(
          $("#auth-content"),
          alertBox("ok", `If there's an account for ${email.trim()}, a reset link is on its way.`),
          h("a", { class: "btn", href: signInUrl(next) }, "Back to sign in"),
        );
      },
    ),
  ];
}

async function resetView() {
  // The reset email's link signs the person in for this one step.
  const user = await currentUser();
  if (!user)
    return [
      alertBox("error", "This reset link has expired or was already used. Ask for a new one."),
      h("a", { class: "btn", href: "signin.html?mode=forgot" }, "Send a new link"),
    ];
  return [
    authForm(
      [
        field(
          "password",
          "New password",
          { type: "password", autocomplete: "new-password", minlength: 8 },
          "At least 8 characters.",
        ),
      ],
      "Save password",
      "Saving…",
      async ({ password }) => {
        await updatePassword(password);
        location.replace("dashboard.html");
      },
    ),
  ];
}

async function start() {
  document.title = `${TITLES[mode]} | JobAssist`;
  $("#auth-title").textContent = TITLES[mode];
  if (!accountsConfigured) {
    render(
      $("#auth-content"),
      alertBox("error", "Accounts are being set up and will open soon. Meanwhile, you can browse jobs without an account."),
      h("a", { class: "btn btn--primary", href: "index.html" }, "Browse jobs"),
    );
    return;
  }
  try {
    await getClient(); // also finishes sign-in from an email link (confirm or reset)
    if (mode !== "reset" && (await currentUser())) return goNext(); // already signed in
    const views = { signin: signInView, signup: signUpView, forgot: forgotView, reset: resetView };
    render($("#auth-content"), ...(await views[mode]()));
    $("#auth-content").removeAttribute("role");
    $("#auth-content").querySelector("input")?.focus();
  } catch (error) {
    console.error(error);
    render(
      $("#auth-content"),
      alertBox("error", "Can't reach the account service right now. Check your connection and reload the page."),
    );
  }
}

start();
