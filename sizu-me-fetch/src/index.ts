import { syncRecentArticles, type Env } from './sizu';

const worker: ExportedHandler<Env> = {
	async scheduled(_controller, env, _ctx) {
		await syncRecentArticles(env);
	},
};

export default worker;
