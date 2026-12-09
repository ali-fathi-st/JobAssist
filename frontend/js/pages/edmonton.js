/**
 * Edmonton jobs (edmonton.html): real postings in the Edmonton area, for
 * anyone visiting the site. No backend and no sample data: the list is
 * data/edmonton-jobs.json, which backend/scripts/export_edmonton_jobs.py
 * writes and the Pages workflow refreshes daily.
 *
 * Postings come from other websites, so they're untrusted: everything is
 * inserted as text, and only http(s) links become clickable.
 */
import { initShell } from "../ui/shell.js";
import { h, render, $, debounce } from "../lib/dom.js";
import { getParams, setParams } from "../lib/url.js";
import { icon } from "../ui/icons.js";
import { emptyState, loadingRows } from "../ui/states.js";
import {
  formatDate,
  formatDateTime,
  formatRelative,
  formatSalary,
  pluralize,
} from "../lib/format.js";
import { EMPLOYMENT_TYPE_LABEL } from "../lib/status.js";
import {
  PUBLIC_DEFAULTS as DEFAULTS,
  companyCounts,
  filterJobs,
  safeUrl,
  sortJobs,
} from "../lib/public-jobs.js";

initShell();

const DATA_URL = "data/edmonton-jobs.json";
const PAGE_SIZE = 25;
const FIELDS = Object.keys(DEFAULTS);
const form = $("#filters");

let data = null;
let page = Math.max(1, Number(getParams().page) || 1);

// ---- Filter state <-> form <-> address bar ----
function readForm() {
  return Object.fromEntries(
    FIELDS.map((name) => [name, form.elements[name].value.trim()]),
  );
}

function writeForm(values) {
  for (const name of FIELDS)
    form.elements[name].value = values[name] ?? DEFAULTS[name];
}

function activeFilterCount(values) {
  return FIELDS.filter(
    (name) => name !== "sort" && values[name] !== DEFAULTS[name],
  ).length;
}

function syncUrl(values) {
  const changed = Object.fromEntries(
    FIELDS.map((name) => [
      name,
      values[name] === DEFAULTS[name] ? "" : values[name],
    ]),
  );
  setParams({ ...changed, page: page > 1 ? page : "" });
}

// ---- Rendering ----
function postedText(job) {
  if (!job.posted_at) return h("span", {}, "Date not stated");
  return h(
    "time",
    { datetime: job.posted_at, title: formatDateTime(job.posted_at) },
    `Posted ${formatRelative(job.posted_at).toLowerCase()}`,
  );
}

function jobRow(job) {
  const url = safeUrl(job.url);
  const salary = formatSalary(
    job.salary_min,
    job.salary_max,
    job.salary_currency,
  );
  const type = EMPLOYMENT_TYPE_LABEL[job.employment_type];
  const title = url
    ? h(
        "a",
        {
          class: "title-link",
          href: url,
          target: "_blank",
          rel: "noopener noreferrer nofollow",
          "aria-label": `${job.title} at ${job.company} (opens the original posting in a new tab)`,
        },
        job.title,
        " ",
        icon("external"),
      )
    : h("strong", {}, job.title);
  return h(
    "tr",
    {},
    h(
      "td",
      { class: "stack-main" },
      title,
      h(
        "div",
        { class: "meta" },
        h("span", {}, job.company),
        salary ? h("span", {}, salary) : null,
        type && job.employment_type !== "unknown" ? h("span", {}, type) : null,
      ),
      job.summary ? h("p", { class: "job-summary small ink-2" }, job.summary) : null,
    ),
    h(
      "td",
      { class: "stack-full ink-2" },
      h("span", { class: "block clamp-2", title: job.location ?? "" }, job.location ?? "Edmonton area"),
      job.work_arrangement === "remote" || job.work_arrangement === "hybrid"
        ? h(
            "span",
            { class: "small muted" },
            job.work_arrangement === "remote" ? "Remote option" : "Hybrid",
          )
        : null,
    ),
    h("td", { class: "stack-full muted small" }, postedText(job)),
    h("td", { class: "stack-hide small ink-2" }, job.source_label),
  );
}

function clearFilters() {
  writeForm(DEFAULTS);
  page = 1;
  update();
}

