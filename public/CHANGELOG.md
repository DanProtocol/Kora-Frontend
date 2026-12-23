# Changelog

All notable user-facing changes to Kora Frontend are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [Unreleased]

### Fixed

- Preset import panel: the paste textarea now has an accessible label (screen readers no longer rely on the placeholder alone). The "Import presets" toggle button exposes `aria-expanded` and `aria-controls` so screen readers announce panel open/closed state. Focus moves to the paste field when the panel opens; pressing Escape closes the panel and returns focus to the toggle button. Closes #1396.
