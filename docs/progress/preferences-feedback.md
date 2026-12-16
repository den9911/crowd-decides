# Preference feedback — implementation checkpoint

Baseline: 25b78c17f8a99f5d844782887fb74ca309645fd8 (main). Node.js 24.24.0, built-in SQLite. The earlier baseline CI links are in the roadmap.

## Local verification

| Check | Baseline | Candidate |
| --- | ---: | ---: |
| npm test | 104 pass | 107 pass |
| EN initial gzip bytes | 31,013 | 30,947 |
| RU initial gzip bytes | 33,940 | 33,874 |
| Generated locale blobs | unchanged | unchanged |
| New feedback unit regressions | fail on original settings.js | 3 pass |

The regression verifies immediate selection, cancellation of a stale language change, and blocked-storage recovery. It reproduces premature reload and stale selected state at the event-handler level, not actual paint timing.

## Scope

- CD-004 / CD-005: press feedback implemented on both preview and server controls; selected colors switch without background animation, only the inner span scales, and the previous selection is cleared synchronously. Two animation frames allow a paint opportunity before the existing language reload; changing back before the reload cancels navigation. Failed storage writes restore the selection and report a localized error.
- CD-006: added unit tests and Chromium regression covering mouse geometry, reduced motion, keyboard activation and rapid language changes. The executable browser is unavailable in the local environment, so actual browser execution is pending GitHub Actions. Touch/pointercancel coverage and timing traces remain open.
- CD-001–003: local baseline and gzip sizes recorded. Browser timing profiles, screenshots, trace and p95 measurements remain open. No measured latency claim.
- Removed unused CSS for legacy room/drawing/caption/paper controls and old preference selects, preserving existing initial asset budgets.

The current language reload, EN/RU support and ETag revalidation remain in place. In-place language loading, versioned cache and Korean UI are separate roadmap tasks; no migration or API contract has been changed. Do not mark the roadmap checkboxes complete until the outstanding acceptance criteria are met.
