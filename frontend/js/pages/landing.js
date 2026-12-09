/**
 * Landing page (index.html): public, no account needed. Lists real jobs in
 * the area nearest the visitor (from the browser's location, if they allow
 * it), with two buttons on each job:
 *   Apply                  signed out: create an account or sign in first;
 *                          signed in: go to the employer's application.
 *   See original posting   opens the job on the employer's site.
 *
 * The list is data/jobs.json (backend/scripts/export_public_jobs.py).
 * Postings come from other websites, so they're untrusted: everything is
 * inserted as text, and only http(s) links become clickable.
 */
import { h, render, $, debounce } from "../lib/dom.js";
import { getParams, setParams } from "../lib/url.js";
import { icon } from "../ui/icons.js";
import { closeButton } from "../ui/dialog.js";
import { emptyState, loadingRows } from "../ui/states.js";
import { formatDate, formatDateTime, formatRelative, formatSalary, pluralize } from "../lib/format.js";
import { EMPLOYMENT_TYPE_LABEL } from "../lib/status.js";
import { MAX_AREA_KM, filterJobs, nearestArea, safeUrl, sortJobs } from "../lib/public-jobs.js";
import { accountsConfigured, hasStoredSession, signInUrl, storedEmail } from "../auth.js";

const DATA_URL = "data/jobs.json";
const PAGE_SIZE = 20;
const AREA_KEY = "jobassist.area"; // the visitor's last chosen area, on this browser only
const DEFAULT_AREA = "edmonton";
const form = $("#filters");

let data = null;
let shown = PAGE_SIZE;

const signedIn = () => hasStoredSession();

// ---- Header: sign in / create account, or a way back to the app ----
function renderAccountNav() {
  if (!signedIn()) return; // the HTML already has Sign in + Create account
  render(
    $("#account-nav"),
    h("span", { class: "small ink-2 site-header__email" }, storedEmail() ?? ""),
    h("a", { class: "btn btn--primary", href: "dashboard.html" }, "Open dashboard"),
  );
}

// ---- Remembering the area (a convenience; fine if storage is blocked) ----
function savedArea() {
  try {
    return window.localStorage.getItem(AREA_KEY);
  } catch {
    return null;
  }
}
function saveArea(id) {
  try {
    window.localStorage.setItem(AREA_KEY, id);
  } catch {
    /* private mode: just don't remember */
  }
}

function areaName(id) {
  return data?.areas.find((a) => a.id === id)?.name ?? id;
}

function setWhere(text) {
  $("#where").textContent = text;
}

// ---- Location ----
function locate({ fromButton = false } = {}) {
  if (!("geolocation" in navigator)) {
    if (fromButton) setWhere("This browser can't share its location. Choose your area instead.");
    return;
  }
  const button = $("#locate");
  button.disabled = true;
  button.replaceChildren("Finding you…");
  navigator.geolocation.getCurrentPosition(
    (position) => {
      button.disabled = false;
      button.replaceChildren(icon("map-pin"), "Use my location");
      const best = nearestArea(data.areas, position.coords.latitude, position.coords.longitude);
      if (!best) return;
      if (best.km > MAX_AREA_KM) {
        setWhere(
          `JobAssist doesn't list jobs near you yet (it covers Alberta). Showing ${areaName(form.elements.area.value)}; choose another area any time.`,
        );
        return;
      }
      form.elements.area.value = best.area.id;
      saveArea(best.area.id);
      setWhere(`Showing jobs in and around ${best.area.name}, the area nearest you.`);
      shown = PAGE_SIZE;
      update();
    },
    (error) => {
      button.disabled = false;
      button.replaceChildren(icon("map-pin"), "Use my location");
      const why =
        error.code === error.PERMISSION_DENIED
          ? "Location is off for this site"
          : "Your location isn't available right now";
      setWhere(`${why}, so you're seeing ${areaName(form.elements.area.value)}. Choose your area above.`);
    },
    { maximumAge: 10 * 60 * 1000, timeout: 15000 },
  );
}

