/**
 * Search, filter and sort for the public job list on the landing page
 * (data/jobs.json, made by backend/scripts/export_public_jobs.py), and
 * picking the area nearest the visitor.
 * Pure functions, so tests/public-jobs.test.js can check them without a browser.
 */

export const PUBLIC_DEFAULTS = { q: "", area: "", company: "", type: "", sort: "posted" };

/** Beyond this distance from every area's centre, we say we don't cover the visitor's area yet. */
export const MAX_AREA_KM = 200;

/** Distance in km between two points (haversine). */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = (d) => (d * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

/** The area closest to a point: { area, km }, or null if there are no areas. */
export function nearestArea(areas, lat, lon) {
  let best = null;
  for (const area of areas) {
    const km = distanceKm(lat, lon, area.lat, area.lon);
    if (!best || km < best.km) best = { area, km };
  }
  return best;
}

/** Only real web links are ever turned into clickable links. */
export function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

function words(text) {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Every word typed must appear in the title, employer, location or summary. */
function matchesSearch(job, q) {
  const terms = words(q);
  if (!terms.length) return true;
  const haystack =
    `${job.title} ${job.company} ${job.location ?? ""} ${job.summary ?? ""}`.toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

export function filterJobs(jobs, values = PUBLIC_DEFAULTS) {
  return jobs.filter(
    (job) =>
      matchesSearch(job, values.q ?? "") &&
      (!values.area || (job.areas ?? []).includes(values.area)) &&
      (!values.company || job.company === values.company) &&
      (!values.type || job.employment_type === values.type),
  );
}

const time = (job) => (job.posted_at ? Date.parse(job.posted_at) : 0);
const pay = (job) => job.salary_max ?? job.salary_min ?? -1;

export function sortJobs(jobs, sort = "posted") {
  const copy = [...jobs];
  if (sort === "salary") copy.sort((a, b) => pay(b) - pay(a) || time(b) - time(a));
  else if (sort === "title") copy.sort((a, b) => a.title.localeCompare(b.title, "en-CA"));
  else copy.sort((a, b) => time(b) - time(a));
  return copy;
}

/** Employers with their job counts, most jobs first, for the employer filter. */
export function companyCounts(jobs) {
  const counts = new Map();
  for (const job of jobs) counts.set(job.company, (counts.get(job.company) ?? 0) + 1);
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "en-CA"));
}
