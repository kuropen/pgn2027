import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
	MalformedSizuMePostsError,
	SIZU_ME_POSTS_CACHE_CONTROL,
	SIZU_ME_POSTS_KV_KEY,
	getSizuMePostsResponse,
	parseStoredPosts,
} from '../src/server/sizu-me-posts.ts';

function createMemoryKV(entry = null) {
	return {
		async getWithMetadata(key, type) {
			assert.equal(key, SIZU_ME_POSTS_KV_KEY);
			assert.equal(type, 'text');
			if (!entry) {
				return { value: null, metadata: null, cacheStatus: null };
			}
			return { value: entry.value, metadata: entry.metadata ?? null, cacheStatus: null };
		},
	};
}

test('parseStoredPosts validates items, strips extra fields, and rejects malformed payloads', () => {
	const raw = JSON.stringify([
		{
			url: 'https://sizu.me/kuropen/posts/abc123',
			title: 'First Post',
			createdAt: '2026-12-10T01:00:00.000Z',
			extraField: 'ignored',
		},
		{
			url: 'https://sizu.me/kuropen/posts/untitled',
			title: '',
			createdAt: '2026-12-10T00:00:00.000Z',
		},
		{
			url: 'https://evil.example/kuropen/posts/bad',
			title: 'Wrong Origin',
			createdAt: '2026-12-09T00:00:00.000Z',
		},
		{
			url: 'javascript:alert(1)',
			title: 'Bad Scheme',
			createdAt: '2026-12-09T00:00:00.000Z',
		},
		{
			url: 'https://sizu.me/kuropen/posts/no-date',
			title: 'Missing Date',
			createdAt: '   ',
		},
		null,
	]);

	assert.deepEqual(parseStoredPosts(raw), [
		{
			url: 'https://sizu.me/kuropen/posts/abc123',
			title: 'First Post',
			createdAt: '2026-12-10T01:00:00.000Z',
		},
		{
			url: 'https://sizu.me/kuropen/posts/untitled',
			title: '',
			createdAt: '2026-12-10T00:00:00.000Z',
		},
	]);

	assert.throws(() => parseStoredPosts('not-json'), MalformedSizuMePostsError);
	assert.throws(() => parseStoredPosts(JSON.stringify({ posts: [] })), MalformedSizuMePostsError);
});

test('getSizuMePostsResponse handles populated, empty, missing-binding, malformed, and failing KV', async () => {
	const missingRes = await getSizuMePostsResponse(undefined);
	assert.equal(missingRes.status, 503);
	assert.equal(missingRes.headers.get('cache-control'), 'no-store');
	assert.deepEqual(await missingRes.json(), { error: 'SIZU_ME_POSTS KV binding is not configured' });

	const emptyRes = await getSizuMePostsResponse(createMemoryKV(null));
	assert.equal(emptyRes.status, 200);
	assert.equal(emptyRes.headers.get('cache-control'), 'no-store');
	assert.deepEqual(await emptyRes.json(), { posts: [], updatedAt: null });

	const storedPosts = [
		{
			url: 'https://sizu.me/kuropen/posts/2n0ag76',
			title: 'Hello, world!',
			createdAt: '2026-12-10T01:00:00.000Z',
		},
	];
	const okRes = await getSizuMePostsResponse(
		createMemoryKV({
			value: JSON.stringify(storedPosts),
			metadata: { updatedAt: '2026-12-10T02:00:00.000Z' },
		}),
	);
	assert.equal(okRes.status, 200);
	assert.equal(okRes.headers.get('cache-control'), SIZU_ME_POSTS_CACHE_CONTROL);
	assert.match(okRes.headers.get('content-type') ?? '', /^application\/json/);
	assert.deepEqual(await okRes.json(), {
		posts: storedPosts,
		updatedAt: '2026-12-10T02:00:00.000Z',
	});

	const noMetaRes = await getSizuMePostsResponse(
		createMemoryKV({ value: JSON.stringify(storedPosts), metadata: {} }),
	);
	assert.equal(noMetaRes.status, 200);
	assert.deepEqual(await noMetaRes.json(), { posts: storedPosts, updatedAt: null });

	const malformedRes = await getSizuMePostsResponse(createMemoryKV({ value: '{broken' }));
	assert.equal(malformedRes.status, 500);
	assert.equal(malformedRes.headers.get('cache-control'), 'no-store');

	const errorRes = await getSizuMePostsResponse({
		async getWithMetadata() {
			throw new Error('KV unavailable');
		},
	});
	assert.equal(errorRes.status, 503);
	assert.equal(errorRes.headers.get('cache-control'), 'no-store');
});

