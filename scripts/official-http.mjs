// Shared acquisition identity for every request to an allowlisted official source host.
// LégisQuébec's CloudFront edge answers 403 to a bare product token (`AI-PharmAgent/0.1`) but serves
// the same public document to an explicit `Mozilla/5.0 (compatible; …)` client, so the honest token
// is embedded in that form. The value must stay ASCII: undici writes header values as latin1 and a
// non-ASCII byte (for example `é` in `Québec`) makes the edge refuse the request. This is not a
// browser spoof and not a restriction bypass: a host that still refuses is reported and retried.
export const USER_AGENT = process.env.AIPHARM_USER_AGENT
  || 'Mozilla/5.0 (compatible; AI-PharmAgent/0.1; +https://aipharmagent.com; open-source Quebec pharmacy evidence collector)';

export const DOCUMENT_HEADERS = {
  'User-Agent': USER_AGENT,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'fr-CA,fr;q=0.9,en;q=0.8',
};
