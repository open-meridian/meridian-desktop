# Changelog

All notable changes to Meridian Desktop are recorded here, in the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

## [Unreleased]

## [0.1.5] - 2026-12-11

### Changed
- After a session ends, signing in again as the same person reopens the windows that closed, where the deployment's dashboard says who is signed in; otherwise none reopen. ([#17](https://github.com/open-meridian/meridian-desktop/pull/17))

## [0.1.4] - 2026-12-10

### Changed
- When a deployment's session ends, its windows close and its sign-in opens once. Other deployments' windows stay open. ([#15](https://github.com/open-meridian/meridian-desktop/pull/15))
- Opening a desktop layout keeps its windows that are already open, puts them back in place, and closes windows that are not in it. ([#14](https://github.com/open-meridian/meridian-desktop/pull/14))

### Fixed
- Opening a desktop layout again no longer adds a second set of windows. ([#14](https://github.com/open-meridian/meridian-desktop/pull/14))

## [0.1.3] - 2026-12-08

### Changed
- After sign-in the bar shows your deployment's widget catalogue; a plugin, its Dashboard link and Connected clients each open in a window of their own. A deployment without a widget catalogue shows its plugins home, as before. ([#12](https://github.com/open-meridian/meridian-desktop/pull/12))
- A window opened from another window opens centred on that window's display, not the primary one. ([#12](https://github.com/open-meridian/meridian-desktop/pull/12))

### Fixed
- A button on the bar that is turned off, such as Open with no desktop layout saved, now looks turned off. ([#11](https://github.com/open-meridian/meridian-desktop/pull/11))

## [0.1.2] - 2026-12-08

### Added
- A desktop layouts menu on the bar: open, save, rename, remove, export, import, and one layout to open at launch. ([#9](https://github.com/open-meridian/meridian-desktop/pull/9))
- A keyboard shortcut that brings the bar forward, which you can change or turn off. ([#9](https://github.com/open-meridian/meridian-desktop/pull/9))

### Changed
- Setups are now called desktop layouts; saved setups and exported setup files open as desktop layouts. ([#9](https://github.com/open-meridian/meridian-desktop/pull/9))
- A plugin opened from the bar shows its own page; Manage opens its page in the dashboard. ([#9](https://github.com/open-meridian/meridian-desktop/pull/9))
- A desktop layout saved on more displays than the machine has opens every window on screen. ([#9](https://github.com/open-meridian/meridian-desktop/pull/9))
- The bar's Quit button is labelled Exit on Windows. ([#9](https://github.com/open-meridian/meridian-desktop/pull/9))
- Signing out of a deployment closes its windows, after offering to save the desktop layout. ([#9](https://github.com/open-meridian/meridian-desktop/pull/9))

## [0.1.1] - 2026-12-08

### Fixed
- With no deployment added, the window no longer shows an empty area below the form. ([#8](https://github.com/open-meridian/meridian-desktop/pull/8))

## [0.1.0] - 2026-12-07

### Added
- Opens an Open Meridian deployment in a desktop window, each plugin in a window of its own, with saved window setups. ([#1](https://github.com/open-meridian/meridian-desktop/pull/1))
- Unsigned preview builds for macOS (Apple silicon and Intel), Windows x64 and Linux x64, with `SHA256SUMS` and build provenance. ([#6](https://github.com/open-meridian/meridian-desktop/pull/6))
- A build that is not signed says "Unsigned build" on the bar (and in the About panel on macOS), and does not update itself. ([#6](https://github.com/open-meridian/meridian-desktop/pull/6))
