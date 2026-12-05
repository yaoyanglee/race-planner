# Race planner

A race and travel planner for runners based in Singapore: every race in the next 12 months in Singapore,
Malaysia, Southeast Asia, Australia, Japan, Korea, China, Taiwan/Hong Kong and Europe, plus the World
Marathon Majors and European Marathon Classics.

- **Race roadmap**: 12-month view, race explorer, SG public holiday view and spreadsheet table, with filters for
  distance, region, flight time, leave needed, trip budget, entry type (open, ballot, qualifier) and holiday alignment.
- **Leave maximiser**: the leave days that turn each Singapore public holiday into the longest break, and the best
  race picks for each break.
- **Trip planner**: star races to plan them; flight times, leave days and estimated costs against your budget.
- Stars, plans and races you add are saved only in your own browser.

The race list (`data/races.js`) is hand-researched; a GitHub Action (`.github/workflows/site.yml`) crawls race
calendars every morning at 05:00 SGT (`crawl_races.py`, sources in `data/race_sources.json`), adds new finds to
`data/races_found.js` and republishes the site. Flight times and costs in `data/travel.js` are rough estimates.
