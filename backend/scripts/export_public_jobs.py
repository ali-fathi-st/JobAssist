"""
Collect real job postings in Alberta's cities and save them as one JSON file
for the public landing page (frontend/index.html), which shows visitors the
jobs nearest to where their browser says they are.

    cd backend
    python scripts/export_public_jobs.py              writes ../frontend/data/jobs.json
    python scripts/export_public_jobs.py --out x.json writes somewhere else

No database and no keys needed: it reads the same official boards and feeds
as the collector (app/ingestion/sources), one polite request at a time, and
keeps only postings whose location names one of the AREAS below. Each job is
tagged with the areas it's in.

The website publishes this file; it never calls the job boards itself. The
"Deploy site to GitHub Pages" workflow runs this script before every deploy
and once a day, so the list stays fresh.

What's published for each job: title, employer, location, work arrangement,
employment type, salary (when the posting states one), posted date, a short
summary, and the link to the original posting. The full description stays
on the employer's site: people read and apply there.

Nothing is invented: if a source fails, the file says so and lists only
what the working sources returned.
"""

import argparse
import hashlib
import json
import logging
import sys
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # so "app" imports work from scripts/

from app.ingestion.sources import ADAPTERS  # noqa: E402
from app.ingestion.sources.base import Http, Invalid, Posting, SourceError  # noqa: E402
from app.ingestion.text import norm  # noqa: E402

DEFAULT_OUT = Path(__file__).resolve().parents[2] / "frontend" / "data" / "jobs.json"

# Each area: a centre point (the website picks the area nearest the visitor)
# and the place names that put a posting in it. Names are matched in
# lowercase anywhere in the posting's location.
AREAS = [
    {"id": "edmonton", "name": "Edmonton", "lat": 53.5461, "lon": -113.4938, "places": [
        "edmonton", "st. albert", "st albert", "sherwood park", "strathcona county", "spruce grove",
        "stony plain", "leduc", "nisku", "fort saskatchewan", "beaumont", "devon", "morinville",
        "parkland county", "sturgeon county", "gibbons", "bon accord", "redwater"]},
    {"id": "calgary", "name": "Calgary", "lat": 51.0447, "lon": -114.0719, "places": [
        "calgary", "airdrie", "cochrane", "chestermere", "okotoks", "high river", "strathmore",
        "rocky view", "foothills county"]},
    {"id": "red-deer", "name": "Red Deer", "lat": 52.2690, "lon": -113.8116, "places": [
        "red deer", "sylvan lake", "lacombe", "blackfalds", "innisfail", "olds", "ponoka"]},
    {"id": "lethbridge", "name": "Lethbridge", "lat": 49.6956, "lon": -112.8451, "places": [
        "lethbridge", "coaldale", "taber", "cardston", "fort macleod", "pincher creek"]},
    {"id": "medicine-hat", "name": "Medicine Hat", "lat": 50.0405, "lon": -110.6764, "places": [
        "medicine hat", "brooks", "redcliff"]},
    {"id": "grande-prairie", "name": "Grande Prairie", "lat": 55.1707, "lon": -118.7947, "places": [
        "grande prairie", "peace river", "valleyview", "fairview", "high level", "grande cache"]},
    {"id": "fort-mcmurray", "name": "Fort McMurray", "lat": 56.7267, "lon": -111.3790, "places": [
        "fort mcmurray", "wood buffalo", "lac la biche", "cold lake", "bonnyville"]},
]  # fmt: skip

# Government of Alberta feeds are keyword searches that return the newest
# ~20 matches each, so many broad keywords together cover far more jobs.
GOA = "https://jobpostings.alberta.ca/feeds/{}/?locale=en_US"
GOA_KEYWORDS = [
    "edmonton", "calgary", "red%20deer", "lethbridge", "medicine%20hat", "grande%20prairie",
    "fort%20mcmurray", "administrative", "analyst", "business", "clerk", "coordinator",
    "customer%20service", "data", "engineer", "finance", "health", "information%20technology", "it",
    "legal", "manager", "nurse", "officer", "policy", "social", "systems", "technician", "technology",
]  # fmt: skip

