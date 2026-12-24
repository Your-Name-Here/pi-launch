# Contributing to pi-launch

Thank you for helping improve pi-launch. Please read this guide before opening a pull request.

## Development setup

Requirements:

- Node.js 20 or newer
- npm
- A local installation of [Pi](https://github.com/earendil-works/pi)

Clone the repository, install dependencies, and build:

```bash
npm install
npm run build
```

The TypeScript source is in `src/`; generated files in `dist/` are build output and are not committed. The companion extension lives in `extensions/pi-launch-companion/`.

## Tests and checks

Run the complete test suite before submitting a change:

```bash
npm test
```

For a type-only check:

```bash
npm run check
```

Tests use Node's built-in test runner. Add or update tests in `test/` for behavior changes. Interactive terminal behavior may also require manual verification in a real TTY.

## Making changes

- Keep changes focused and explain user-visible behavior in the pull request.
- Preserve pi-launch's fail-closed behavior when validating extensions, profiles, or configuration.
- Do not commit credentials, personal configuration, generated `dist/` output, or local `config.json`.
- Update `README.md` and `CHANGELOG.md` when user-facing behavior changes.
- Use clear, imperative commit messages where practical.

## Pull requests

1. Create a branch from `main`.
2. Make the smallest complete change that addresses the issue.
3. Run `npm test` and report the result.
4. Open a pull request using the repository template.
5. Explain compatibility, security, and documentation impact when relevant.

A maintainer may request tests, documentation, or changes to keep the public CLI behavior consistent. Please do not include secrets or sensitive session/configuration data in issues, logs, or pull requests.

## Reporting security issues

Please do not disclose suspected vulnerabilities in a public issue. Follow the private reporting instructions in [`SECURITY.md`](SECURITY.md).
