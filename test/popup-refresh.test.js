// The popup's refresh asks an open claude.ai tab before fetching for itself: claude.ai
// can answer the extension's own page with a 403 while the account is signed in, and
// the popup used to report that as "Sign in to claude.ai first".
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadWith, fakeStorage, section, t, report } = require('./harness');

const popupSrc = fs.readFileSync(path.join(__dirname, '..', 'src/popup/popup.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const win = (utilization) => ({ utilization, resets_at: new Date(Date.now() + 3600e3).toISOString() });

async function press({ tabs, answer, status = 403, stored }) {
	const store = fakeStorage(stored ? { 'cc:usageSnapshot': stored } : {});
	const els = {};
	const fetched = [];
	let limited = false;
	const ctx = loadWith({
		chrome: {
			storage: store.storage,
			permissions: { request: async () => true },
			tabs: { query: async () => tabs, sendMessage: async (id) => answer(id) }
		},
		setup: (x) => {
			x.document.getElementById = (id) => (els[id] = els[id] || Object.assign(x.document.createElement('div'), { value: '' }));
			x.document.querySelectorAll = () => [];
			x.fetch = async (url, options) => { fetched.push(url); limited = !!options?.signal; return { ok: status === 200, status, json: async () => ({ five_hour: win(9), seven_day: win(9) }) }; };
		}
	}, 'src/content/constants.js');
	vm.runInContext(popupSrc, ctx);
	await sleep(20);
	els.refresh.fire('click');
	await sleep(40);
	return { stamp: els.stamp.textContent, saved: store._store['cc:usageSnapshot'], fetched, limited };
}
const old = { updatedAt: 1, orgId: 'org-1', plan: 'TEAM', five_hour: win(5), seven_day: win(45), scoped: [{ label: 'Fable', ...win(3) }] };

(async () => {
section('an open tab answers');
{
	const raw = { five_hour: win(12), seven_day: win(50) };
	const r = await press({ tabs: [{ id: 1 }, { id: 2, active: true }], answer: (id) => { if (id === 2) throw new Error('no receiver'); return { orgId: 'org-1', plan: null, raw }; }, stored: old });
	t('a tab that does not answer is passed over', r.saved.five_hour.utilization === 12);
	t('claude.ai is not fetched from the popup', r.fetched.length === 0);
	t('the plan it could not name is kept', r.saved.plan === 'TEAM');
	t('stamped as current', r.saved.updatedAt > 1 && /^Last updated/.test(r.stamp));
}

section('a tab on another account');
{
	const r = await press({ tabs: [{ id: 1 }], answer: () => ({ orgId: 'org-2', plan: 'PRO', raw: { five_hour: win(12), seven_day: null } }), stored: old });
	t('none of the old account\'s figures are carried over', r.saved.orgId === 'org-2' && r.saved.plan === 'PRO' && r.saved.seven_day === null && !r.saved.scoped);
}

section('a sleeping tab is not waited for');
{
	const asked = [];
	await press({ tabs: [{ id: 1, frozen: true }, { id: 2, discarded: true }, { id: 3 }], answer: (id) => { asked.push(id); return null; }, stored: old });
	t('only the awake one is asked', asked.join() === '3', asked.join());
}

section('no tab to ask');
{
	const ok = await press({ tabs: [], status: 200, stored: old });
	t('the popup reads usage itself', ok.fetched.length === 1 && ok.saved.five_hour.utilization === 9);
	t('with a time limit, so the button cannot stay disabled', ok.limited);
	const no = await press({ tabs: [], stored: old });
	t('a refusal does not claim you are signed out', no.stamp === 'Open claude.ai, then refresh', no.stamp);
	t('and leaves the stored reading alone', no.saved.updatedAt === 1);
}

section('the page answers the popup');
{
	let listener;
	const store = fakeStorage();
	const ctx = loadWith({
		chrome: { storage: store.storage, runtime: { onMessage: { addListener: (fn) => { listener = fn; } } } },
		setup: (x) => { x.document.cookie = 'lastActiveOrg=org-1'; }
	}, 'src/content/constants.js', 'src/content/tokens.js', 'src/content/ui.js', 'src/content/bridge-client.js', 'src/content/main.js');
	const bridge = ctx.ClaudeCounter.bridge;
	bridge.requestUsage = async () => ({ five_hour: win(7) });
	bridge.requestOrgs = () => new Promise(() => {}); // a lookup that never settles must not hold up the reply
	const ask = () => new Promise((resolve) => { t('the reply is held open', listener({ type: 'cc:usage' }, {}, resolve) === true); });
	const got = await ask();
	t('with the org and the raw response', got.orgId === 'org-1' && got.raw.five_hour.utilization === 7);
	ctx.document.cookie = 'lastActiveOrg=org-2'; // switched in another tab
	const switched = await ask();
	t('after an org switch elsewhere, the current org and not the old plan', switched.orgId === 'org-2' && switched.plan === null);
	bridge.requestUsage = async () => { throw new Error('429'); };
	t('a failure answers null rather than hanging', (await ask()) === null);
	t('other messages are ignored', listener({ type: 'other' }, {}, () => {}) === undefined);
}

process.exit(report('popup-refresh') ? 1 : 0);
})();