# Each entry: (source, identifier, label shown on the page). Every board here
# was checked on 2026-12-09 and had postings in at least one area. Add boards
# the same way; try them first with:
#   python -m app.ingestion.check ashby <name> --near Edmonton Calgary
SOURCES = [
    *[("rss", GOA.format(k), "Government of Alberta jobs") for k in GOA_KEYWORDS],
    ("ashby", "jobber", "Jobber careers"),
    ("ashby", "neofinancial", "Neo Financial careers"),
    ("ashby", "benevity", "Benevity careers"),
    ("ashby", "cohere", "Cohere careers"),
    ("greenhouse", "samsara", "Samsara careers"),
    ("greenhouse", "orennia", "Orennia careers"),
]

SUMMARY_CHARS = 240


def areas_for(location: str | None) -> list[str]:
    text = (location or "").lower()
    return [a["id"] for a in AREAS if any(place in text for place in a["places"])]


def summary(description: str) -> str:
    """The first couple of sentences, as one line: enough to decide whether to open the posting."""
    text = " ".join(description.split())
    if len(text) <= SUMMARY_CHARS:
        return text
    cut = text[:SUMMARY_CHARS].rsplit(" ", 1)[0].rstrip(",;:-–")
    return f"{cut}…"


def to_public(p: Posting, source: str, label: str, areas: list[str]) -> dict:
    return {
        "id": hashlib.sha256(f"{source}|{p.source_job_id}".encode()).hexdigest()[:16],
        "title": p.title,
        "company": p.company_name.strip(),
        "location": p.location,
        "areas": areas,
        "work_arrangement": p.work_arrangement,
        "employment_type": p.employment_type,
        "salary_min": p.salary_min,
        "salary_max": p.salary_max,
        "salary_currency": p.salary_currency,
        "posted_at": p.posted_at.astimezone(UTC).isoformat() if p.posted_at else None,
        "summary": summary(p.description or ""),
        "url": p.url,
        "source": source,
        "source_label": label,
    }


def same_job_key(job: dict) -> str:
    """The same job listed by two feeds (or two boards) gets the same key."""
    return f"{norm(job['company'])}|{norm(job['title'])}|{norm(job['location'] or '')}"


def collect(sources=SOURCES, http: Http | None = None) -> dict:
    http = http or Http()
    jobs: dict[str, dict] = {}
    report: dict[str, dict] = {}  # one line per board on the page, not one per feed keyword
    for source, identifier, label in sources:
        adapter = ADAPTERS[source]
        line = report.setdefault(label, {"name": label, "ok": True, "errors": [], "count": 0})
        context: dict = {"locations": []}
        try:
            raws = adapter.fetch(http, identifier, context)
        except (SourceError, Invalid) as error:
            line["errors"].append(str(error))
            continue
        for raw in raws:
            try:
                posting = adapter.normalize(raw, identifier, context)
            except (Invalid, KeyError, TypeError, ValueError):
                continue  # unusable posting: leave it out rather than guess
            areas = areas_for(posting.location)
            if not areas:
                continue
            job = to_public(posting, source, label, areas)
            key = same_job_key(job)
            if key not in jobs:
                jobs[key] = job
                line["count"] += 1
    for line in report.values():
        # A board "worked" if at least one of its requests did.
        attempts = sum(1 for _, _, lbl in sources if lbl == line["name"])
        line["ok"] = len(line["errors"]) < attempts
        line["errors"] = sorted(set(line["errors"]))
    ordered = sorted(jobs.values(), key=lambda j: j["posted_at"] or "", reverse=True)
    return {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "areas": [
            {k: a[k] for k in ("id", "name", "lat", "lon")} | {"count": sum(a["id"] in j["areas"] for j in ordered)}
            for a in AREAS
        ],
        "sources": list(report.values()),
        "jobs": ordered,
    }


def main() -> None:
    logging.getLogger("httpx").setLevel(logging.WARNING)
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    data = collect()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for line in data["sources"]:
        mark = "✓" if line["ok"] else "✗"
        extra = f"  ({'; '.join(line['errors'])})" if line["errors"] else ""
        print(f"{mark} {line['name']}: {line['count']} jobs{extra}")
    print("\n" + ", ".join(f"{a['name']} {a['count']}" for a in data["areas"]))
    print(f"{len(data['jobs'])} jobs written to {args.out}")


if __name__ == "__main__":
    main()
