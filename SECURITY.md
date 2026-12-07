# Security policy

Pharmasoins is a small, independently maintained project. This policy covers the code in this
repository, not a participating pharmacy's own systems or clinical practice.

## Reporting a vulnerability

Report privately to the repository owner, who is also the project's privacy contact:

- GitHub private vulnerability reporting (repository **Security** tab → **Report a vulnerability**), or
- `info@pharmasoins.ca` with a short description and reproduction steps.

Do not open a public issue for a suspected vulnerability. Do not send secrets, credentials, patient
records, health information or personal data in an issue report, a pull request or an email. Use
synthetic values when demonstrating a problem.

There is no bug bounty and no guaranteed response or fix deadline. Reports are reviewed on a
best-effort basis; a fix, disclosure timeline and affected-version statement will be decided when the
report is understood. Passing tests or a merged fix is not a security certification of the project or
of any deployment.

## Scope notes

- The public site and relay are nonclinical infrastructure. Clinical production is disabled in the
  current code: there is no authorized real-patient service to test against.
- A relay cannot read an encrypted envelope by design, but a compromised relay or hosting provider can
  observe metadata and may be able to influence delivered code. Do not assume cryptographic
  impossibility of access.
- This repository's tests never contact an external AI provider and never use real patient data.
