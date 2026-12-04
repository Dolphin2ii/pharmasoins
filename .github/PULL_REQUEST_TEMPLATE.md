## Summary

- What does this change do?
- Linked issue(s): `#...`

## Open-Source & Patient Privacy Checklist

- [ ] **Zero central PII:** Does not store unencrypted patient identifiers, clinical files, or private media on central PharmaSoins servers / D1.
- [ ] **Local-first & forkable:** Works on a local pharmacy computer / self-hosted fork with zero paid vendor lock-in.
- [ ] **Public context graph safety (if MCP/graph-related):** Queries/outputs contain zero patient data and preserve official citations + verification labels.
- [ ] **Third-party rights:** No copyrighted external documents copied into code/data without explicit license compatibility.
- [ ] **Checks passed:** `npm run check`, `git diff --check`, and relevant `node --test` suites passed locally.
