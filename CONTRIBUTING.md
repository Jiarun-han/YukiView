# Contributing

Start from [local setup](docs/setup.md). Create a topic branch and describe a reproducible failure, expected behavior and verification in your pull request. Never attach a statement, screenshot from a real account, model transcript or database backup.

## Review development

The next iteration has a [product and delivery plan](docs/review/product.md), [decision design](docs/review/decision.md), [behavior definitions](docs/review/profile.md) and [acceptance matrix](docs/review/evaluation.md) in Chinese. These describe proposed work. [Current review behavior](docs/reviews.md) is documented separately.

Use the applicable case IDs when reporting changes. Test against isolated records with external providers disabled. Record simulated dispatches separately from real calls. Offline checks must make zero external requests. A stored reply can test the checker and presentation. Evaluating a new model reply requires separate authorization and evidence.

## Verify the change

Use the disposable `yukiview_test` database with a non-superuser owner. Set `APP_ENV=test`, `PGDATABASE=yukiview_test` and `YUKIVIEW_TEST_SCHEMA=public`. The test runner creates a temporary schema and drops it on exit. Keep development and test credentials separate. The [workflow](.github/workflows/ci.yml) lists the exact commands.

- In `backend` run Ruff, mypy, migration checks, `python -m app.cli contract check` and pytest in the project environment.
- After an API change, run `python -m app.cli contract export` in `backend` and `npm run generate` in `contracts`. Review both snapshots.
- In `web` run `pnpm lint`, `pnpm exec vitest run` and `pnpm build`. Install Chromium with `pnpm exec playwright install chromium`, then run `python -m tests.browser` in the backend environment.
- Stage specific files. Run `git diff --cached --check` and `python tools/check_public.py`. Inspect the diff, including binary previews. The index check cannot determine what a screenshot depicts.

The application must start with an empty database. Keep tests isolated. Do not add seed files, real records or sample trading histories.

Documentation images are pinned by SHA-256 in `tools/check_public.py`. Review each new screenshot for personal data and make sure it visibly identifies its synthetic source before updating the matching digest. Never capture the development ledger for publication.
