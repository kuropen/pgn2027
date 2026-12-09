import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import {
	API_URL_PREFIX,
	ARTICLE_URL_PREFIX,
	KV_KEY,
	MAX_ARTICLES,
	buildPostsApiUrl,
	extractPublicArticles,
	syncRecentArticles,
} from '../src/sizu.ts';

function createMemoryKV() {
	const store = new Map();
	return {
		store,
		async put(key, value, options) {
			store.set(key, { value, options });
		},
		async get(key, type) {
			const entry = store.get(key);
			if (!entry) return null;
			return type === 'json' ? JSON.parse(entry.value) : entry.value;
		},
	};
}

test('buildPostsApiUrl builds the expected sizu.me posts endpoint URL', () => {
	const url = buildPostsApiUrl();
	assert.equal(url.origin, API_URL_PREFIX);
	assert.equal(url.pathname, '/api/v1/posts');
	assert.equal(url.searchParams.get('visibility'), 'ANYONE');
	assert.equal(url.searchParams.get('sort'), 'created');
	assert.equal(url.searchParams.get('direction'), 'desc');
	assert.equal(url.searchParams.get('perPage'), String(MAX_ARTICLES));
	assert.equal(url.searchParams.get('page'), '1');
});

test('extractPublicArticles filters to ANYONE visibility, maps fields, and limits to 5', () => {
	const posts = [
		{ slug: 'p1', title: 'First', visibility: 'ANYONE', createdAt: '2026-12-10T05:00:00.000Z', updatedAt: '2026-12-10T06:00:00.000Z', tags: ['a'] },
		{ slug: 'secret', title: 'Private', visibility: 'MYSELF', createdAt: '2026-12-10T04:00:00.000Z' },
		{ slug: 'unlisted', title: 'Unlisted', visibility: 'URL_ONLY', createdAt: '2026-12-10T03:00:00.000Z' },
		{ slug: 'p2', title: '', visibility: 'ANYONE', createdAt: '2026-12-10T02:00:00.000Z' },
		{ slug: 'p3', title: 'Third', visibility: 'ANYONE', createdAt: '2026-12-10T01:00:00.000Z' },
		{ slug: 'p4', title: 'Fourth', visibility: 'ANYONE', createdAt: '2026-12-09T23:00:00.000Z' },
		{ slug: 'p5', title: 'Fifth', visibility: 'ANYONE', createdAt: '2026-12-09T22:00:00.000Z' },
		{ slug: 'p6', title: 'Sixth', visibility: 'ANYONE', createdAt: '2026-12-09T21:00:00.000Z' },
		{ slug: '', title: 'Bad slug', visibility: 'ANYONE', createdAt: '2026-12-09T20:00:00.000Z' },
		null,
	];

	const articles = extractPublicArticles(posts);
	assert.deepEqual(articles, [
		{ url: `${ARTICLE_URL_PREFIX}p1`, title: 'First', createdAt: '2026-12-10T05:00:00.000Z' },
		{ url: `${ARTICLE_URL_PREFIX}p2`, title: '', createdAt: '2026-12-10T02:00:00.000Z' },
		{ url: `${ARTICLE_URL_PREFIX}p3`, title: 'Third', createdAt: '2026-12-10T01:00:00.000Z' },
		{ url: `${ARTICLE_URL_PREFIX}p4`, title: 'Fourth', createdAt: '2026-12-09T23:00:00.000Z' },
		{ url: `${ARTICLE_URL_PREFIX}p5`, title: 'Fifth', createdAt: '2026-12-09T22:00:00.000Z' },
	]);
});

test('syncRecentArticles sends Bearer auth and stores 5 public articles in KV', async () => {
	const kv = createMemoryKV();
	let capturedRequest;
	const fetcher = async (input, init) => {
		capturedRequest = { url: input.toString(), init };
		return Response.json({
			posts: [
				{ slug: '2n0ag76', title: 'Hello, world!', visibility: 'ANYONE', createdAt: '2026-12-10T01:00:00.000Z' },
				{ slug: 'private1', title: 'Secret note', visibility: 'MYSELF', createdAt: '2026-12-10T00:00:00.000Z' },
				{ slug: 'abc1234', title: 'Second post', visibility: 'ANYONE', createdAt: '2026-12-09T12:00:00.000Z' },
			],
		});
	};

	const result = await syncRecentArticles(
		{ SIZU_ME_API_KEY: 'test-api-key', SIZU_ME_POSTS: kv },
		fetcher,
	);

	assert.equal(
		capturedRequest.url,
		'https://sizu.me/api/v1/posts?visibility=ANYONE&sort=created&direction=desc&perPage=5&page=1',
	);
	assert.equal(capturedRequest.init.method, 'GET');
	assert.equal(capturedRequest.init.headers.Authorization, 'Bearer test-api-key');
	assert.equal(capturedRequest.init.headers.Accept, 'application/json');

	const expected = [
		{ url: 'https://sizu.me/kuropen/posts/2n0ag76', title: 'Hello, world!', createdAt: '2026-12-10T01:00:00.000Z' },
		{ url: 'https://sizu.me/kuropen/posts/abc1234', title: 'Second post', createdAt: '2026-12-09T12:00:00.000Z' },
	];
	assert.deepEqual(result, expected);
	assert.deepEqual(await kv.get(KV_KEY, 'json'), expected);
	assert.ok(kv.store.get(KV_KEY).options?.metadata?.updatedAt);
});

