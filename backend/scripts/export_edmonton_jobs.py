"""
Collect real job postings in the Edmonton area and save them as one JSON file
for the public "Edmonton jobs" page (frontend/edmonton.html).

    cd backend
    python scripts/export_edmonton_jobs.py              writes ../frontend/data/edmonton-jobs.json
    python scripts/export_edmonton_jobs.py --out x.json writes somewhere else

No database and no keys needed: it reads the same official boards and feeds
as the collector (app/ingestion/sources), one polite request at a time, and
keeps only postings whose location names Edmonton or a nearby community.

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

DEFAULT_OUT = Path(__file__).resolve().parents[2] / "frontend" / "data" / "edmonton-jobs.json"

# Government of Alberta feeds are keyword searches that return the newest
# ~20 matches each, so several broad keywords together cover far more jobs.
GOA = "https://jobpostings.alberta.ca/feeds/{}/?locale=en_US"
GOA_KEYWORDS = [
    "edmonton", "administrative", "analyst", "business", "clerk", "coordinator", "customer%20service",
    "data", "engineer", "finance", "health", "information%20technology", "it", "legal", "manager",
    "nurse", "officer", "policy", "social", "systems", "technician", "technology",
]  # fmt: skip

# Each entry: (source, identifier, label shown on the page). Every board here
# was checked on 2026-12-09 and had Edmonton postings. Add boards the same way;
# try them first with:  python -m app.ingestion.check ashby <name> --near Edmonton
SOURCES = [
    *[("rss", GOA.format(k), "Government of Alberta jobs") for k in GOA_KEYWORDS],
    ("ashby", "jobber", "Jobber careers"),
    ("ashby", "neofinancial", "Neo Financial careers"),
    ("ashby", "cohere", "Cohere careers"),
    ("greenhouse", "samsara", "Samsara careers"),
]

# Edmonton and the communities around it (the census metropolitan area).
AREA = [
    "edmonton", "st. albert", "st albert", "sherwood park", "strathcona county", "spruce grove",
    "stony plain", "leduc", "nisku", "fort saskatchewan", "beaumont", "devon", "morinville",
    "parkland county", "sturgeon county", "gibbons", "bon accord", "redwater", "legal, ab",
]  # fmt: skip

SUMMARY_CHARS = 240


def in_edmonton_area(location: str | None) -> bool:
    text = (location or "").lower()
    return any(place in text for place in AREA)


def summary(description: str) -> str:
    """The first couple of sentences, as one line: enough to decide whether to open the posting."""
    text = " ".join(description.split())
    if len(text) <= SUMMARY_CHARS:
        return text
    cut = text[:SUMMARY_CHARS].rsplit(" ", 1)[0].rstrip(",;:-–")
    return f"{cut}…"


def to_public(p: Posting, source: str, label: str) -> dict:
    return {
        "id": hashlib.sha256(f"{source}|{p.source_job_id}".encode()).hexdigest()[:16],
        "title": p.title,
        "company": p.company_name.strip(),
        "location": p.location,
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
    city = norm((job["location"] or "").split(",")[0])
    return f"{norm(job['company'])}|{norm(job['title'])}|{city}"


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
            if not in_edmonton_area(posting.location):
                continue
            job = to_public(posting, source, label)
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
        "area": "Edmonton, AB and nearby communities",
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
        print(f"{mark} {line['name']}: {line['count']} Edmonton-area jobs{extra}")
    print(f"\n{len(data['jobs'])} jobs written to {args.out}")


if __name__ == "__main__":
    main()
