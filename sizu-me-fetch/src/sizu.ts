export const API_URL_PREFIX = 'https://sizu.me';
export const ARTICLE_URL_PREFIX = 'https://sizu.me/kuropen/posts/';
export const MAX_ARTICLES = 5;
export const KV_KEY = 'recent_posts';
export const REQUIRED_VISIBILITY = 'ANYONE';

export interface Env {
	SIZU_ME_API_KEY: string;
	SIZU_ME_POSTS: KVNamespace;
}

export interface SizuPost {
	slug: string;
	title: string;
	visibility: string;
	createdAt: string;
	updatedAt?: string;
}

export interface StoredArticle {
	url: string;
	title: string;
	createdAt: string;
}

export function buildPostsApiUrl(baseUrl = API_URL_PREFIX): URL {
	const url = new URL('/api/v1/posts', baseUrl);
	url.searchParams.set('visibility', REQUIRED_VISIBILITY);
	url.searchParams.set('sort', 'created');
	url.searchParams.set('direction', 'desc');
	url.searchParams.set('perPage', String(MAX_ARTICLES));
	url.searchParams.set('page', '1');
	return url;
}

function isPublicPost(value: unknown): value is SizuPost {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const candidate = value as Record<string, unknown>;
	return (
		candidate.visibility === REQUIRED_VISIBILITY &&
		typeof candidate.slug === 'string' &&
		candidate.slug.trim().length > 0 &&
		typeof candidate.title === 'string' &&
		typeof candidate.createdAt === 'string' &&
		candidate.createdAt.trim().length > 0
	);
}

export function extractPublicArticles(posts: unknown[]): StoredArticle[] {
	return posts
		.filter(isPublicPost)
		.slice(0, MAX_ARTICLES)
		.map((post) => ({
			url: `${ARTICLE_URL_PREFIX}${encodeURIComponent(post.slug)}`,
			title: post.title,
			createdAt: post.createdAt,
		}));
}

export async function syncRecentArticles(
	env: Env,
	fetcher: typeof fetch = fetch,
): Promise<StoredArticle[]> {
	const apiKey = env.SIZU_ME_API_KEY?.trim();
	if (!apiKey) {
		throw new Error('Missing SIZU_ME_API_KEY environment variable');
	}

	const url = buildPostsApiUrl();
	const response = await fetcher(url, {
		method: 'GET',
		headers: {
			Authorization: `Bearer ${apiKey}`,
			Accept: 'application/json',
		},
	});

	if (!response.ok) {
		const detail = (await response.text().catch(() => '')).slice(0, 200);
		throw new Error(
			`Sizu.me API request failed (${response.status} ${response.statusText})${detail ? `: ${detail}` : ''}`,
		);
	}

	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		throw new Error('Sizu.me API returned invalid JSON');
	}

	if (
		typeof payload !== 'object' ||
		payload === null ||
		!Array.isArray((payload as { posts?: unknown }).posts)
	) {
		throw new Error('Unexpected Sizu.me API response: missing posts array');
	}

	const articles = extractPublicArticles((payload as { posts: unknown[] }).posts);

	await env.SIZU_ME_POSTS.put(KV_KEY, JSON.stringify(articles), {
		metadata: { updatedAt: new Date().toISOString() },
	});

	return articles;
}
