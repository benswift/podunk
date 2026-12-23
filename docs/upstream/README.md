# Upstream reports

These are drafts of issues for [iand675/cinch](https://github.com/iand675/cinch/issues).
Nothing has been posted. Hold them until the review of our own Cinch code is
finished, in case it changes what we ask for.

| Draft | Title |
| --- | --- |
| [cinch-sha512.md](cinch-sha512.md) | Rust seed can't build programs that use SHA-512 or SHA-384 since 271be41f |
| [cinch-enum.md](cinch-enum.md) | Rust seed segfaults when a `case` matches on an enum chosen by another `case` |
| [cinch-nub.md](cinch-nub.md) | `nub` only removes repeats of the first element |

[CINCH.md](../../CINCH.md) records how each bug affects us.

## Before posting

1. Ask Ben. The issues go out under his GitHub account.
2. Check for a contribution policy and for an existing report. On
   23 December 2026 there was no policy or issue template, and none of the
   bugs had been reported.
3. Run each program at the current upstream `main`. The drafts name e5cec225.
   If a bug is fixed, drop the draft. If not, update the revision and the
   line numbers in the links.
4. Post each file without changes, using its title from the table.

   ```sh
   gh issue create -R iand675/cinch --title "TITLE" --body-file docs/upstream/cinch-sha512.md
   ```

5. Link the issue from CINCH.md, tick its item in the roadmap and delete the
   draft.

Keep each paragraph of a draft on one line. GitHub shows a line break inside
a paragraph of an issue as a line break. The drafts follow the form of other
outside reports in that tracker, including the last line about AI use. They
do not mention this project.
