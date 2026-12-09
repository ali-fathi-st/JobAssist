"""The public Edmonton jobs list (scripts/export_edmonton_jobs.py)."""

import importlib.util
from datetime import datetime, timezone
from pathlib import Path

from app.ingestion.sources.base import Posting, SourceError

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "export_edmonton_jobs.py"
spec = importlib.util.spec_from_file_location("export_edmonton_jobs", SCRIPT)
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


def test_area_includes_edmonton_and_nearby_only():
    assert export.in_edmonton_area("Edmonton, AB")
    assert export.in_edmonton_area("Remote - Calgary; Remote - Edmonton")
    assert export.in_edmonton_area("Sherwood Park, AB")
    assert not export.in_edmonton_area("Calgary, AB")
    assert not export.in_edmonton_area(None)


def test_summary_is_short_and_one_line():
    text = "First line.\n\n" + "word " * 200
    s = export.summary(text)
    assert "\n" not in s and s.endswith("…") and len(s) <= export.SUMMARY_CHARS + 1
    assert export.summary("Short.") == "Short."


def test_collect_keeps_area_jobs_once_and_reports_failures(monkeypatch):
    good = FakeAdapter([
        posting("1", "Data Analyst", "Edmonton, AB"),
        posting("2", "Data Analyst", "Edmonton, AB"),  # same job listed twice
        posting("3", "Engineer", "Calgary, AB"),  # outside the area
    ])  # fmt: skip
    monkeypatch.setitem(export.ADAPTERS, "good", good)
    monkeypatch.setitem(export.ADAPTERS, "down", FakeAdapter([], fail=True))
    data = export.collect([("good", "a", "Good board"), ("good", "b", "Good board"), ("down", "x", "Down board")], http=object())
    assert [j["title"] for j in data["jobs"]] == ["Data Analyst"]
    assert data["jobs"][0]["url"] == "https://jobs.example.com/1"
    assert "description" not in data["jobs"][0]  # only a summary is published
    lines = {s["name"]: s for s in data["sources"]}
    assert lines["Good board"]["ok"] and lines["Good board"]["count"] == 1
    assert not lines["Down board"]["ok"] and lines["Down board"]["errors"] == ["source unavailable (503)"]
