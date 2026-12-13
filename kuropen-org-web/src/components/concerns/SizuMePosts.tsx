import { useEffect, useState } from "react";
import type { SizuMePost, SizuMePostsApiResponse } from "../../server/sizu-me-posts";
import OpenInWindow from "../../assets/icons/open-in-window.svg?react";

export const SIZU_ME_POSTS_API_PATH = "/api/sizu-me-posts";

const dateFormatter = new Intl.DateTimeFormat("ja-JP", {
	timeZone: "Asia/Tokyo",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

export function formatPostDate(isoDate: string): string | null {
	const parsed = new Date(isoDate);
	if (Number.isNaN(parsed.getTime())) {
		return null;
	}
	return dateFormatter.format(parsed);
}

export async function fetchSizuMePosts(
	signal?: AbortSignal,
	fetcher: typeof fetch = fetch,
): Promise<SizuMePostsApiResponse> {
	const response = await fetcher(SIZU_ME_POSTS_API_PATH, {
		method: "GET",
		headers: {
			Accept: "application/json",
		},
		signal,
	});
	if (!response.ok) {
		throw new Error(`Failed to fetch sizu.me posts (${response.status})`);
	}
	const payload = (await response.json()) as Partial<SizuMePostsApiResponse> | null;
	if (!payload || !Array.isArray(payload.posts)) {
		throw new Error("Unexpected sizu.me posts API response");
	}
	return {
		posts: payload.posts,
		updatedAt: typeof payload.updatedAt === "string" ? payload.updatedAt : null,
	};
}

export function SizuMePostsList({ posts }: { posts: SizuMePost[] }) {
	if (posts.length === 0) {
		return null;
	}

	return (
		<ul className="flex flex-col gap-2">
			{posts.map((post) => {
				const formattedDate = formatPostDate(post.createdAt);
				return (
					<li key={post.url}>
						<a
							href={post.url}
							target="_blank"
							rel="noopener noreferrer"
							className="p-2 border border-gray-500 rounded-xl flex gap-2 items-center hover:bg-blue-600 hover:text-gray-100"
						>
							<div className="grow min-w-0">
								<p className="wrap-break-word">{post.title || "無題の記事"}</p>
								{formattedDate ? (
									<time dateTime={post.createdAt} className="text-sm opacity-75">
										{formattedDate}
									</time>
								) : null}
							</div>
							<OpenInWindow role="presentation" className="shrink-0" />
						</a>
					</li>
				);
			})}
		</ul>
	);
}

type LoadState =
	| { status: "loading" }
	| { status: "loaded"; posts: SizuMePost[]; updatedAt: string | null }
	| { status: "error" };

export function SizuMePosts() {
	const [state, setState] = useState<LoadState>({ status: "loading" });

	useEffect(() => {
		const controller = new AbortController();
		fetchSizuMePosts(controller.signal)
			.then((data) => {
				if (!controller.signal.aborted) {
					setState({ status: "loaded", posts: data.posts, updatedAt: data.updatedAt });
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setState({ status: "error" });
				}
			});
		return () => controller.abort();
	}, []);

	if (state.status === "loading") {
		return (
			<p role="status" className="text-sm text-gray-600 dark:text-gray-400">
				記事を読み込み中...
			</p>
		);
	}

	if (state.status === "error") {
		return (
			<p role="status" className="text-sm text-red-600 dark:text-red-400">
				記事一覧の取得に失敗しました。
			</p>
		);
	}

	return <SizuMePostsList posts={state.posts} />;
}
