"""Write this week's Freddie Mac rate hand-off for the website publisher.

Run daily by the Windows task ButlerWeeklyRate. Does nothing unless Freddie Mac shows a week newer than both the
rate page and the newest rate hand-off in the queue folder, so holiday (Wednesday) releases and
days the PC was off take care of themselves.

The publisher watcher picks the hand-off up and puts it live.
If the data can't be read or looks wrong, nothing is written and a desktop
notification says so.

Usage: python weekly_rate_handoff.py [QUEUE_DIR]
"""
import csv
import re
import sys
import time
import urllib.request
from datetime import date, datetime
from pathlib import Path

URL = "https://www.freddiemac.com/pmms/docs/PMMS_history.csv"
ROOT = Path(__file__).resolve().parent.parent


def fetch_weeks():
    """(date, 30-yr, 15-yr) for every week since 1991, newest first."""
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
    body = urllib.request.urlopen(req, timeout=60).read().decode("utf-8-sig", "replace")
    weeks = []
    for row in csv.DictReader(body.splitlines()):
        try:
            day = datetime.strptime(row["date"], "%m/%d/%Y").date()
            weeks.append((day, float(row["pmms30"]), float(row["pmms15"])))
        except ValueError:
            continue  # early years have no 15-year average
    return sorted(weeks, reverse=True)


def page_week():
    """Week currently shown on the rate page."""
    html = (ROOT / "mortgage-rates.html").read_text(encoding="utf-8")
    shown = re.search(r'id="rateWeekLabel">Week of ([A-Za-z]+ \d{1,2}, \d{4})<', html).group(1)
    month, rest = shown.split(" ", 1)  # "Oct", "Sept" or "October"
    return datetime.strptime(f"{month[:3]} {rest}", "%b %d, %Y").date()


def change(now, before):
    d = round(now - before, 2)
    return f"{'▲' if d > 0 else '▼' if d < 0 else '—'} {abs(d):.2f}"


def trend(label, values):
    """One literal sentence from newest-first values. No interpretation."""
    step = round(values[0] - values[1], 2)
    if step == 0:
        return f"The {label} average held at {values[0]:.2f}% this week."
    word = "rose" if step > 0 else "fell"
    run = 1
    while run + 1 < len(values) and (values[run] - values[run + 1]) * step > 0:
        run += 1
    tail = f", {'up' if step > 0 else 'down'} {run} weeks in a row" if run > 1 else ""
    return f"The {label} average {word} to {values[0]:.2f}% this week{tail}."


def main(queue):
    weeks = fetch_weeks()
    if len(weeks) < 2 or not 0 <= (date.today() - weeks[0][0]).days <= 10:
        raise ValueError("Freddie Mac data is missing or more than 10 days old")
    (week, r30, r15), (_, p30, p15) = weeks[0], weeks[1]
    if not all(2 < r < 15 for r in (r30, r15)) or max(abs(r30 - p30), abs(r15 - p15)) > 1:
        raise ValueError("Freddie Mac rates look wrong")

    newest = max((p.name[:10] for p in queue.glob("*-weekly-mortgage-rate-update.md")), default="")
    shown = page_week()
    sent = queue / f"{newest}-weekly-mortgage-rate-update.md"
    if newest and shown.isoformat() < newest and time.time() - sent.stat().st_mtime > 20 * 3600:
        raise ValueError(f"The {newest} rate file was written but the page still shows {shown}")
    if week.isoformat() <= newest or week <= shown:
        return
    d30 = round(r30 - p30, 2)
    d15 = round(r15 - p15, 2)
    if d30 > 0 and d15 >= 0 or d15 > 0 and d30 >= 0:
        pill = "Rates Up This Week"
    elif d30 < 0 and d15 <= 0 or d15 < 0 and d30 <= 0:
        pill = "Rates Down This Week"
    elif d30 == 0 and d15 == 0:
        pill = "Rates Held This Week"
    else:
        pill = "Rates Mixed This Week"
    this_week = trend("30-year", [w[1] for w in weeks]) + " " + trend("15-year", [w[2] for w in weeks])
    (queue / f"{week.isoformat()}-weekly-mortgage-rate-update.md").write_text(
        "CONTENT TYPE: Rate Update\n"
        f"WEEK OF: {week:%B} {week.day}, {week.year}\n"
        f"30-YEAR RATE: {r30:.2f}%\n30-YEAR CHANGE: {change(r30, p30)}\n"
        f"15-YEAR RATE: {r15:.2f}%\n15-YEAR CHANGE: {change(r15, p15)}\n"
        f"PILL STATUS: {pill}\n"
        f"THIS WEEK: {this_week}\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    try:
        main(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "content-queue-articles")
    except Exception as error:
        from win11toast import notify

        notify("Website mortgage rates did not update", str(error)[:200])
        sys.exit(1)
