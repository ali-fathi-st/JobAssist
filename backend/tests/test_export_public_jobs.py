"""The public jobs list for the landing page (scripts/export_public_jobs.py)."""

import importlib.util
from datetime import datetime, timezone
from pathlib import Path

from app.ingestion.sources.base import Posting, SourceError

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "export_public_jobs.py"
spec = importlib.util.spec_from_file_location("export_public_jobs", SCRIPT)
export = importlib.util.module_from_spec(spec)
spec.loader.exec_module(export)


def posting(job_id, title, location, company="Example Co", description="Short description."):
    return Posting(
        source_job_id=job_id, title=title, company_name=company, company_website=None, location=location,
        work_arrangement="onsite", employment_type="full_time", description=description,
        url=f"https://jobs.example.com/{job_id}", salary_min=None, salary_max=None, salary_currency=None,
        posted_at=datetime(2026, 12, 1, tzinfo=timezone.utc),
    )  # fmt: skip


class FakeAdapter:
    def __init__(self, postings, fail=False):
        self.postings, self.fail = postings, fail

    def fetch(self, http, identifier, context):
        if self.fail:
            raise SourceError("source unavailable (503)")
        return self.postings

    def normalize(self, raw, identifier, context):
        return raw


def test_areas_come_from_the_location():
    assert export.areas_for("Edmonton, AB") == ["edmonton"]
    assert export.areas_for("Sherwood Park, AB") == ["edmonton"]
    assert export.areas_for("Calgary or Edmonton") == ["edmonton", "calgary"]
    assert export.areas_for("Remote - Calgary; Remote - Toronto") == ["calgary"]
    assert export.areas_for("Toronto, ON") == []
    assert export.areas_for(None) == []


def test_summary_is_short_and_one_line():
    text = "First line.\n\n" + "word " * 200
    s = export.summary(text)
    assert "\n" not in s and s.endswith("…") and len(s) <= export.SUMMARY_CHARS + 1
    assert export.summary("Short.") == "Short."


def test_collect_tags_areas_keeps_jobs_once_and_reports_failures(monkeypatch):
    good = FakeAdapter([
        posting("1", "Data Analyst", "Edmonton, AB"),
        posting("2", "Data Analyst", "Edmonton, AB"),  # same job listed twice
        posting("3", "Engineer", "Calgary, AB"),
        posting("4", "Designer", "Toronto, ON"),  # outside every area
    ])  # fmt: skip
    monkeypatch.setitem(export.ADAPTERS, "good", good)
    monkeypatch.setitem(export.ADAPTERS, "down", FakeAdapter([], fail=True))
    data = export.collect([("good", "a", "Good board"), ("good", "b", "Good board"), ("down", "x", "Down board")], http=object())
    assert sorted((j["title"], j["areas"][0]) for j in data["jobs"]) == [("Data Analyst", "edmonton"), ("Engineer", "calgary")]
    assert "description" not in data["jobs"][0]  # only a summary is published
    counts = {a["id"]: a["count"] for a in data["areas"]}
    assert counts["edmonton"] == 1 and counts["calgary"] == 1 and counts["lethbridge"] == 0
    lines = {s["name"]: s for s in data["sources"]}
    assert lines["Good board"]["ok"] and lines["Good board"]["count"] == 2
    assert not lines["Down board"]["ok"] and lines["Down board"]["errors"] == ["source unavailable (503)"]
