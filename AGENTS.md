# podunk

Read [the roadmap](ROADMAP.md), [architecture](ARCHITECTURE.md),
[conformance report](CONFORMANCE.md) and [development guide](docs/development.md).
Check the current implementation and run the relevant tests before choosing
the next increment.

- Keep protocol logic in Cinch. Check idioms against `.work/cinch/packages/stdlib`
  and compile examples with the pinned compiler. Use established crypto libraries.
- Follow upstream's `.work/cinch/design/coding-style.md`. If podunk's code or the
  Style section of [CINCH.md](CINCH.md) differs from it, change podunk.
- Keep tools/cinch-revision at the head of upstream's `main`. See
  [updating Cinch](docs/development.md#update-cinch).
- Start with the specification and upstream tests. Preserve fixtures and
  assertions. Document discrepancies and keep failures visible.
- Use `mise exec --` for project commands. Write tests in Cinch, in src/offline
  or src/live, and use Node only to run the official libraries. Run
  `mise run check`, `mise run test` and, for server changes, `mise run test:integration`.
- Use disposable local accounts. Get explicit approval before live network tests.
  Never commit credentials.
- Regenerate conformance results with `mise run conformance`. Update the roadmap
  and record significant compiler findings in [CINCH.md](CINCH.md).
- File a possible Cinch or AT Protocol bug as an issue in this repository,
  labelled `possible upstream bug`. Once it's confirmed, draft a public issue or
  pull request for upstream and show Ben the text before you post it. If a bug is
  obviously security critical, file nothing and tell him privately.
- Commit small increments locally with scoped subjects. Leave pushing to Ben.