// ---- Apply: account first, then the employer's site ----
const dialog = $("#apply-dialog");
dialog.querySelector(".dialog__head").append(closeButton(dialog));
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});

function openApply(job) {
  const url = safeUrl(job.url);
  $("#apply-job").textContent = `${job.title} · ${job.company}`;
  if (!signedIn()) {
    const back = `index.html?apply=${encodeURIComponent(job.id)}`;
    $("#apply-title").textContent = "Create an account to apply";
    render(
      $("#apply-body"),
      h(
        "p",
        {},
        "With a free JobAssist account you can track this application: when you applied, the résumé you sent, and when to follow up.",
      ),
      accountsConfigured
        ? null
        : h("p", { class: "small muted" }, "Accounts are being set up and will open soon."),
    );
    render(
      $("#apply-foot"),
      h("a", { class: "btn", href: signInUrl(back, "signin") }, "Sign in"),
      h("a", { class: "btn btn--primary", href: signInUrl(back, "signup") }, "Create account"),
    );
  } else {
    $("#apply-title").textContent = "Apply on the employer's site";
    render(
      $("#apply-body"),
      h(
        "p",
        {},
        `You'll apply on ${job.company}'s own site. JobAssist never applies for you. When you're done, record it in your applications so you know when to follow up.`,
      ),
    );
    render(
      $("#apply-foot"),
      h("a", { class: "btn", href: "applications.html" }, "My applications"),
      url
        ? h(
            "a",
            {
              class: "btn btn--primary",
              href: url,
              target: "_blank",
              rel: "noopener noreferrer nofollow",
              onclick: () => dialog.close(),
            },
            "Go to application",
            icon("external"),
          )
        : null,
    );
  }
  dialog.showModal();
}

// ---- Rendering ----
function jobCard(job) {
  const url = safeUrl(job.url);
  const salary = formatSalary(job.salary_min, job.salary_max, job.salary_currency);
  const type = job.employment_type !== "unknown" ? EMPLOYMENT_TYPE_LABEL[job.employment_type] : null;
  return h(
    "li",
    { class: "job-card" },
    h(
      "div",
      { class: "job-card__main" },
      h("h3", { class: "job-card__title" }, job.title),
      h(
        "div",
        { class: "meta" },
        h("span", {}, job.company),
        h("span", { class: "job-card__where", title: job.location ?? "" }, job.location ?? ""),
        salary ? h("span", {}, salary) : null,
        type ? h("span", {}, type) : null,
      ),
      job.summary ? h("p", { class: "job-summary small ink-2" }, job.summary) : null,
      h(
        "p",
        { class: "small muted" },
        job.posted_at
          ? h(
              "time",
              { datetime: job.posted_at, title: formatDateTime(job.posted_at) },
              `Posted ${formatRelative(job.posted_at).toLowerCase()}`,
            )
          : "Posted date not stated",
        ` · ${job.source_label}`,
      ),
    ),
    h(
      "div",
      { class: "job-card__actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn btn--primary",
          "aria-label": `Apply: ${job.title} at ${job.company}`,
          onclick: () => openApply(job),
        },
        "Apply",
      ),
      url
        ? h(
            "a",
            {
              class: "btn",
              href: url,
              target: "_blank",
              rel: "noopener noreferrer nofollow",
              "aria-label": `See the original posting for ${job.title} at ${job.company} (opens in a new tab)`,
            },
            "See original posting",
            icon("external"),
          )
        : null,
    ),
  );
}

function update() {
  if (!data) return;
  const values = { q: form.elements.q.value.trim(), area: form.elements.area.value };
  setParams({ q: values.q, area: values.area === savedArea() ? "" : values.area });
  const results = sortJobs(filterJobs(data.jobs, values), "posted");
  $("#results-count").textContent = results.length
    ? `${pluralize(results.length, "job")} in the ${areaName(values.area)} area${values.q ? ` matching “${values.q}”` : ""}`
    : "";
  if (!results.length) {
    render(
      $("#results"),
      h(
        "li",
        {},
        emptyState({
          iconName: "search-x",
          title: values.q ? "No jobs match" : `No jobs in ${areaName(values.area)} right now`,
          description: values.q
            ? "Try fewer or different words."
            : "Try a nearby area, or check back tomorrow: the list updates daily.",
        }),
      ),
    );
    $("#more").hidden = true;
    return;
  }
  render($("#results"), results.slice(0, shown).map(jobCard));
  $("#more").hidden = results.length <= shown;
}

