#!/usr/bin/env python3
"""Apply the prepared tablet/performance fixes to the Linienjagd repository.
Run this file from the repository root (the folder containing index.html).
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def replace_once(text: str, old: str, new: str, label: str) -> str:
    count = text.count(old)
    if count != 1:
        raise RuntimeError(f"{label}: expected exactly one match, found {count}. No files were written.")
    return text.replace(old, new, 1)


# Read and stage every file before writing anything, so a mismatch cannot leave
# the project half-patched.
paths = ["index.html", "app.js", "linienjagd-worker.js", "app.css", "package.json"]
original = {}
updated = {}
for name in paths:
    path = ROOT / name
    if not path.is_file():
        raise SystemExit(f"Missing {name}. Put this script in the repository root.")
    original[name] = path.read_text(encoding="utf-8")
    updated[name] = original[name]

# 1. Fix the malformed inline script and load the existing city-search module.
updated["index.html"] = replace_once(
    updated["index.html"],
    "  <script>window.LJ_PROXY = '';https://linienjagd-feed-proxy.timfreund1003.workers.dev/</script>\n  <script defer src=\"./app.js\"></script>",
    "  <script>window.LJ_PROXY = '';</script>\n  <script defer src=\"./city-search.js\"></script>\n  <script defer src=\"./app.js\"></script>",
    "index.html script loading",
)

# 2. Keep the stop autocomplete and line-selection UI small on large feeds.
updated["app.js"] = replace_once(
    updated["app.js"],
    "  let datePinned = false, refreshTimer = null, autoRefreshing = false, lastAutoRefresh = 0;\n",
    "  let datePinned = false, refreshTimer = null, autoRefreshing = false, lastAutoRefresh = 0;\n"
    "  let stopNameCatalog = [], normalizedStopNameCatalog = [], showAllLines = false;\n"
    "  const STOP_SUGGESTION_LIMIT = 80, LINE_RENDER_LIMIT = 140;\n",
    "app UI state",
)
updated["app.js"] = replace_once(
    updated["app.js"],
    "  function getModes() {\n    return [...document.querySelectorAll('#modes input:checked')].map(el => el.value);\n  }\n",
    "  function getModes() {\n"
    "    return [...document.querySelectorAll('#modes input:checked')].map(el => el.value);\n"
    "  }\n"
    "  function setStopNameCatalog(names) {\n"
    "    stopNameCatalog = Array.isArray(names) ? names : [];\n"
    "    normalizedStopNameCatalog = stopNameCatalog.map(name => String(name).toLocaleLowerCase('de-DE'));\n"
    "  }\n"
    "  function refreshStopSuggestions(query) {\n"
    "    const list = $('stopNames');\n"
    "    if (!list) return;\n"
    "    const q = String(query || '').trim().toLocaleLowerCase('de-DE');\n"
    "    const prefix = [], contains = [];\n"
    "    if (!q) {\n"
    "      prefix.push(...stopNameCatalog.slice(0, STOP_SUGGESTION_LIMIT));\n"
    "    } else {\n"
    "      for (let i = 0; i < normalizedStopNameCatalog.length; i++) {\n"
    "        const name = normalizedStopNameCatalog[i];\n"
    "        if (name.startsWith(q)) {\n"
    "          prefix.push(stopNameCatalog[i]);\n"
    "          if (prefix.length >= STOP_SUGGESTION_LIMIT) break;\n"
    "        } else if (name.includes(q) && contains.length < STOP_SUGGESTION_LIMIT) {\n"
    "          contains.push(stopNameCatalog[i]);\n"
    "        }\n"
    "      }\n"
    "    }\n"
    "    const fragment = document.createDocumentFragment();\n"
    "    for (const name of [...prefix, ...contains].slice(0, STOP_SUGGESTION_LIMIT)) {\n"
    "      const option = document.createElement('option');\n"
    "      option.value = name;\n"
    "      fragment.append(option);\n"
    "    }\n"
    "    list.replaceChildren(fragment);\n"
    "  }\n",
    "stop autocomplete helper",
)
old_render = """  function renderLines() {
    const target = $('lineChips'); target.replaceChildren();
    if (!networkData?.lines?.length) { target.textContent = 'Noch keine Linien geladen.'; $('lineCountTag').textContent = '0 LINIEN'; return; }
    const filter = $('lineFilter').value.trim().toLocaleLowerCase();
    const shown = networkData.lines.filter(line => getModes().includes(line.mode) && (line.label + ' ' + line.agency).toLocaleLowerCase().includes(filter));
    for (const line of shown) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'line-chip' + (excluded.has(line.key) ? ' excluded' : '') + (!line.hasConnections ? ' no-service' : '');
      btn.textContent = line.label + (line.hasConnections ? '' : ' · ohne Fahrt'); btn.setAttribute('aria-pressed', String(!excluded.has(line.key)));
      btn.title = line.agency + ' · tippen zum Ein-/Ausschließen';
      btn.addEventListener('click', () => { if (excluded.has(line.key)) excluded.delete(line.key); else excluded.add(line.key); renderLines(); }); target.append(btn);
    }
    const note = document.createElement('span'); note.className = 'hint'; note.textContent = `${shown.length} von ${networkData.lines.length} Linien · ${excluded.size} ausgeschlossen`; target.append(note);
    $('lineCountTag').textContent = networkData.lines.length + ' LINIEN';
  }
