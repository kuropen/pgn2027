export const SIZU_ME_POSTS_KV_KEY = 'recent_posts';
export const SIZU_ME_ORIGIN = 'https://sizu.me';
export const SIZU_ME_POSTS_CACHE_CONTROL = 'public, max-age=300, must-revalidate, stale-if-error=3600';

export interface SizuMePost {
	url: string;
	title: string;
	createdAt: string;
}

export interface SizuMePostsMetadata {
	updatedAt?: string;
}

export interface SizuMePostsApiResponse {
	posts: SizuMePost[];
	updatedAt: string | null;
}

export class MalformedSizuMePostsError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'MalformedSizuMePostsError';
	}
}

function isValidSizuMeUrl(value: unknown): value is string {
	if (typeof value !== 'string') {
		return false;
	}
	try {
		const parsed = new URL(value);
		return parsed.origin === SIZU_ME_ORIGIN && parsed.pathname.length > 1;
	} catch {
		return false;
	}
}

function isValidSizuMePost(value: unknown): value is SizuMePost {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const candidate = value as Record<string, unknown>;
	return (
		isValidSizuMeUrl(candidate.url) &&
		typeof candidate.title === 'string' &&
		typeof candidate.createdAt === 'string' &&
		candidate.createdAt.trim().length > 0
	);
}

export function parseStoredPosts(raw: string): SizuMePost[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new MalformedSizuMePostsError('Stored sizu.me posts value is not valid JSON');
	}

	if (!Array.isArray(parsed)) {
		throw new MalformedSizuMePostsError('Stored sizu.me posts value must be a JSON array');
	}

	return parsed.filter(isValidSizuMePost).map((post) => ({
		url: post.url,
		title: post.title,
		createdAt: post.createdAt,
	}));
}

export async function readSizuMePosts(
	kv: Pick<KVNamespace, 'getWithMetadata'>,
): Promise<{ found: boolean; data: SizuMePostsApiResponse }> {
	const { value, metadata } = await kv.getWithMetadata<SizuMePostsMetadata>(
		SIZU_ME_POSTS_KV_KEY,
		'text',
	);

	if (value === null) {
		return {
			found: false,
			data: { posts: [], updatedAt: null },
		};
	}

	const posts = parseStoredPosts(value);
	const updatedAt =
		typeof metadata?.updatedAt === 'string' && metadata.updatedAt.trim().length > 0
			? metadata.updatedAt
			: null;

	return {
		found: true,
		data: { posts, updatedAt },
	};
}

export async function getSizuMePostsResponse(
	kv: Pick<KVNamespace, 'getWithMetadata'> | undefined,
): Promise<Response> {
	if (!kv) {
		return Response.json(
			{ error: 'SIZU_ME_POSTS KV binding is not configured' },
			{
				status: 503,
				headers: {
					'cache-control': 'no-store',
				},
			},
		);
	}

	try {
		const { found, data } = await readSizuMePosts(kv);
		return Response.json(data, {
			status: 200,
			headers: {
				'cache-control': found ? SIZU_ME_POSTS_CACHE_CONTROL : 'no-store',
			},
		});
	} catch (error) {
		if (error instanceof MalformedSizuMePostsError) {
			return Response.json(
				{ error: 'Stored posts data is malformed' },
				{
					status: 500,
					headers: {
						'cache-control': 'no-store',
					},
				},
			);
		}
		return Response.json(
			{ error: 'Failed to load recent posts' },
			{
				status: 503,
				headers: {
					'cache-control': 'no-store',
				},
			},
		);
	}
}
