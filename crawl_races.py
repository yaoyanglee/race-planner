"""Crawl race calendars and listing sites for new races in your regions of interest.

    uv run crawl_races.py              # crawl every source in data/race_sources.json
    uv run crawl_races.py --only ahotu # just sources whose name contains "ahotu"

Writes data/races_found.js (loaded by the dashboard) and data/crawl_report.json.
Your hand-curated data/races.js is never modified: new finds show up in the race
tabs with a "New find" chip, and dated finds for "Date TBC" races update them.

How it reads a page (no site-specific code needed for most calendars):
  1. schema.org Event / SportsEvent objects in <script type="application/ld+json">
  2. event-like objects (name + start date) in embedded page JSON (__NEXT_DATA__ etc.)
  3. if a listing page has neither, it follows up to N links that look like event
     pages and reads their JSON-LD.
It respects robots.txt and waits between requests to the same site.
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import re
import sys
import time
import urllib.robotparser
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse, urlencode, parse_qsl, urlunparse

import requests

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
SOURCES = DATA / "race_sources.json"
OUT_JS = DATA / "races_found.js"
REPORT = DATA / "crawl_report.json"
UA = "RunDashboardRaceCrawler/1.0 (personal, non-commercial; respects robots.txt)"
HORIZON_DAYS = 400
DELAY = 1.2          # seconds between requests to the same host
DETAIL_LIMIT = 25    # event pages to open per source when the listing has no data

# ---------------------------------------------------------------- regions
REGION_OF = {
    "singapore": "Singapore",
    "malaysia": "Malaysia",
    **{c: "Southeast Asia" for c in ["thailand", "indonesia", "vietnam", "viet nam", "philippines", "cambodia",
                                      "laos", "lao people's democratic republic", "myanmar", "brunei", "brunei darussalam", "timor-leste"]},
    "australia": "Australia", "new zealand": "Australia",
    "japan": "Japan",
    "south korea": "Korea", "korea": "Korea", "republic of korea": "Korea", "korea, republic of": "Korea",
    "china": "China", "people's republic of china": "China", "macau": "China", "macao": "China",
    "taiwan": "Taiwan & Hong Kong", "hong kong": "Taiwan & Hong Kong",
    **{c: "Europe" for c in ["united kingdom", "uk", "england", "scotland", "wales", "ireland", "northern ireland", "germany",
                              "france", "italy", "spain", "portugal", "netherlands", "belgium", "luxembourg", "switzerland",
                              "austria", "denmark", "sweden", "norway", "finland", "iceland", "poland", "czech republic",
                              "czechia", "slovakia", "hungary", "slovenia", "croatia", "greece", "romania", "bulgaria",
                              "estonia", "latvia", "lithuania", "malta", "cyprus", "monaco", "serbia", "montenegro",
                              "bosnia and herzegovina", "albania", "north macedonia", "turkey", "türkiye", "andorra"]},
}
ISO2 = {"SG": "Singapore", "MY": "Malaysia", "TH": "Thailand", "ID": "Indonesia", "VN": "Vietnam", "PH": "Philippines",
        "KH": "Cambodia", "LA": "Laos", "MM": "Myanmar", "BN": "Brunei", "AU": "Australia", "NZ": "New Zealand",
        "JP": "Japan", "KR": "South Korea", "CN": "China", "TW": "Taiwan", "HK": "Hong Kong", "MO": "Macau",
        "GB": "United Kingdom", "UK": "United Kingdom", "IE": "Ireland", "DE": "Germany", "FR": "France", "IT": "Italy",
        "ES": "Spain", "PT": "Portugal", "NL": "Netherlands", "BE": "Belgium", "CH": "Switzerland", "AT": "Austria",
        "DK": "Denmark", "SE": "Sweden", "NO": "Norway", "FI": "Finland", "IS": "Iceland", "PL": "Poland",
        "CZ": "Czech Republic", "HU": "Hungary", "GR": "Greece", "HR": "Croatia", "SI": "Slovenia", "EE": "Estonia",
        "LV": "Latvia", "LT": "Lithuania", "MT": "Malta", "CY": "Cyprus", "MC": "Monaco", "TR": "Turkey", "RO": "Romania"}


def region_for(country: str) -> str | None:
    return REGION_OF.get((country or "").strip().lower())


# ---------------------------------------------------------------- fetching
class Fetcher:
    def __init__(self, log):
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": UA, "Accept-Language": "en"})
        self.robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}
        self.last: dict[str, float] = {}
        self.log = log

    def allowed(self, url: str) -> bool:
        host = urlparse(url).scheme + "://" + urlparse(url).netloc
        if host not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                r = self.s.get(host + "/robots.txt", timeout=15)
                rp.parse(r.text.splitlines() if r.status_code == 200 else [])
            except requests.RequestException:
                rp.parse([])
            self.robots[host] = rp
        return self.robots[host].can_fetch(UA, url)

    def get(self, url: str) -> str:
        if not self.allowed(url):
            raise PermissionError("blocked by the site's robots.txt")
        host = urlparse(url).netloc
        wait = DELAY - (time.time() - self.last.get(host, 0))
        if wait > 0:
            time.sleep(wait)
        r = self.s.get(url, timeout=25)
        self.last[host] = time.time()
        r.raise_for_status()
        return r.text


# ---------------------------------------------------------------- parsing
class _Scripts(HTMLParser):
    """Collects <script> bodies (with their type/id) and <a href> links."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.scripts: list[tuple[str, str, str]] = []
        self.links: list[tuple[str, str]] = []
        self._in = None
        self._buf: list[str] = []
        self._a = None
        self._atext: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "script":
            self._in = ((a.get("type") or "").lower(), a.get("id") or "")
            self._buf = []
        elif tag == "a" and a.get("href"):
            self._a = a["href"]
            self._atext = []

    def handle_endtag(self, tag):
        if tag == "script" and self._in is not None:
            self.scripts.append((self._in[0], self._in[1], "".join(self._buf)))
            self._in = None
        elif tag == "a" and self._a:
            self.links.append((self._a, " ".join("".join(self._atext).split())))
            self._a = None

    def handle_data(self, data):
        if self._in is not None:
            self._buf.append(data)
        elif self._a is not None:
            self._atext.append(data)