"""
new_render = """  function renderLines() {
    const target = $('lineChips');
    target.replaceChildren();
    if (!networkData?.lines?.length) {
      target.textContent = 'Noch keine Linien geladen.';
      $('lineCountTag').textContent = '0 LINIEN';
      return;
    }
    const filter = $('lineFilter').value.trim().toLocaleLowerCase();
    const modes = new Set(getModes());
    const shown = networkData.lines.filter(line =>
      modes.has(line.mode) &&
      (line.label + ' ' + line.agency).toLocaleLowerCase().includes(filter)
    );
    const visible = showAllLines ? shown : shown.slice(0, LINE_RENDER_LIMIT);
    const fragment = document.createDocumentFragment();
    for (const line of visible) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'line-chip' + (excluded.has(line.key) ? ' excluded' : '') + (!line.hasConnections ? ' no-service' : '');
      btn.textContent = line.label + (line.hasConnections ? '' : ' · ohne Fahrt');
      btn.setAttribute('aria-pressed', String(!excluded.has(line.key)));
      btn.title = line.agency + ' · tippen zum Ein-/Ausschließen';
      btn.addEventListener('click', () => {
        if (excluded.has(line.key)) excluded.delete(line.key);
        else excluded.add(line.key);
        renderLines();
      });
      fragment.append(btn);
    }
    target.append(fragment);
    if (shown.length > visible.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'line-chip line-more';
      more.textContent = `Weitere ${shown.length - visible.length} Linien anzeigen`;
      more.addEventListener('click', () => { showAllLines = true; renderLines(); });
      target.append(more);
    }
    const note = document.createElement('span');
    note.className = 'hint';
    note.textContent = `${visible.length} von ${shown.length} gefilterten Linien angezeigt · ${excluded.size} ausgeschlossen`;
    target.append(note);
    $('lineCountTag').textContent = networkData.lines.length + ' LINIEN';
  }
