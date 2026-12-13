import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { getSizuMePostsResponse } from "../../server/sizu-me-posts";

export const prerender = false;

export const GET = (async () => {
	return getSizuMePostsResponse(env.SIZU_ME_POSTS);
}) satisfies APIRoute;
