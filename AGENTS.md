# Project workflow

## Plane issue first

- Before adding a feature or changing existing product behavior, create a Plane issue or identify the existing issue that covers the work.
- This applies to features, bug fixes, UI/UX changes, API or database changes, configuration changes, and behavior-affecting refactors.
- Write the objective, scope, acceptance criteria, priority, and validation plan in the issue before editing code.
- Move the issue to `In Progress` when implementation starts. Keep implementation, tests, and review tied to that issue.
- Reference the Plane issue ID in commits and pull requests when practical.
- Move the issue to `Done` only after the relevant tests, build, and manual checks pass. Record validation results and any remaining limitations in the issue.
- Reuse an existing issue when it already covers the requested work; do not create duplicates.
- Never place credentials, tokens, private customer data, or other secrets in Plane issues.
