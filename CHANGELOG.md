# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project follows [Semantic Versioning](https://semver.org/).

## [1.2.0]

### Fixed

- **Security:** pasted text was inserted into the page as unescaped HTML, so a message containing e.g.
  `<img onerror=...>` executed script. All text, including map popups, is now escaped.
- KML export produced invalid XML when a point name contained `&` or `<`.
- Coordinates were matched inside longer digit runs: `1234567/654321` yielded a bogus point `234567/654321` in the sea.
- In full-screen mode the bottom panel covered the "exit full screen" button; it now sits at the top of the screen.
- Google satellite tiles were requested over `http`; they now use `https`.
- Export file names now take both date and time from local time (the date used to be UTC).

### Changed

- Split the single HTML file into modules: logic, map, UI and data.
- Leaflet is self-hosted instead of loaded from unpkg.
- Copy uses `navigator.clipboard` with a legacy fallback.
- Errors are shown in the status line instead of `alert()`.
- Buttons are keyboard-accessible; `Ctrl+Enter` converts.

### Added

- Unit tests (`node:test`) and browser tests (Playwright, desktop and mobile).
- ESLint, Prettier and GitHub Actions CI.
- README, CHANGELOG, Dependabot and a pull request template.

## [1.1.2]

Last single-file version.