function renderMeta() {
  const select = form.elements.area;
  select.replaceChildren(
    ...data.areas.map((a) =>
      h("option", { value: a.id }, `${a.name} (${a.count})`),
    ),
  );
  const fromUrl = getParams().area;
  const pick = [fromUrl, savedArea(), DEFAULT_AREA].find((id) => data.areas.some((a) => a.id === id));
  select.value = pick ?? data.areas[0]?.id ?? "";
  render(
    $("#sources"),
    (data.sources ?? []).map((s) =>
      h(
        "li",
        {},
        h("strong", {}, s.name),
        s.ok ? `: ${pluralize(s.count, "job")}` : ": couldn't be reached in the last update",
      ),
    ),
    data.generated_at
      ? h("li", { class: "muted" }, `Last updated ${formatRelative(data.generated_at).toLowerCase()} (${formatDate(data.generated_at)}).`)
      : null,
  );
  return { fromUrl: Boolean(fromUrl && select.value === fromUrl), remembered: select.value === savedArea() };
}

async function load() {
  render($("#error"));
  render($("#results"), h("li", {}, loadingRows(6)));
  try {
    const response = await fetch(DATA_URL, { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    if (!Array.isArray(json?.jobs) || !Array.isArray(json?.areas)) throw new Error("unexpected file format");
    data = json;
  } catch (error) {
    console.error(error);
    $("#results-count").textContent = "";
    setWhere("");
    render($("#results"));
    render(
      $("#error"),
      h(
        "div",
        { class: "alert", role: "alert" },
        icon("error"),
        h(
          "div",
          { class: "alert__text" },
          h("strong", {}, "Couldn't load the job list"),
          h(
            "span",
            {},
            "It's made once a day. If you're running the site on your own computer, create it first: cd backend, then python scripts/export_public_jobs.py",
          ),
        ),
        h("button", { type: "button", class: "btn btn--sm", onclick: load }, icon("refresh"), "Try again"),
      ),
    );
    return;
  }

  const applyId = getParams().apply; // read before update() rewrites the address bar
  const { fromUrl, remembered } = renderMeta();
  form.elements.q.value = getParams().q ?? "";
  if (fromUrl) setWhere(`Showing jobs in and around ${areaName(form.elements.area.value)}.`);
  else if (remembered) setWhere(`Showing jobs in and around ${areaName(form.elements.area.value)}, the area you chose last time.`);
  else setWhere(`Showing jobs in and around ${areaName(form.elements.area.value)} while we find your location…`);
  update();

  // Use the browser's location unless the visitor picked an area themselves.
  if (!fromUrl && !remembered) locate();

  // Coming back from sign-in to apply for a job.
  if (applyId) {
    const job = data.jobs.find((j) => j.id === applyId);
    if (job) openApply(job);
  }
}

// ---- Events ----
form.addEventListener("submit", (e) => e.preventDefault());
form.elements.q.addEventListener(
  "input",
  debounce(() => {
    shown = PAGE_SIZE;
    update();
  }, 200),
);
form.elements.area.addEventListener("change", () => {
  saveArea(form.elements.area.value);
  setWhere(`Showing jobs in and around ${areaName(form.elements.area.value)}.`);
  shown = PAGE_SIZE;
  update();
});
$("#locate").replaceChildren(icon("map-pin"), "Use my location");
$("#locate").addEventListener("click", () => locate({ fromButton: true }));
$("#more").addEventListener("click", () => {
  shown += PAGE_SIZE;
  update();
});

renderAccountNav();
load();
