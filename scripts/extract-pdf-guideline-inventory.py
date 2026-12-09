#!/usr/bin/env python3
"""
Clean-room PDF extractor and bibliography inventory generator for clinical toolboxes.

Extracts raw page text, pdfplumber tables, image counts, heading heuristics, and
URL/DOI references into an isolated scratch output directory OUTSIDE the Git repo
so workers can inventory topics and audit clean-room reconstructions against
8-word shingle overlap without copying third-party text or proprietary URLs.
"""

from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import pdfplumber
import pymupdf

EXCLUDED_HOST_FRAGMENTS = (
    "reclamacie.com",
    "appsq.org",
    "abcpq.ca",
    "vigilance.ca",
    "rxvigilance.com",
    "cps.pharmacists.ca",
    "e-therapeutics.ca",
    "uptodate.com",
    "mdbriefcase.com",
    "journaldesfemmes",
    "passeportsante",
    "eatingwell",
    "hygieacademie",
    "soscuisine",
)

URL_RE = re.compile(r"https?://[^\s<>()\"'\]]+", re.IGNORECASE)
DOI_RE = re.compile(r"\b10\.\d{4,9}/[-._;()/:A-Za-z0-9]+\b")


def parse_page_range(raw: str | None, total_pages: int) -> tuple[int, int]:
    """Parse 1-based inclusive `--pages start-end` (or single page) into 0-based slice."""
    if not raw:
        return 0, total_pages
    cleaned = raw.strip()
    if "-" in cleaned:
        left, right = cleaned.split("-", 1)
        start = max(1, int(left))
        end = min(total_pages, int(right))
    else:
        start = max(1, int(cleaned))
        end = min(total_pages, start)
    if start > end:
        raise ValueError(f"Invalid --pages range '{raw}' for {total_pages}-page PDF")
    return start - 1, end


def normalize_url_candidate(raw_url: str) -> str:
    """Trim trailing punctuation from regex-matched URLs."""
    return raw_url.rstrip(".,;:)]}>'\"")


def is_excluded_url(url: str) -> bool:
    """Return True if URL belongs to a proprietary manual, aggregator, or diet blog."""
    try:
        host = (urlparse(url).hostname or "").lower()
    except ValueError:
        return True
    if not host:
        return True
    return any(frag in host for frag in EXCLUDED_HOST_FRAGMENTS)


def extract_headings_heuristic(text: str) -> list[str]:
    """Extract likely section headings and table-of-contents lines from page text."""
    headings: list[str] = []
    seen: set[str] = set()
    for raw_line in text.splitlines():
        line = re.sub(r"\s+", " ", raw_line).strip()
        if not line or len(line) < 4 or len(line) > 120:
            continue
        if re.match(r"^page\s+\d+$", line, re.IGNORECASE):
            continue
        if line.startswith("http://") or line.startswith("https://"):
            continue
        # Match TOC dot-leader lines or short title-like lines without terminal periods.
        is_toc = "...." in line or re.search(r"\.{3,}\s*\d+$", line) is not None
        is_short_title = (
            len(line) <= 85
            and not line.endswith(".")
            and not line.startswith("●")
            and not line.startswith("-")
            and not line.startswith("■")
            and sum(ch.isalpha() for ch in line) >= 4
        )
        if is_toc or is_short_title:
            cleaned = re.sub(r"\.{2,}\s*\d*$", "", line).strip()
            if cleaned and cleaned not in seen:
                seen.add(cleaned)
                headings.append(cleaned)
    return headings


def extract_urls_and_dois(text: str) -> tuple[list[str], list[str]]:
    """Extract normalized URLs (including wrapped line URLs) and DOIs from text."""
    # Rejoin hyphen/line-wrapped URLs commonly produced by PDF line extraction.
    dewrapped = re.sub(r"(https?://[^\s]+)\r?\n([A-Za-z0-9_./?=&%+-]+)", r"\1\2", text)
    urls = sorted({normalize_url_candidate(m.group(0)) for m in URL_RE.finditer(dewrapped)})
    dois = sorted({m.group(0).rstrip(".,;)]}") for m in DOI_RE.finditer(text)})
    return urls, dois


