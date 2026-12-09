// Validates all committed community clinical protocol files and the RAMQ catalog.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateClinicalProtocol, validateRamqCodeCatalog } from '../clinical/shared/protocols.mjs';
import { validateClinicalGuideline } from '../clinical/shared/guidelines.mjs';
import { validateBillingSchedule } from '../clinical/shared/billing.mjs';
import { validateProfessionalActivities } from '../clinical/shared/activities.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Validate all protocol condition JSON files, clinical guidelines, and protocols/ramq-codes.json under root.
 */
export function validateAllProtocols({ root = ROOT } = {}) {
  const condDir = path.join(root, 'protocols', 'conditions');
  const guideDir = path.join(root, 'protocols', 'guidelines');
  const billingDir = path.join(root, 'protocols', 'billing');
  const activitiesDir = path.join(root, 'protocols', 'activities');
  const ramqPath = path.join(root, 'protocols', 'ramq-codes.json');
  const report = { ok: true, conditionFiles: 0, guidelineFiles: 0, billingSchedules: 0, activityDocs: 0, ramqCodes: 0, errors: [] };

  if (fs.existsSync(condDir)) {
    const files = fs.readdirSync(condDir).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      report.conditionFiles += 1;
      const full = path.join(condDir, file);
      try {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
        const res = validateClinicalProtocol(parsed);
        if (!res.ok) {
          report.ok = false;
          report.errors.push({ file: `protocols/conditions/${file}`, errors: res.errors });
        }
      } catch (err) {
        report.ok = false;
        report.errors.push({ file: `protocols/conditions/${file}`, errors: [err.message] });
      }
    }
  }

  if (fs.existsSync(guideDir)) {
    const files = fs.readdirSync(guideDir).filter((f) => f.endsWith('.json') && !f.endsWith('.template.json')).sort();
    for (const file of files) {
      report.guidelineFiles += 1;
      const full = path.join(guideDir, file);
      try {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
        const res = validateClinicalGuideline(parsed);
        if (!res.ok) {
          report.ok = false;
          report.errors.push({ file: `protocols/guidelines/${file}`, errors: res.errors });
        }
      } catch (err) {
        report.ok = false;
        report.errors.push({ file: `protocols/guidelines/${file}`, errors: [err.message] });
      }
    }
  }

  if (fs.existsSync(billingDir)) {
    const files = fs.readdirSync(billingDir).filter((f) => f.endsWith('.json') && !f.endsWith('.template.json')).sort();
    for (const file of files) {
      report.billingSchedules += 1;
      const full = path.join(billingDir, file);
      try {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
        const res = validateBillingSchedule(parsed);
        if (!res.ok) {
          report.ok = false;
          report.errors.push({ file: `protocols/billing/${file}`, errors: res.errors });
        }
      } catch (err) {
        report.ok = false;
        report.errors.push({ file: `protocols/billing/${file}`, errors: [err.message] });
      }
    }
  }

  if (fs.existsSync(activitiesDir)) {
    const files = fs.readdirSync(activitiesDir).filter((f) => f.endsWith('.json') && !f.endsWith('.template.json')).sort();
    for (const file of files) {
      report.activityDocs += 1;
      const full = path.join(activitiesDir, file);
      try {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
        const res = validateProfessionalActivities(parsed);
        if (!res.ok) {
          report.ok = false;
          report.errors.push({ file: `protocols/activities/${file}`, errors: res.errors });
        }
      } catch (err) {
        report.ok = false;
        report.errors.push({ file: `protocols/activities/${file}`, errors: [err.message] });
      }
    }
  }

  if (fs.existsSync(ramqPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ramqPath, 'utf8'));
      const res = validateRamqCodeCatalog(parsed);
      report.ramqCodes = Array.isArray(parsed.codes) ? parsed.codes.length : 0;
      if (!res.ok) {
        report.ok = false;
        report.errors.push({ file: 'protocols/ramq-codes.json', errors: res.errors });
      }
    } catch (err) {
      report.ok = false;
      report.errors.push({ file: 'protocols/ramq-codes.json', errors: [err.message] });
    }
  } else {
    report.ok = false;
    report.errors.push({ file: 'protocols/ramq-codes.json', errors: ['Missing RAMQ catalog'] });
  }

  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = validateAllProtocols();
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exitCode = 1;
}