EVENT_TYPES = re.compile(r"event$", re.I)
DATE_KEYS = ("startDate", "start_date", "startdate", "eventDate", "event_date", "date", "raceDate", "race_date", "start", "startTime", "starts_at", "startAt")


def _walk(obj, out, depth=0):
    if depth > 14:
        return
    if isinstance(obj, dict):
        out.append(obj)
        for v in obj.values():
            _walk(v, out, depth + 1)
    elif isinstance(obj, list):
        for v in obj:
            _walk(v, out, depth + 1)


def _types(o) -> list[str]:
    t = o.get("@type") or o.get("type") or []
    return [t] if isinstance(t, str) else [x for x in t if isinstance(x, str)]


def _parse_date(v) -> dt.date | None:
    if v is None:
        return None
    if isinstance(v, (int, float)) and v > 1e9:            # epoch seconds / ms
        try:
            return dt.datetime.utcfromtimestamp(v / 1000 if v > 1e11 else v).date()
        except (OverflowError, OSError, ValueError):
            return None
    s = str(v).strip()
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        try:
            return dt.date(int(m[1]), int(m[2]), int(m[3]))
        except ValueError:
            return None
    for fmt in ("%d %B %Y", "%d %b %Y", "%B %d, %Y", "%b %d, %Y", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(s[:30], fmt).date()
        except ValueError:
            continue
    return None


def _text(v) -> str:
    if isinstance(v, dict):
        v = v.get("name") or v.get("@value") or ""
    if isinstance(v, list):
        v = " ".join(_text(x) for x in v)
    return html.unescape(re.sub(r"<[^>]+>", " ", str(v or ""))).strip()


def _location(o, hint: str) -> tuple[str, str]:
    loc = o.get("location") or o.get("place") or o.get("venue") or {}
    if isinstance(loc, list):
        loc = loc[0] if loc else {}
    city = country = ""
    if isinstance(loc, dict):
        addr = loc.get("address") or loc
        if isinstance(addr, dict):
            city = _text(addr.get("addressLocality") or addr.get("city") or addr.get("locality") or "")
            c = addr.get("addressCountry") or addr.get("country") or addr.get("countryName") or ""
            country = _text(c)
        elif isinstance(addr, str):
            parts = [p.strip() for p in addr.split(",") if p.strip()]
            if parts:
                country, city = parts[-1], (parts[-2] if len(parts) > 1 else "")
        if not city:
            city = _text(loc.get("name") or "")
    elif isinstance(loc, str):
        parts = [p.strip() for p in loc.split(",") if p.strip()]
        if parts:
            city = parts[0]
            country = parts[-1] if len(parts) > 1 else ""
    for k in ("city", "town", "locality"):
        if not city and isinstance(o.get(k), str):
            city = o[k]
    for k in ("country", "countryName", "country_name"):
        if not country and isinstance(o.get(k), (str, dict)):
            country = _text(o[k])
    if country.upper() in ISO2:
        country = ISO2[country.upper()]
    if not region_for(country):
        # the country may be written inside the city text ("Kuala Lumpur, Malaysia")
        for c in REGION_OF:
            if len(c) > 3 and re.search(r"\b" + re.escape(c) + r"\b", f"{city} {country}".lower()):
                country = c.title() if c not in ("uk",) else "United Kingdom"
                break
        else:
            if hint and not country:        # only trust the source's country when the event names none
                country = hint
    if country.lower() == "korea":
        country = "South Korea"
    parts = [x.strip() for x in city.split(",") if x.strip() and x.strip().lower() != country.strip().lower()]
    if len(parts) > 2:                 # a full street address: keep the last two place names
        parts = [x for x in parts if not re.search(r"\d", x)][-2:] or parts[-2:]
    return ", ".join(parts).strip(" ,"), country.strip()


DIST_PATTERNS = [
    (re.compile(r"\bultra|\b(50|60|70|80|100|160)\s?k(m)?\b|\b(50|100)\s?mile", re.I), "Ultra"),
    (re.compile(r"\bhalf[\s-]?marathon|\b21(\.1|\.0975)?\s?k(m)?\b|\bhm\b", re.I), "21.1K"),
    (re.compile(r"(?<!half )(?<!half-)(?<!ultra )(?<!ultra-)(?<!ultra)\bmarathon\b|\b42(\.2|\.195)?\s?k(m)?\b|\bfm\b", re.I), "42.2K"),
    (re.compile(r"\b10\s?k(m)?\b|\b10,000\s?m", re.I), "10K"),
    (re.compile(r"\b5\s?k(m)?\b|\b5,000\s?m", re.I), "5K"),
    (re.compile(r"\b(15|25|30|32)\s?k(m)?\b", re.I), None),
]


def distances_of(*texts) -> list[str]:
    t = " ".join(_text(x) for x in texts if x)
    out = []
    for rx, label in DIST_PATTERNS:
        m = rx.search(t)
        if not m:
            continue
        if label is None:
            out.append(f"{m.group(1)}K")
        elif label not in out:
            out.append(label)
    order = {"5K": 1, "10K": 2, "15K": 3, "21.1K": 4, "25K": 5, "30K": 6, "32K": 7, "42.2K": 8, "Ultra": 9}
    return sorted(dict.fromkeys(out), key=lambda d: order.get(d, 5))


def _category(name: str, desc: str, dists: list[str]) -> str:
    t = f"{name} {desc}".lower()
    if re.search(r"triathlon|duathlon|aquathlon|ironman|\bt100\b|70\.3", t):
        return "multisport"
    if "Ultra" in dists or re.search(r"\bultra\b", t):
        return "ultra"
    if re.search(r"\btrail|mountain|skyrace|sky race|hill run", t):
        return "trail"
    if re.search(r"\bfun run|charity|colou?r run|kids|family|walk\b", t):
        return "fun"
    return "road"


def _clean_url(u: str, base: str) -> str:
    u = urljoin(base, u or "")
    p = urlparse(u)
    q = [(k, v) for k, v in parse_qsl(p.query) if not k.lower().startswith(("utm_", "ref", "aff"))]
    return urlunparse(p._replace(query=urlencode(q), fragment=""))


def events_from_html(page: str, base: str, hint: str) -> tuple[list[dict], list[tuple[str, str]]]:
    p = _Scripts()
    try:
        p.feed(page)
    except Exception:  # malformed HTML: use what was parsed
        pass
    found = []
    for typ, sid, body in p.scripts:
        body = body.strip()
        if not body or not (typ in ("application/ld+json", "application/json") or sid in ("__NEXT_DATA__", "__NUXT_DATA__")
                            or body.startswith(("window.__", "self.__"))):
            continue
        if body.startswith(("window.", "self.")):
            body = body.split("=", 1)[-1].rstrip(";\n ")
        try:
            data = json.loads(body)
        except (ValueError, RecursionError):
            continue
        objs: list[dict] = []
        _walk(data, objs)
        is_ld = typ == "application/ld+json"
        for o in objs:
            ts = _types(o)
            if is_ld and ts and not any(EVENT_TYPES.search(t) for t in ts):
                continue
            name = _text(o.get("name") or o.get("title") or o.get("eventName") or "")
            date = next((_parse_date(o.get(k)) for k in DATE_KEYS if o.get(k) is not None and _parse_date(o.get(k))), None)
            if not name or not date or len(name) > 160:
                continue
            if not is_ld and not re.search(r"run|marathon|race|trail|ultra|\bk\b|\d\s?km?\b|half|relay|walk", name, re.I):
                continue
            end = next((_parse_date(o.get(k)) for k in ("endDate", "end_date", "end", "endTime") if o.get(k)), None)
            city, country = _location(o, hint)
            desc = _text(o.get("description") or "")[:600]
            dist_src = [name, desc, o.get("distance"), o.get("distances"), o.get("races"), o.get("categories"), o.get("subEvent")]
            url = o.get("url") or o.get("link") or o.get("href") or o.get("slug") or ""
            if isinstance(url, dict):
                url = url.get("@id") or ""
            found.append({
                "date": date.isoformat(), "end": end.isoformat() if end and end > date else None,
                "name": re.sub(r"\s+", " ", name), "city": city, "country": country,
                "distances": distances_of(*[json.dumps(x) if isinstance(x, (dict, list)) else x for x in dist_src]),
                "desc": desc, "url": _clean_url(str(url), base) if url else base,
            })
    return found, p.links


EVENT_LINK = re.compile(r"/(event|events|race|races|evento|evenement|run|marathon|calendar/event)/[^/?#]{4,}", re.I)


# ---------------------------------------------------------------- existing races & matching
STOP = {"the", "of", "and", "run", "race", "international", "intl", "city", "2026", "2027", "2028", "presented", "by", "edition"}


def tokens(name: str) -> set[str]:
    n = re.sub(r"\b(19|20)\d{2}\b|\b\d+(st|nd|rd|th)\b", " ", name.lower())
    n = n.replace("half-marathon", "half marathon")
    return {t for t in re.findall(r"[a-z0-9぀-鿿]+", n) if t not in STOP and len(t) > 1}


def similar(a: str, b: str) -> float:
    ta, tb = tokens(a), tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / min(len(ta), len(tb)) * (0.6 + 0.4 * len(ta & tb) / len(ta | tb))


def load_existing() -> list[dict]:
    src = (DATA / "races.js").read_text(encoding="utf-8")
    out = []
    section = "sg"
    for line in src.splitlines():
        if "OVERSEAS_RACES" in line:
            section = "os"
        if "RACE_ENTRY" in line:
            break
        m_name = re.search(r'"?name"?\s*:\s*"([^"]+)"', line)
        m_date = re.search(r'"?date"?\s*:\s*"(\d{4}-\d{2}-\d{2})"', line)
        if not (m_name and m_date):
            continue
        m_c = re.search(r'"?country"?\s*:\s*"([^"]+)"', line)
        m_s = re.search(r'"?status"?\s*:\s*"([^"]+)"', line)
        out.append({"name": m_name[1], "date": m_date[1], "country": m_c[1] if m_c else "Singapore",
                    "status": m_s[1] if m_s else "confirmed", "list": section})
    return out


def match_existing(ev: dict, existing: list[dict]) -> dict | None:
    d = dt.date.fromisoformat(ev["date"])
    best, score = None, 0.0
    for r in existing:
        if r["country"].lower() != ev["country"].lower() and not (r["list"] == "sg" and ev["country"] == "Singapore"):
            continue
        gap = abs((dt.date.fromisoformat(r["date"]) - d).days)
        if gap > (75 if r["status"] == "expected" else 21):
            continue
        s = similar(ev["name"], r["name"])
        if s > score:
            best, score = r, s
    return best if score >= 0.55 else None


# ---------------------------------------------------------------- main crawl
def page_url(url: str, n: int) -> str:
    if n == 1:
        return url
    p = urlparse(url)
    q = dict(parse_qsl(p.query))
    q["page"] = str(n)
    return urlunparse(p._replace(query=urlencode(q)))


def crawl(only: str | None = None, log=print) -> dict:
    cfg = json.loads(SOURCES.read_text(encoding="utf-8"))
    sources = [s for s in cfg["sources"] if s.get("enabled", True) and (not only or only.lower() in s["name"].lower())]
    today = dt.date.today()
    horizon = today + dt.timedelta(days=HORIZON_DAYS)
    existing = load_existing()
    f = Fetcher(log)
    raw: list[tuple[dict, str]] = []
    report = []
    for i, s in enumerate(sources, 1):
        log(f"[{i}/{len(sources)}] {s['name']}")
        got, err, pages_ok = [], None, 0
        try:
            links: list[tuple[str, str]] = []
            for n in range(1, int(s.get("pages", 1)) + 1):
                url = page_url(s["url"], n)
                try:
                    page = f.get(url)
                except requests.HTTPError as e:
                    if n == 1:
                        raise
                    break                            # ran out of pages
                pages_ok += 1
                evs, lk = events_from_html(page, url, s.get("country", ""))
                links += lk
                new = [e for e in evs if (e["name"], e["date"]) not in {(g["name"], g["date"]) for g in got}]
                got += new
                if n > 1 and not new:
                    break
            if not got:                              # listing has no structured data: open event pages
                host = urlparse(s["url"]).netloc
                cand = []
                for href, _txt in links:
                    u = _clean_url(href, s["url"])
                    if urlparse(u).netloc.endswith(host.replace("www.", "")) and EVENT_LINK.search(urlparse(u).path) and u not in cand:
                        cand.append(u)
                for u in cand[:DETAIL_LIMIT]:
                    try:
                        evs, _ = events_from_html(f.get(u), u, s.get("country", ""))
                        got += evs[:1]
                    except Exception:
                        continue
        except PermissionError as e:
            err = str(e)
        except requests.RequestException as e:
            err = f"{type(e).__name__}: {str(e)[:160]}"
        except Exception as e:  # never let one site stop the crawl
            err = f"{type(e).__name__}: {str(e)[:160]}"
        report.append({"name": s["name"], "url": s["url"], "pages": pages_ok, "events": len(got), "error": err})
        log(f"    {'error: ' + err if err else f'{len(got)} events from {pages_ok} page(s)'}")
        raw += [(e, s["name"]) for e in got]

    # filter, dedupe, match against your list
    races, updates, seen = [], [], {}
    skipped = {"outside regions": 0, "past or too far": 0, "already listed": 0}
    for e, src in raw:
        d = dt.date.fromisoformat(e["date"])
        if d < today or d > horizon:
            skipped["past or too far"] += 1
            continue
        region = region_for(e["country"])
        if not region:
            skipped["outside regions"] += 1
            continue
        hit = match_existing(e, existing)
        if hit:
            if hit["status"] == "expected" and hit["date"] != e["date"]:
                key = hit["name"]
                if key not in {u["name"] for u in updates}:
                    updates.append({"name": hit["name"], "list": hit["list"], "date": e["date"], "end": e.get("end"),
                                    "url": e["url"], "source": src})
            else:
                skipped["already listed"] += 1
            continue
        key = (frozenset(tokens(e["name"])), e["country"].lower())
        prev = seen.get(key)
        if prev is not None:                         # same race from two sites: merge
            r = races[prev]
            r["distances"] = distances_of(" ".join(r["distances"] + e["distances"]))
            if src not in r["sources"]:
                r["sources"].append(src)
            continue
        dup = next((j for j, r in enumerate(races) if r["country"].lower() == e["country"].lower()
                    and abs((dt.date.fromisoformat(r["date"]) - d).days) <= 3 and similar(r["name"], e["name"]) >= 0.6), None)
        if dup is not None:
            if src not in races[dup]["sources"]:
                races[dup]["sources"].append(src)
            continue
        seen[key] = len(races)
        races.append({
            "date": e["date"], **({"end": e["end"]} if e.get("end") else {}),
            "name": e["name"], "city": e["city"] or e["country"], "country": e["country"],
            "region": "Singapore" if e["country"] == "Singapore" else region,
            "distances": e["distances"], "url": e["url"], "status": "confirmed",
            "category": _category(e["name"], e["desc"], e["distances"]),
            "found": True, "sources": [src],
        })
    races.sort(key=lambda r: r["date"])
    result = {
        "crawled": dt.datetime.now().isoformat(timespec="seconds"),
        "sources": report, "skipped": skipped,
        "races": races, "updates": updates,
    }
    OUT_JS.write_text("// Written by crawl_races.py. Safe to delete; re-run the crawl to rebuild.\nwindow.FOUND_RACES = "
                      + json.dumps(result, ensure_ascii=False, indent=1) + ";\n", encoding="utf-8")
    REPORT.write_text(json.dumps({k: result[k] for k in ("crawled", "sources", "skipped")}, indent=1), encoding="utf-8")
    ok = sum(1 for r in report if not r["error"])
    log(f"Done: {len(races)} new races, {len(updates)} date updates, from {ok}/{len(report)} sources. "
        f"Skipped {skipped['already listed']} already listed, {skipped['outside regions']} outside your regions.")
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="only crawl sources whose name contains this text")
    a = ap.parse_args()
    crawl(a.only)


if __name__ == "__main__":
    sys.exit(main())