function update() {
  if (!data) return;
  const values = readForm();
  const results = sortJobs(filterJobs(data.jobs, values), values.sort);
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  page = Math.min(page, pages);
  syncUrl(values);
  $("#clear-filters").hidden = activeFilterCount(values) === 0;

  const from = results.length ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(results.length, page * PAGE_SIZE);
  $("#results-count").textContent = results.length
    ? `${from}–${to} of ${pluralize(results.length, "job")}`
    : "No jobs";

  if (!results.length) {
    render(
      $("#results"),
      data.jobs.length
        ? emptyState({
            iconName: "search-x",
            title: "No jobs match",
            description: "Try fewer words, or clear the filters.",
            action: h(
              "button",
              { type: "button", class: "btn", onclick: clearFilters },
              "Clear filters",
            ),
          })
        : emptyState({
            iconName: "search-x",
            title: "No Edmonton jobs right now",
            description:
              "None of the job boards returned Edmonton-area postings in the last update. Check back tomorrow.",
          }),
    );
    $("#pagination").hidden = true;
    return;
  }

  render(
    $("#results"),
    h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        { class: "table table--stack" },
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", { scope: "col" }, "Job"),
            h("th", { scope: "col" }, "Location"),
            h("th", { scope: "col" }, "Posted"),
            h("th", { scope: "col" }, "From"),
          ),
        ),
        h(
          "tbody",
          {},
          results.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(jobRow),
        ),
      ),
    ),
  );
  $("#pagination").hidden = pages <= 1;
  $("#page-label").textContent = `Page ${page} of ${pages}`;
  $("#prev-page").disabled = page <= 1;
  $("#next-page").disabled = page >= pages;
}

function renderMeta() {
  $("#updated").textContent = data.generated_at
    ? `Updated ${formatRelative(data.generated_at).toLowerCase()} (${formatDate(data.generated_at)}).`
    : "";
  const select = form.elements.company;
  const wanted = getParams().company ?? select.value;
  select.replaceChildren(
    h("option", { value: "" }, "All employers"),
    ...companyCounts(data.jobs).map((c) =>
      h("option", { value: c.name }, `${c.name} (${c.count})`),
    ),
  );
  select.value = wanted;
  render(
    $("#sources"),
    (data.sources ?? []).map((s) =>
      h(
        "li",
        {},
        h("strong", {}, s.name),
        s.ok
          ? `: ${pluralize(s.count, "Edmonton-area job")}`
          : ": couldn't be reached in the last update",
      ),
    ),
  );
}

async function load() {
  render($("#error"));
  render($("#results"), loadingRows(8));
  try {
    const response = await fetch(DATA_URL, { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    if (!Array.isArray(json?.jobs)) throw new Error("unexpected file format");
    data = json;
  } catch (error) {
    console.error(error);
    $("#results-count").textContent = "";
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
          h("strong", {}, "Couldn't load the Edmonton jobs list"),
          h(
            "span",
            {},
            "The list is made once a day. If you're running the site on your own computer, create it first: cd backend, then python scripts/export_edmonton_jobs.py",
          ),
        ),
        h(
          "button",
          { type: "button", class: "btn btn--sm", onclick: load },
          icon("refresh"),
          "Try again",
        ),
      ),
    );
    return;
  }
  renderMeta();
  update();
}

// ---- Events ----
const fromFirstPage = () => {
  page = 1;
  update();
};
form.addEventListener("submit", (e) => e.preventDefault());
for (const select of form.querySelectorAll("select"))
  select.addEventListener("change", fromFirstPage);
form.elements.q.addEventListener("input", debounce(fromFirstPage, 200));
$("#clear-filters").addEventListener("click", clearFilters);
$("#prev-page").addEventListener("click", () => {
  page -= 1;
  update();
  $("#main").scrollIntoView();
});
$("#next-page").addEventListener("click", () => {
  page += 1;
  update();
  $("#main").scrollIntoView();
});

// Phones: secondary filters hide behind a toggle (always visible on wider screens).
const toggle = $("#filters-toggle");
function setExpanded(expanded) {
  form.dataset.collapsed = String(!expanded);
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.replaceChildren(
    icon("filter"),
    expanded ? "Fewer filters" : "More filters",
  );
}
toggle.addEventListener("click", () =>
  setExpanded(form.dataset.collapsed === "true"),
);

// ---- Start ----
const initial = { ...DEFAULTS, ...getParams() };
writeForm(initial);
setExpanded(
  FIELDS.some(
    (name) => !["q", "sort"].includes(name) && initial[name] !== DEFAULTS[name],
  ),
);
load();
