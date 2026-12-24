# Security Policy

## Reporting a vulnerability

Please do **not** report security vulnerabilities in a public issue, pull request, or discussion.

Use GitHub's private vulnerability reporting for this repository: open the repository's **Security** tab and choose **Report a vulnerability** (Security advisories). Include:

- a short description and impact;
- affected versions or commit identifiers;
- reproducible steps or a minimal proof of concept;
- any proposed mitigation; and
- whether the report may be shared with other maintainers.

If private reporting is unavailable, contact the project maintainers through the repository owner account and request a private channel. Do not attach secrets or real user data. We will acknowledge a report when practical, investigate it, and coordinate disclosure and a fix with the reporter.

## Trust boundaries

pi-launch is a launcher, not a sandbox. It executes Pi and any extensions, skills, prompt templates, and packages selected or discovered by Pi with the permissions of the current user. Those resources may read or modify files, access the network, start processes, and use credentials available to that user.

In particular:

- Selecting an extension or package is an instruction to execute code supplied by that resource.
- `pi-launch` forwards normal Pi arguments and relies on Pi's project-trust and configuration behavior.
- Profiles and local configuration can select executable resources; treat them as code and review their provenance.
- Filtering resources for one launch does not undo side effects from code that has already run.
- Do not run untrusted extensions or packages in an account or working directory containing sensitive data.

The project does not promise isolation from Pi, its extensions, or user-installed packages. Keep Pi, Node.js, and installed packages updated and use least-privilege accounts where possible.

## Supported versions

Security fixes target the latest version on the default branch. Older versions may not receive fixes; upgrade before reporting whether an issue remains reproducible.