def extract_pdf_inventory(pdf_path: Path, out_dir: Path, pages_arg: str | None = None) -> dict[str, Any]:
    """Extract full-text.txt, pages.json, and inventory.json from pdf_path into out_dir."""
    if not pdf_path.is_file():
        raise FileNotFoundError(f"PDF not found: {pdf_path}")
    out_dir.mkdir(parents=True, exist_ok=True)

    mu_doc = pymupdf.open(str(pdf_path))
    total_pages = len(mu_doc)
    start_idx, end_idx = parse_page_range(pages_arg, total_pages)

    pages_data: list[dict[str, Any]] = []
    full_text_chunks: list[str] = []
    all_urls: set[str] = set()
    all_dois: set[str] = set()
    all_headings: list[dict[str, Any]] = []

    with pdfplumber.open(str(pdf_path)) as plumber_doc:
        for page_idx in range(start_idx, end_idx):
            page_num = page_idx + 1
            mu_page = mu_doc[page_idx]
            text = mu_page.get_text("text") or ""
            image_count = len(mu_page.get_images())

            # Collect clickable link annotations too (handles truncated display URLs).
            link_uris = []
            for link in mu_page.get_links():
                uri = link.get("uri")
                if isinstance(uri, str) and uri.strip():
                    link_uris.append(normalize_url_candidate(uri.strip()))

            raw_tables = plumber_doc.pages[page_idx].extract_tables() or []
            clean_tables = [
                [
                    [(cell.strip() if isinstance(cell, str) else "") for cell in row]
                    for row in table
                    if row
                ]
                for table in raw_tables
                if table
            ]

            text_urls, text_dois = extract_urls_and_dois(text)
            page_urls = sorted(set(text_urls) | set(link_uris))
            all_urls.update(page_urls)
            all_dois.update(text_dois)

            headings = extract_headings_heuristic(text)
            if headings:
                all_headings.append({"page": page_num, "headings": headings})

            full_text_chunks.append(f"=== PAGE {page_num} ===\n{text.strip()}\n")
            pages_data.append(
                {
                    "page": page_num,
                    "text": text,
                    "tables": clean_tables,
                    "imageCount": image_count,
                    "urls": page_urls,
                    "dois": text_dois,
                }
            )

    mu_doc.close()

    sorted_urls = sorted(all_urls)
    primary_candidate_urls = [u for u in sorted_urls if not is_excluded_url(u)]
    excluded_urls = [u for u in sorted_urls if is_excluded_url(u)]

    inventory = {
        "sourceFileName": pdf_path.name,
        "totalPdfPages": total_pages,
        "extractedPageRange": {"start": start_idx + 1, "end": end_idx},
        "extractedPageCount": len(pages_data),
        "totalTables": sum(len(p["tables"]) for p in pages_data),
        "totalImages": sum(p["imageCount"] for p in pages_data),
        "headingsByPage": all_headings,
        "dois": sorted(all_dois),
        "primaryCandidateUrls": primary_candidate_urls,
        "excludedProprietaryOrBlogUrls": excluded_urls,
    }

    (out_dir / "full-text.txt").write_text("\n".join(full_text_chunks), encoding="utf-8")
    (out_dir / "pages.json").write_text(json.dumps(pages_data, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "inventory.json").write_text(json.dumps(inventory, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "ok": True,
        "sourceFileName": pdf_path.name,
        "extractedPages": len(pages_data),
        "totalTables": inventory["totalTables"],
        "totalImages": inventory["totalImages"],
        "primaryCandidateUrls": len(primary_candidate_urls),
        "excludedProprietaryOrBlogUrls": len(excluded_urls),
        "dois": len(inventory["dois"]),
        "outDir": str(out_dir),
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Extract PDF text, tables, headings, and partitioned URLs into an external scratch directory."
    )
    parser.add_argument("--pdf", required=True, help="Path to input PDF file")
    parser.add_argument("--out-dir", required=True, help="Scratch directory for full-text.txt, pages.json, inventory.json")
    parser.add_argument("--pages", required=False, help="Optional 1-based inclusive page range, e.g. 1-25")
    args = parser.parse_args()

    summary = extract_pdf_inventory(Path(args.pdf), Path(args.out_dir), args.pages)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
