# Changelog

All notable changes to pi-launch are documented here.

This project follows [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`.

## [Unreleased]

## [0.5.0-alpha.1] - 2026-03-10

- Added an opt-in Blessed full-screen session builder for selecting extensions, skills, and prompt templates.
- Added interactive launch controls for new/continue/resume/open sessions, in-memory sessions, session names, tool search, and codemode in both the Blessed and Inquirer flows.
- Added CLI-option locking so explicit Pi arguments take precedence over interactive controls, with cancellation preserving the current configuration.
- Preserved Pi CLI arguments and their ordering when forwarding launcher commands.
- Made profiles portable across machines using stable resource identifiers, with migration support for legacy path-based profiles.
- Made the session builder honor Pi's configured default tool-search and codemode settings.
- Made `--help` and `--version` work without Pi installed or network access; added configuration and environment controls for version checks.
- Added contributor, security, issue-reporting, and release-process documentation.

## Version history

Earlier releases are recorded in the repository history. Release notes for a published version are added here as part of the release pull request.

## Release process

1. Confirm `main` is clean and the intended changes are merged.
2. Run `npm ci`, `npm run check`, and `npm test`.
3. Update the version in `package.json` and `package-lock.json` using `npm version <major|minor|patch> --no-git-tag-version`.
4. Replace the `Unreleased` placeholder with a concise release entry, keeping user-visible changes and security fixes clear.
5. Open a release pull request and have the results reviewed.
6. After merge, create an annotated Git tag named `v<version>` (for example, `v0.5.0`) and publish the release notes.
7. Verify the tag, package metadata, and generated build from a clean checkout.

Versioning policy:

- **PATCH**: backward-compatible bug fixes, documentation, and internal maintenance.
- **MINOR**: backward-compatible CLI features or behavior additions.
- **MAJOR**: breaking CLI, configuration, or supported-runtime changes.

Because pi-launch is currently private on npm, publishing is not implied by tagging. If distribution is enabled later, document the package-publishing command and required release permissions in this file before the first publish.
