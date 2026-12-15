# Contributing

Thanks for helping. This file covers how to work on Cronbird and what a change needs
before it is merged.

## Setup

Node.js 24 (see `.nvmrc`) and pnpm.

```sh
pnpm install
pnpm dev
```

## Before you open a pull request

```sh
pnpm check   # biome lint + format check, typecheck, vitest
pnpm --filter @cronbird/desktop e2e   # the end-to-end tests, against the built app
```

CI runs the same on macOS, Windows and Linux.

## Guidelines

- **Keep `packages/core` pure.** No Electron, no file system, no network. Logic that
  decides something (what is visible, whether an action may run) lives there with
  unit tests.
- **Test behaviour, especially the safety rules.** A change to approvals, tool
  classification or the gateway needs a test that would fail if the rule broke.
- **Nothing outward-facing without approval.** Do not add a path where the agent,
  a schedule or a template causes an outside effect without the user's click.
- **No data collection.** Do not add analytics, telemetry, crash reporting or any
  request to a server other than the integrations the user connected and the update
  check.
- **User-facing strings** go into `apps/desktop/src/renderer/src/i18n.ts`, in English
  and Turkish. A test checks that every locale has the same keys.
- **Screens follow [docs/design.md](docs/design.md).** Read it before you add or change one.
- **Big decisions get an ADR** in `docs/adr/` (copy the format of an existing one).

## Commits and pull requests

Use [Conventional Commits](https://www.conventionalcommits.org): `feat(core): ...`,
`fix(desktop): ...`, `docs: ...`. Keep one logical change per pull request and say
what you verified.

A user-visible change gets a line under "Unreleased" in [CHANGELOG.md](CHANGELOG.md).
Templates live in `packages/templates/templates/`; see
[docs/automations.md](docs/automations.md) for how to write one.

## Releases

Maintainers tag `vX.Y.Z`; the release workflow builds every platform into a draft
GitHub release. See [ADR 0007](docs/adr/0007-packaging-and-updates.md) and the
[launch checklist](docs/launch-checklist.md).

By contributing you agree that your work is licensed under Apache-2.0.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