test('syncRecentArticles fails closed on missing API key, HTTP error, or malformed response', async () => {
	const kv = createMemoryKV();
	await kv.put(KV_KEY, JSON.stringify([{ url: 'https://sizu.me/kuropen/posts/existing', title: 'Existing', createdAt: '2026-01-01T00:00:00.000Z' }]));

	let fetchCalled = false;
	await assert.rejects(
		syncRecentArticles({ SIZU_ME_API_KEY: '   ', SIZU_ME_POSTS: kv }, async () => {
			fetchCalled = true;
			return Response.json({ posts: [] });
		}),
		/Missing SIZU_ME_API_KEY/,
	);
	assert.equal(fetchCalled, false);

	await assert.rejects(
		syncRecentArticles(
			{ SIZU_ME_API_KEY: 'secret', SIZU_ME_POSTS: kv },
			async () => new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' }),
		),
		/401/,
	);

	await assert.rejects(
		syncRecentArticles(
			{ SIZU_ME_API_KEY: 'secret', SIZU_ME_POSTS: kv },
			async () => new Response('not json', { status: 200 }),
		),
		/invalid JSON/,
	);

	await assert.rejects(
		syncRecentArticles(
			{ SIZU_ME_API_KEY: 'secret', SIZU_ME_POSTS: kv },
			async () => Response.json({ data: [] }),
		),
		/missing posts array/,
	);

	// Existing KV value must remain untouched after failures
	const persisted = await kv.get(KV_KEY, 'json');
	assert.equal(persisted.length, 1);
	assert.equal(persisted[0].url, 'https://sizu.me/kuropen/posts/existing');
});

test('Workers runtime: scheduled cron trigger fetches API and writes to KV', async () => {
	const bundle = await build({
		entryPoints: ['src/index.ts'],
		bundle: true,
		write: false,
		format: 'esm',
		platform: 'neutral',
	});

	const originalFetchScript = bundle.outputFiles[0].text;
	// Wrap the worker to stub globalThis.fetch inside workerd so no external network is needed
	const testHarnessScript = `
		const mockResponses = [
			{
				posts: [
					{ slug: 'post-1', title: 'Post 1', visibility: 'ANYONE', createdAt: '2026-12-10T06:00:00.000Z' },
					{ slug: 'post-2', title: 'Post 2', visibility: 'ANYONE', createdAt: '2026-12-10T05:00:00.000Z' },
					{ slug: 'post-private', title: 'Private', visibility: 'MYSELF', createdAt: '2026-12-10T04:00:00.000Z' },
					{ slug: 'post-3', title: 'Post 3', visibility: 'ANYONE', createdAt: '2026-12-10T03:00:00.000Z' },
					{ slug: 'post-4', title: 'Post 4', visibility: 'ANYONE', createdAt: '2026-12-10T02:00:00.000Z' },
					{ slug: 'post-5', title: 'Post 5', visibility: 'ANYONE', createdAt: '2026-12-10T01:00:00.000Z' },
					{ slug: 'post-6', title: 'Post 6', visibility: 'ANYONE', createdAt: '2026-12-10T00:00:00.000Z' },
				],
			},
		];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === 'string' ? input : input.toString();
			if (url !== 'https://sizu.me/api/v1/posts?visibility=ANYONE&sort=created&direction=desc&perPage=5&page=1') {
				return new Response('Unexpected URL: ' + url, { status: 400 });
			}
			if (init?.headers?.Authorization !== 'Bearer runtime-secret-key') {
				return new Response('Unauthorized', { status: 401 });
			}
			return Response.json(mockResponses[0]);
		};
		${originalFetchScript}
	`;

	const mf = new Miniflare(
		convertV4MiniflareOptions({
			workers: [
				{
					name: 'sizu-me-fetch-test',
					modules: true,
					script: testHarnessScript,
					compatibilityDate: '2026-09-21',
					kvNamespaces: ['SIZU_ME_POSTS'],
					bindings: { SIZU_ME_API_KEY: 'runtime-secret-key' },
				},
			],
		}),
	);

	try {
		const worker = await mf.getWorker('sizu-me-fetch-test');
		const outcome = await worker.scheduled({ cron: '0 * * * *' });
		assert.equal(outcome.outcome, 'ok');

		const kv = await mf.getKVNamespace('SIZU_ME_POSTS');
		const { value, metadata } = await kv.getWithMetadata(KV_KEY, 'json');
		assert.deepEqual(value, [
			{ url: 'https://sizu.me/kuropen/posts/post-1', title: 'Post 1', createdAt: '2026-12-10T06:00:00.000Z' },
			{ url: 'https://sizu.me/kuropen/posts/post-2', title: 'Post 2', createdAt: '2026-12-10T05:00:00.000Z' },
			{ url: 'https://sizu.me/kuropen/posts/post-3', title: 'Post 3', createdAt: '2026-12-10T03:00:00.000Z' },
			{ url: 'https://sizu.me/kuropen/posts/post-4', title: 'Post 4', createdAt: '2026-12-10T02:00:00.000Z' },
			{ url: 'https://sizu.me/kuropen/posts/post-5', title: 'Post 5', createdAt: '2026-12-10T01:00:00.000Z' },
		]);
		assert.equal(typeof metadata?.updatedAt, 'string');
	} finally {
		await mf.dispose();
	}
});