test('Workers runtime: serves recent_posts from SIZU_ME_POSTS KV namespace', async () => {
	const bundle = await build({
		stdin: {
			contents: `
				import { getSizuMePostsResponse } from './src/server/sizu-me-posts.ts';
				export default {
					async fetch(request, env) {
						const url = new URL(request.url);
						if (url.pathname === '/api/sizu-me-posts' && request.method === 'GET') {
							return getSizuMePostsResponse(env.SIZU_ME_POSTS);
						}
						return new Response('Not Found', { status: 404 });
					},
				};
			`,
			resolveDir: process.cwd(),
			loader: 'ts',
		},
		bundle: true,
		write: false,
		format: 'esm',
		platform: 'neutral',
	});

	const mf = new Miniflare(
		convertV4MiniflareOptions({
			workers: [
				{
					name: 'sizu-me-posts-api-test',
					modules: true,
					script: bundle.outputFiles[0].text,
					compatibilityDate: '2026-09-21',
					kvNamespaces: ['SIZU_ME_POSTS'],
				},
			],
		}),
	);

	try {
		const kv = await mf.getKVNamespace('SIZU_ME_POSTS');

		const emptyResponse = await mf.dispatchFetch('http://test/api/sizu-me-posts');
		assert.equal(emptyResponse.status, 200);
		assert.equal(emptyResponse.headers.get('cache-control'), 'no-store');
		assert.deepEqual(await emptyResponse.json(), { posts: [], updatedAt: null });

		const articles = [
			{
				url: 'https://sizu.me/kuropen/posts/post-1',
				title: 'Post 1',
				createdAt: '2026-12-10T06:00:00.000Z',
			},
			{
				url: 'https://sizu.me/kuropen/posts/post-2',
				title: 'Post 2',
				createdAt: '2026-12-10T05:00:00.000Z',
			},
		];
		const updatedAt = '2026-12-10T07:00:00.000Z';
		await kv.put(SIZU_ME_POSTS_KV_KEY, JSON.stringify(articles), {
			metadata: { updatedAt },
		});

		const response = await mf.dispatchFetch('http://test/api/sizu-me-posts');
		assert.equal(response.status, 200);
		assert.equal(response.headers.get('cache-control'), SIZU_ME_POSTS_CACHE_CONTROL);
		assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
		assert.deepEqual(await response.json(), { posts: articles, updatedAt });

		await kv.put(SIZU_ME_POSTS_KV_KEY, 'not-valid-json');
		const corruptedResponse = await mf.dispatchFetch('http://test/api/sizu-me-posts');
		assert.equal(corruptedResponse.status, 500);
		assert.equal(corruptedResponse.headers.get('cache-control'), 'no-store');
	} finally {
		await mf.dispose();
	}
});

async function loadSizuMePostsComponent() {
	const bundle = await build({
		entryPoints: ['src/components/concerns/SizuMePosts.tsx'],
		bundle: true,
		write: false,
		format: 'esm',
		jsx: 'automatic',
		plugins: [
			{
				name: 'resolve-react-and-svg',
				setup(pluginBuild) {
					pluginBuild.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, (args) => ({
						path: import.meta.resolve(args.path),
						external: true,
					}));
					pluginBuild.onResolve({ filter: /\.svg\?react$/ }, (args) => ({
						path: args.path,
						namespace: 'svg-stub',
					}));
					pluginBuild.onLoad({ filter: /.*/, namespace: 'svg-stub' }, () => ({
						contents: `
							import { jsx } from 'react/jsx-runtime';
							export default function SvgStub(props) {
								return jsx('svg', { ...props, 'data-icon': 'open-in-window' });
							}
						`,
						loader: 'js',
					}));
				},
			},
		],
	});
	const encoded = Buffer.from(bundle.outputFiles[0].text, 'utf8').toString('base64');
	return import(`data:text/javascript;base64,${encoded}`);
}

test('SizuMePosts React component formats dates, fetches API, and renders posts', async () => {
	const {
		SIZU_ME_POSTS_API_PATH,
		SizuMePosts,
		SizuMePostsList,
		fetchSizuMePosts,
		formatPostDate,
	} = await loadSizuMePostsComponent();

	assert.equal(formatPostDate('2026-12-10T16:00:00.000Z'), '2026/12/11');
	assert.equal(formatPostDate('not-a-date'), null);

	let captured;
	const controller = new AbortController();
	const samplePosts = [
		{
			url: 'https://sizu.me/kuropen/posts/abc123',
			title: 'テスト記事',
			createdAt: '2026-12-10T01:00:00.000Z',
		},
		{
			url: 'https://sizu.me/kuropen/posts/untitled',
			title: '',
			createdAt: '2026-12-10T16:00:00.000Z',
		},
	];
	const fetched = await fetchSizuMePosts(controller.signal, async (url, init) => {
		captured = { url, init };
		return Response.json({ posts: samplePosts, updatedAt: '2026-12-10T17:00:00.000Z' });
	});
	assert.equal(captured.url, SIZU_ME_POSTS_API_PATH);
	assert.equal(captured.init.method, 'GET');
	assert.equal(captured.init.headers.Accept, 'application/json');
	assert.equal(captured.init.signal, controller.signal);
	assert.deepEqual(fetched, { posts: samplePosts, updatedAt: '2026-12-10T17:00:00.000Z' });

	await assert.rejects(
		fetchSizuMePosts(undefined, async () => new Response('error', { status: 503 })),
		/503/,
	);
	await assert.rejects(
		fetchSizuMePosts(undefined, async () => Response.json({ invalid: true })),
		/Unexpected/,
	);

	const loadingMarkup = renderToStaticMarkup(React.createElement(SizuMePosts));
	assert.match(loadingMarkup, /記事を読み込み中\.\.\./);

	assert.equal(renderToStaticMarkup(React.createElement(SizuMePostsList, { posts: [] })), '');

	const listMarkup = renderToStaticMarkup(
		React.createElement(SizuMePostsList, { posts: samplePosts }),
	);
	assert.match(listMarkup, /href="https:\/\/sizu\.me\/kuropen\/posts\/abc123"/);
	assert.match(listMarkup, /rel="noopener noreferrer"/);
	assert.match(listMarkup, /テスト記事/);
	assert.match(listMarkup, /2026\/12\/10/);
	assert.match(listMarkup, /無題の記事/);
	assert.match(listMarkup, /2026\/12\/11/);
	assert.match(listMarkup, /data-icon="open-in-window"/);
});
