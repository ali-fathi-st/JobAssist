import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_AREA_KM,
  companyCounts,
  distanceKm,
  filterJobs,
  nearestArea,
  safeUrl,
  sortJobs,
} from "../frontend/js/lib/public-jobs.js";

const JOBS = [
  { title: "Data Analyst", company: "Government of Alberta", location: "Edmonton, AB", summary: "Policy data work", employment_type: "full_time", salary_min: 70000, salary_max: 90000, posted_at: "2026-12-01T00:00:00Z" },
  { title: "Support Specialist", company: "Jobber", location: "Edmonton; Toronto", summary: "Help customers", employment_type: "full_time", salary_min: null, salary_max: null, posted_at: "2026-12-08T00:00:00Z" },
  { title: "Wage Clerk", company: "Government of Alberta", location: "St. Albert, AB", summary: "", employment_type: "temporary", salary_min: 40000, salary_max: 45000, posted_at: null },
];

test("search needs every word, in any field", () => {
  assert.deepEqual(filterJobs(JOBS, { q: "analyst edmonton" }).map((j) => j.title), ["Data Analyst"]);
  assert.deepEqual(filterJobs(JOBS, { q: "jobber" }).map((j) => j.title), ["Support Specialist"]);
  assert.equal(filterJobs(JOBS, { q: "analyst toronto" }).length, 0);
  assert.equal(filterJobs(JOBS, { q: "  " }).length, 3);
});

test("employer and job type filters", () => {
  assert.equal(filterJobs(JOBS, { company: "Government of Alberta" }).length, 2);
  assert.deepEqual(filterJobs(JOBS, { type: "temporary" }).map((j) => j.title), ["Wage Clerk"]);
});

test("sorts by posted date (undated last), salary, or title", () => {
  assert.deepEqual(sortJobs(JOBS, "posted").map((j) => j.title), ["Support Specialist", "Data Analyst", "Wage Clerk"]);
  assert.deepEqual(sortJobs(JOBS, "salary").map((j) => j.title), ["Data Analyst", "Wage Clerk", "Support Specialist"]);
  assert.deepEqual(sortJobs(JOBS, "title").map((j) => j.title), ["Data Analyst", "Support Specialist", "Wage Clerk"]);
  assert.equal(JOBS[0].title, "Data Analyst", "sorting doesn't change the original list");
});

test("employer list is ordered by job count", () => {
  assert.deepEqual(companyCounts(JOBS), [
    { name: "Government of Alberta", count: 2 },
    { name: "Jobber", count: 1 },
  ]);
});

test("only http(s) links are allowed", () => {
  assert.equal(safeUrl("https://jobs.example.com/1"), "https://jobs.example.com/1");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("not a url"), null);
  assert.equal(safeUrl(undefined), null);
});

test("area filter keeps jobs tagged with that area", () => {
  const jobs = [
    { title: "A", company: "X", areas: ["edmonton"] },
    { title: "B", company: "X", areas: ["calgary"] },
    { title: "C", company: "X", areas: ["edmonton", "calgary"] },
  ];
  assert.deepEqual(filterJobs(jobs, { area: "calgary" }).map((j) => j.title), ["B", "C"]);
  assert.equal(filterJobs(jobs, { area: "" }).length, 3);
});

test("picks the nearest area, with its distance", () => {
  const areas = [
    { id: "edmonton", lat: 53.5461, lon: -113.4938 },
    { id: "calgary", lat: 51.0447, lon: -114.0719 },
  ];
  const stAlbert = nearestArea(areas, 53.6305, -113.6256);
  assert.equal(stAlbert.area.id, "edmonton");
  assert.ok(stAlbert.km < 15);
  assert.equal(nearestArea(areas, 51.18, -114.47).area.id, "calgary"); // Cochrane
  const toronto = nearestArea(areas, 43.65, -79.38);
  assert.ok(toronto.km > MAX_AREA_KM, "far away is flagged as not covered");
  assert.equal(nearestArea([], 0, 0), null);
});

test("Edmonton to Calgary is about 280 km", () => {
  const km = distanceKm(53.5461, -113.4938, 51.0447, -114.0719);
  assert.ok(km > 270 && km < 290, String(km));
});