"""
updated["app.js"] = replace_once(updated["app.js"], old_render, new_render, "line list renderer")
updated["app.js"] = replace_once(
    updated["app.js"],
    "      $('stopNames').replaceChildren(...(m.stopNames || []).map(name => new Option(name)));\n"
    "      if (!$('start').value && m.stopNames?.length) $('start').value = m.hub || m.stopNames[0];\n",
    "      setStopNameCatalog(m.stopNames || []);\n"
    "      if (!$('start').value && m.stopNames?.length) $('start').value = m.hub || m.stopNames[0];\n"
    "      refreshStopSuggestions($('start').value);\n"
    "      showAllLines = false;\n",
    "stop datalist population",
)
updated["app.js"] = replace_once(
    updated["app.js"],
    "  $('lineFilter').addEventListener('input', renderLines);\n",
    "  $('lineFilter').addEventListener('input', () => { showAllLines = false; renderLines(); });\n"
    "  $('start').addEventListener('input', event => refreshStopSuggestions(event.target.value));\n"
    "  $('destination').addEventListener('input', event => refreshStopSuggestions(event.target.value));\n",
    "UI input listeners",
)

# 3. Avoid re-scanning and re-sorting the complete GTFS graph for every ride
# while validating a candidate route.
updated["linienjagd-worker.js"] = replace_once(
    updated["linienjagd-worker.js"],
    "  const errors=[], warnings=[];\n"
    "  if(!route.rides.length)errors.push('Es wurden keine Fahrten rekonstruiert.');\n"
    "  if(destinationStops?.size&&!destinationStops.has(route.endStopIndex))errors.push('Die Route endet nicht an der ausgewählten Zielhaltestelle.');\n"
    "  for (let i=0;i<route.rides.length;i++) {\n",
    "  const errors=[], warnings=[];\n"
    "  if(!route.rides.length)errors.push('Es wurden keine Fahrten rekonstruiert.');\n"
    "  if(destinationStops?.size&&!destinationStops.has(route.endStopIndex))errors.push('Die Route endet nicht an der ausgewählten Zielhaltestelle.');\n\n"
    "  // Index only trips used by this result. The old code scanned and sorted the\n"
    "  // complete GTFS connection graph once for every ride in the result.\n"
    "  const requiredTrips = new Map();\n"
    "  for (const ride of route.rides) {\n"
    "    let lineKeys = requiredTrips.get(ride.trip);\n"
    "    if (!lineKeys) requiredTrips.set(ride.trip, lineKeys = new Set());\n"
    "    lineKeys.add(ride.lineKey);\n"
    "  }\n"
    "  const tripEdgesByTrip = new Map();\n"
    "  if (requiredTrips.size) {\n"
    "    for (const connection of net.connections) {\n"
    "      const wantedLines = requiredTrips.get(connection.trip);\n"
    "      if (!wantedLines?.has(connection.lineKey)) continue;\n"
    "      let byLine = tripEdgesByTrip.get(connection.trip);\n"
    "      if (!byLine) tripEdgesByTrip.set(connection.trip, byLine = new Map());\n"
    "      let edges = byLine.get(connection.lineKey);\n"
    "      if (!edges) byLine.set(connection.lineKey, edges = []);\n"
    "      edges.push(connection);\n"
    "    }\n"
    "    for (const byLine of tripEdgesByTrip.values()) {\n"
    "      for (const edges of byLine.values()) edges.sort((a, b) => a.sequenceFrom - b.sequenceFrom);\n"
    "    }\n"
    "  }\n"
    "  const knownLineKeys = new Set(net.lines.map(line => line.key));\n\n"
    "  for (let i=0;i<route.rides.length;i++) {\n",
    "route validation pre-index",
)
updated["linienjagd-worker.js"] = replace_once(
    updated["linienjagd-worker.js"],
    "    if (!net.lines.some(l=>l.key===r.lineKey)) errors.push('Linie '+r.line+' gehört nicht zum aktiven Datensatz.');\n"
    "    const tripEdges=net.connections.filter(c=>c.trip===r.trip&&c.lineKey===r.lineKey).sort((a,b)=>a.sequenceFrom-b.sequenceFrom);\n",
    "    if (!knownLineKeys.has(r.lineKey)) errors.push('Linie '+r.line+' gehört nicht zum aktiven Datensatz.');\n"
    "    const tripEdges=tripEdgesByTrip.get(r.trip)?.get(r.lineKey)||[];\n",
    "route validation lookup",
)
updated["linienjagd-worker.js"] = replace_once(
    updated["linienjagd-worker.js"],
    "      if (c.rtCancelled || !activeLineSet.has(c.lineKey) || c.dep<startSeconds || c.arr>endSeconds || c.arr<c.dep) continue;\n",
    "",
    "redundant connection filter",
)
updated["linienjagd-worker.js"] = replace_once(
    updated["linienjagd-worker.js"],
    "  const median=runs.filter(Boolean).sort((a,b)=>a-b)[runs.filter(Boolean).length>>1]||0;\n",
    "  const nonzeroRuns=runs.filter(Boolean);\n"
    "  nonzeroRuns.sort((a,b)=>a-b);\n"
    "  const median=nonzeroRuns[nonzeroRuns.length>>1]||0;\n",
    "median calculation",
)

# 4. Disable expensive blur effects on touch devices and tune the 721-900px layout.
css_addition = """
/* Tablet/touch performance: avoid expensive full-screen blur compositing. */
@media (pointer: coarse), (max-width: 900px) {
  .sidebar, .glass, .panel {
    -webkit-backdrop-filter: none !important;
    backdrop-filter: none !important;
  }
  .ambient { display: none !important; }
}
@media (min-width: 721px) and (max-width: 900px) {
  .app-shell { grid-template-columns: 184px minmax(0, 1fr); }
  .main { padding-left: 18px; padding-right: 18px; }
  .hero-orbit { opacity: .3; }
}
.line-more { justify-content: center; border-style: dashed; }
"""
if "Tablet/touch performance: avoid expensive full-screen blur compositing." not in updated["app.css"]:
    updated["app.css"] = updated["app.css"].rstrip() + "\n\n" + css_addition.lstrip()

# 5. Repair npm test paths so checks point to the files that exist in this repo.
pkg = json.loads(updated["package.json"])
pkg.setdefault("scripts", {})["check:js"] = (
    "node --check app.js && node --check city-search.js && node --check linienjagd-worker.js && "
    "node --check linienjagd-realtime.js && node --check cloudflare-worker.js && "
    "node --check server.mjs && node --check smoke-test.mjs && node --check realtime-test.mjs"
)
pkg["scripts"]["test:backend"] = "python -m pytest test_catalog_and_validation.py -q"
pkg["scripts"]["test"] = "npm run check:js && npm run test:backend"
updated["package.json"] = json.dumps(pkg, ensure_ascii=False, indent=2) + "\n"

# Save a clean backup, then write all files.
backup = ROOT / ".linienjagd-backup" / datetime.now().strftime("%Y%m%d-%H%M%S")
backup.mkdir(parents=True, exist_ok=False)
for name in paths:
    shutil.copy2(ROOT / name, backup / name)
for name in paths:
    (ROOT / name).write_text(updated[name], encoding="utf-8", newline="\n")

# Verify syntax of the two changed JavaScript modules and JSON validity.
try:
    subprocess.run(["node", "--check", "app.js"], cwd=ROOT, check=True)
    subprocess.run(["node", "--check", "linienjagd-worker.js"], cwd=ROOT, check=True)
    json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
except (FileNotFoundError, subprocess.CalledProcessError, json.JSONDecodeError) as exc:
    for name in paths:
        shutil.copy2(backup / name, ROOT / name)
    raise SystemExit(f"Validation failed. Original files were restored from {backup}. Details: {exc}")

print("Linienjagd performance fixes applied.")
print("Changed: " + ", ".join(paths))
print(f"Backup: {backup.relative_to(ROOT)}")
print("Next: run `npm test`, inspect the diff, then commit and push to GitHub.")
