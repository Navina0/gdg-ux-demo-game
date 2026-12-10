# feed.html — "Feed Paarvai" (Layout A vs B attention test)

Standalone page (new files only: `feed.html`, `feed.css`, `feed.js`, `tests/feed_page_test.py`). Does not touch the game.

- **Layout A**: 2 squares stacked (left: ad + story) + 1 tall rectangle (right) with a mini mango-catch game.
- **Layout B**: 2 squares side by side (top row) + 1 wide rectangle (next row) with the game.
- Each viewer sees both (random order, ~20 s each, "Next" to skip). Attention = WebGazer gaze (opt-in, quick 5-dot calibration or skip) or taps.
- After each layout a YES/NO question: **nod = YES, shake head = NO** (camera on) or tap the buttons.
- GA4 (same ID): `feed_consent`, `feed_calibrated`, `feed_session_start`, `feed_layout_view`, `feed_tile_attention` (layout, tile, source gaze|tap, tile-relative x/y 0-100 batches),
  `feed_answer` (question_id, answer, method nod|shake|tap), `feed_fallback`, `feed_summary`. No video, names or free text.
- Test: `python3 -m http.server 8141` then `python3 tests/feed_page_test.py` (needs Playwright + Chromium; `?test=1` enables `window.FeedTest` hooks).
- Not deployed. Deploy = push `wireframe-feed` to gh-pages (page URL would be `/feed.html`).
