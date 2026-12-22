// claude.ai keeps changing its layout, and every change used to mean the counter
// or the usage row silently vanishing until someone noticed and shipped a fix.
// The safety net: a part with something to say that goes unpainted for a few
// ticks is floated over the page as a pill, and tries its real place again later.
const { load, loadWith, section, t, report } = require('./harness');
// The title selector as shipped, so a reorder of it does not break these.
const TITLE = load('src/content/constants.js').ClaudeCounter.DOM.CHAT_MENU_TRIGGER;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function make() {
	const observers = [];
	const ctx = loadWith({
		setup: (x) => { x.MutationObserver = class { constructor(cb) { observers.push(cb); } observe() {} disconnect() {} }; }
	}, 'src/content/constants.js', 'src/content/ui.js');
	const CC = ctx.ClaudeCounter;
	const ui = new CC.ui.CounterUI();
	ui.initialize();
	ui.setConversationMetrics({ totalTokens: 42, cachedUntil: Date.now() + 180000 });
	return { ctx, CC, ui, observers };
}
const unpaint = (el) => { el.getClientRects = () => []; };
const paint = (el) => { el.getClientRects = () => [{ width: 100 }]; };
const ticks = (ui, n) => { for (let i = 0; i < n; i++) ui.tick(); };

(async () => {
section('out of messages, the row goes under the notice that replaced the composer');
{
	const { ctx, ui, observers } = make();
	const foot = ctx.document.createElement('div');
	const panel = ctx.document.createElement('div');
	const after = ctx.document.createElement('div');
	foot.append(panel, after);
	ctx.document.querySelector = (sel) => (sel === '[data-testid="free-limit-panel"]' ? panel : null);
	ui.usageLine.classList.add('cc-floating');
	ui.attachUsageLine();
	t('right after the notice, not inside it', foot.children[1] === ui.usageLine && panel.children.length === 0);
	t('and no longer floating', !ui.usageLine.classList.contains('cc-floating'));
	t('reported as its own layout', ctx.ClaudeCounter.uiVariant === 'limit');

	// The limit resets and the composer comes back. The row is outside it, so
	// nothing removes it from the page; the observer has to move it home.
	const card = ctx.document.createElement('div');
	card.hasAttribute = (k) => k === 'data-cds';
	const input = ctx.document.createElement('div');
	input.closest = () => card;
	card.appendChild(input);
	ctx.document.querySelector = (sel) => (sel === '[data-testid="chat-input"]' ? input : null);
	ctx.window.getComputedStyle = () => ({ paddingLeft: '0px', paddingRight: '0px' });
	observers.forEach((cb) => cb([]));
	t('the composer back: the row goes back into it', card.children.includes(ui.usageLine) && !foot.children.includes(ui.usageLine));
	t('  and is no longer reported as beside the notice', ctx.ClaudeCounter.uiVariant === 'cds');
}

section('a composer whose painted box is inside the named wrapper');
{
	// Seen 2026-12-22: [data-cds="ChatComposer"] is a bare <fieldset> holding the box
	// and, below it, the model picker. The row belongs in the box.
	const { ctx, ui } = make();
	const [wrapper, box, input, chin] = ['fieldset', 'div', 'div', 'div'].map((tag) => ctx.document.createElement(tag));
	wrapper.setAttribute('data-cds', 'ChatComposer');
	wrapper.append(box, chin);
	box.append(input);
	input.closest = () => wrapper;
	ctx.document.querySelector = (sel) => (sel === ctx.ClaudeCounter.DOM.CHAT_INPUT ? input : null);
	ctx.window.getComputedStyle = (el) => ({ display: 'block', borderRadius: el === box ? '14px' : '0px', backgroundColor: el === box ? 'rgb(48, 48, 48)' : 'rgba(0, 0, 0, 0)' });
	ui.attachUsageLine();
	t('the row is the last thing in the box', box.children[1] === ui.usageLine && !wrapper.children.includes(ui.usageLine));
	t('still reported as the design-system tier', ctx.ClaudeCounter.uiVariant === 'cds');
}

section('a part nobody can see is floated, after a few ticks');
{
	const { ctx, ui } = make();
	unpaint(ui.headerContainer);
	ticks(ui, 2);
	t('two ticks is a re-render, not a failure', !ui.headerContainer.classList.contains('cc-floating'));
	ticks(ui, 1);
	t('the third floats it', ui.headerContainer.classList.contains('cc-floating'));
	t('lifted out to the page itself', ctx.document.body.children.includes(ui.headerContainer));
	t('and reported', ui.headerTier === 'floating' && ui.getDiagnostics().floating.join() === 'header');
}

section('a part that comes back resets the count');
{
	const { ui } = make();
	unpaint(ui.headerContainer);
	ticks(ui, 2);
	paint(ui.headerContainer);
	ticks(ui, 1);
	unpaint(ui.headerContainer);
	ticks(ui, 2);
	t('seen once in between: not floated', !ui.headerContainer.classList.contains('cc-floating'));
}

section('never floats on a guess, or with nothing to show');
{
	const { ui } = make();
	ticks(ui, 10);
	t('no layout to ask: left alone', !ui.headerContainer.classList.contains('cc-floating'));

	const e = make();
	e.ui.headerContainer.replaceChildren();
	unpaint(e.ui.headerContainer);
	ticks(e.ui, 10);
	t('an empty header is not floated', !e.ui.headerContainer.classList.contains('cc-floating'));

	const u = make();
	unpaint(u.ui.usageLine);
	ticks(u.ui, 10);
	t('a usage row with no data (hidden) is not floated', !u.ui.usageLine.classList.contains('cc-floating'));
}

section('the usage row floats too, without the composer\'s insets');
{
	const { ui } = make();
	ui.setUsage({ five_hour: { utilization: 20, resets_at: new Date(Date.now() + 3e6).toISOString() }, seven_day: null });
	ui.usageLine.style.paddingInline = '24px';
	ui.usageLine.style.marginBottom = '6px';
	unpaint(ui.usageLine);
	ticks(ui, 3);
	t('floats', ui.usageLine.classList.contains('cc-floating'));
	t('inline insets cleared', ui.usageLine.style.paddingInline === '' && ui.usageLine.style.marginBottom === '');
	t('reported', ui.getDiagnostics().floating.includes('usage'));
}

section('only where there is a chat: not over sign-in, settings and the rest');
{
	// Seen on /oauth/authorize: no composer there because it is not a chat, and the
	// usage pill floated over the page.
	const { ctx, ui } = make();
	ui.setUsage({ five_hour: { utilization: 2, resets_at: new Date(Date.now() + 3600e3).toISOString() } });
	ctx.window.location.pathname = '/oauth/authorize';
	unpaint(ui.usageLine);
	ticks(ui, 5);
	t('not floated on a page with no chat', !ui.usageLine.classList.contains('cc-floating') && !ctx.document.body.children.includes(ui.usageLine));

	ctx.window.location.pathname = '/desktop/connected/chat/00000000-0000-4000-8000-000000000000';
	ticks(ui, 5);
	t('nor on the desktop sign-in page that carries a chat id', !ui.usageLine.classList.contains('cc-floating') && ctx.ClaudeCounter.conversationId() === null);

	ctx.window.location.pathname = '/chat/00000000-0000-4000-8000-000000000000';
	ticks(ui, 3);
	t('floated on a chat that left it no place', ui.usageLine.classList.contains('cc-floating'));
	ctx.window.location.pathname = '/settings/profile';
	ticks(ui, 1);
	t('taken away again on leaving for a page that is not one', !ui.usageLine.classList.contains('cc-floating') && !ctx.document.body.children.includes(ui.usageLine));

	ctx.window.location.pathname = '/new';
	ctx.document.querySelector = (sel) => (sel === ctx.ClaudeCounter.DOM.CHAT_INPUT ? ctx.document.createElement('div') : null);
	ticks(ui, 3);
	t('a page with a composer counts as a chat whatever its path', ui.usageLine.classList.contains('cc-floating'));
}

section('it goes home when its real place is back');
{
	const { ctx, ui, observers } = make();
	unpaint(ui.headerContainer);
	ticks(ui, 3);
	t('floating', ui.headerContainer.classList.contains('cc-floating'));

	const title = ctx.document.createElement('div');
	title.after = (n) => { title.sibling = n; };
	ctx.document.querySelector = (sel) => (sel === TITLE ? title : null);

	ui.floatRetryAt.header = Date.now() + 60000;
	observers.forEach((cb) => cb());
	await sleep(10);
	t('not before its retry time (no flicker)', ui.headerContainer.classList.contains('cc-floating'));

	ui.floatRetryAt.header = 0;
	observers.forEach((cb) => cb());
	await sleep(10);
	t('after it: re-attached to the page\'s own markup', title.sibling === ui.headerContainer);
	t('and no longer floating', !ui.headerContainer.classList.contains('cc-floating'));
}


process.exit(report('always-shown') ? 1 : 0);
})();
