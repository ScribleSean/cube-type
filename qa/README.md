# QA clicker

A deterministic "first-time user" pass over a deployed static site. It opens the site in headless Chromium, clicks and fills everything a new visitor could, and writes a report of what broke.

## Run

The clicker drives a Chrome for Testing headless shell, the same browser the browser tests use. Point `CR_CHROME` at its binary, then:

```bash
npm run qa -- https://example.com/
node qa/clicker.mjs <url> [--max-pages N] [--max-clicks N] [--max-time S] [--seed N] [--out report.md]
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--max-pages` | 15 | Pages to visit per viewport |
| `--max-clicks` | 60 | Actions per page (clicks and fills) |
| `--max-time` | 120 | Total run time in seconds. Each viewport gets an equal share of the time left when it starts, so both sizes always run. If a viewport is cut short, the report starts with a coverage table |
| `--seed` | 1 | Seed for the sample values typed into fields |
| `--out` | `qa-report.md` | Markdown report path. The JSON report goes next to it with a `.json` extension |

Exit code: 1 if any uncaught exception or failed request was found, 0 if not, 2 if the clicker itself could not run.

## What it does

- Visits the URL at two viewports: 390x844 (mobile) and 1280x800.
- Follows same-origin links only, in document order, up to the page cap. It never clicks links to other origins and blocks any navigation of the page to another origin. Requests the page itself makes (fonts, scripts) still go out.
- On each page, in document order, acts once on each visible button, same-origin link, tab, toggle and `summary`, and fills each form control with fixed sample values: a short word, a number or a made-up name. Then it presses Enter, and separately Escape.
- Every action starts from a fresh load in a new browser context with empty storage, so one click can't hide another bug and every visit is a first visit.
- Closes any new window before it loads, dismisses `alert`/`confirm`/`prompt`, denies downloads and cancels file pickers. It stores nothing outside its report.

## Checks

| Check | Severity | How |
| --- | --- | --- |
| Uncaught exception | high | `Runtime.exceptionThrown`, including unhandled promise rejections |
| Failed request | high | Network errors, 4xx and 5xx responses (aborted requests from leaving a page are ignored) |
| Console error | medium | `console.error`, `console.assert` and browser errors that aren't network failures |
| Console warning | low | `console.warn` and browser warnings (the headless software GPU's "GL Driver Message" lines are dropped) |
| Broken same-page anchor | medium | `href="#id"` with no element of that id or name (`#` and `#top` are allowed) |
| Horizontal overflow | medium | Page wider than the viewport, on load or after an action |
| Element wider than the viewport | medium | Visible elements that cross the left or right edge and aren't clipped by a scrolling or hidden-overflow parent (outermost only, 10 per page) |
| Control with no accessible name | medium | Chromium's accessibility tree: buttons, links, fields, toggles and tabs whose computed name is empty |
| Image with no alt text | low | `img` without an `alt` attribute (`alt=""` is fine for decoration) |
| Click did nothing visible | low | No DOM mutation, URL, scroll or focus change within 400 ms of a click, ignoring nodes that were already changing before it. Checkboxes, radios and fills aren't checked |

## Report

The Markdown report starts with a summary table, then lists each finding with the page, viewports, element selector and steps to reproduce. Findings that are the same at both viewports are merged. Elements that were skipped (other-origin links, file inputs, the click cap) and blocked navigations are listed at the end.

The same input gives the same report: order is document order, sample values come from the seed, and the report holds no times. Two exceptions: a run that hits the time cap stops at a point that depends on speed, and a site whose own behaviour is random or time-based can differ between runs.

## Limits

- Only controls visible on a fresh load are exercised. Controls that appear after a click are not.
- Changes drawn only on a `<canvas>` (WebGL, games) don't count as a visible change, so a click that only redraws a canvas is reported as doing nothing.
- The accessible-name check uses Chromium's computation; placeholders count as a name there.
