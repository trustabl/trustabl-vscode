// Resolve the newest analyzer release. Kept free of the vscode API so it can be
// unit tested.

export const RELEASE_REPO = 'trustabl/agent-reliability-analyzer';

// tagFromReleaseUrl extracts the release tag from a GitHub release URL such as
// https://github.com/<owner>/<repo>/releases/tag/v0.1.19 (the redirect target of
// /releases/latest). Returns null when the URL is not a release-tag URL.
export function tagFromReleaseUrl(url: string): string | null {
  const m = url.match(/\/releases\/tag\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

// resolveLatestTag returns the tag of the newest published release (for example
// "v0.1.19"). It reads the redirect GitHub serves at /releases/latest, which is
// not subject to the REST API rate limit, and falls back to the REST API. Both
// exclude pre-releases and drafts. Throws when neither yields a tag.
export async function resolveLatestTag(
  webBase = 'https://github.com',
  apiBase = 'https://api.github.com',
  repo = RELEASE_REPO,
): Promise<string> {
  const errors: string[] = [];
  try {
    const res = await fetch(`${webBase}/${repo}/releases/latest`, { method: 'HEAD', redirect: 'manual' });
    const location = res.headers.get('location');
    const tag = location ? tagFromReleaseUrl(location) : null;
    if (tag) return tag;
    errors.push(`no release redirect (status ${res.status})`);
  } catch (e) {
    errors.push((e as Error).message);
  }
  try {
    const res = await fetch(`${apiBase}/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const body = (await res.json()) as { tag_name?: unknown };
      if (typeof body.tag_name === 'string' && body.tag_name) return body.tag_name;
      errors.push('API response had no tag_name');
    } else {
      errors.push(`API status ${res.status}`);
    }
  } catch (e) {
    errors.push((e as Error).message);
  }
  throw new Error(`could not resolve the latest ${repo} release (${errors.join('; ')})`);
}
