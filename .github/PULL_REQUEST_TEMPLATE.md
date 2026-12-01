## Summary

- What does this change do and why?

## Verification

- [ ] `npx tsc --noEmit` passes
- [ ] `npm run lint` passes
- [ ] Offline unit tests pass across timezones (`TZ=UTC`, `TZ=America/New_York`, and `TZ=Pacific/Kiritimati`)
- [ ] `npm run desktop:test`, `npm run build`, and `node --test tests/rendered-html.test.mjs` pass
- [ ] `npm run desktop:build` succeeds
- [ ] All test fixtures and screenshots contain strictly fictional/sanitized data (zero personal manuscript titles, IDs, emails, or local paths)

## Compliance

- [ ] I have read [CONTRIBUTING.md](https://github.com/Kiasius/imperial-submissions-officer/blob/main/CONTRIBUTING.md) and agree to the repository's licensing terms ([LICENSE](https://github.com/Kiasius/imperial-submissions-officer/blob/main/LICENSE)).
