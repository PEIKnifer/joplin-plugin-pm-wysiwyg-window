import joplin from 'api';

const { readDragWheelMessage } = require('./webview/pointerPlace');

declare const __non_webpack_require__: (id: string) => any;

// 编辑器是单独的 webview，笔记列表上的滚轮进不了那一页。
// 插件跑在隐藏窗口里，要用 remote 到看得见的 Joplin 窗口上接滚轮。
// https://github.com/laurent22/joplin/blob/dev/packages/app-desktop/services/plugins/PluginRunner.ts
const INSTALL_SOURCE = `(function () {
	if (window.__wysiwygDragWheel) return true;
	window.__wysiwygDragWheel = true;
	window.__wysiwygWheelQueue = window.__wysiwygWheelQueue || [];
	var push = function (payload) {
		window.__wysiwygWheelQueue.push(payload);
	};
	var release = function () {
		if (!window.__wysiwygDragHold) return;
		window.__wysiwygDragHold = false;
		push({ up: true });
	};
	window.addEventListener('wheel', function (event) {
		if (!window.__wysiwygDragHold) return;
		if (event.ctrlKey || event.metaKey) return;
		if (!event.deltaY) return;
		event.preventDefault();
		event.stopPropagation();
		push({ deltaY: event.deltaY, deltaMode: event.deltaMode || 0 });
	}, { capture: true, passive: false });
	window.addEventListener('mouseup', function (event) {
		if (event.button !== 0) return;
		release();
	}, true);
	window.addEventListener('pointerup', function (event) {
		if (event.button !== 0) return;
		release();
	}, true);
	return true;
})()`;

const DRAIN_SOURCE = `(function () {
	var q = window.__wysiwygWheelQueue || [];
	window.__wysiwygWheelQueue = [];
	return q;
})()`;

let heldHandle: string | null = null;
let drainTimer: ReturnType<typeof setInterval> | null = null;
let draining = false;
const armed = new Set<number>();

function browserWindowApi(): any {
	try {
		const remote = __non_webpack_require__('@electron/remote');
		if (remote && remote.BrowserWindow && remote.BrowserWindow.getAllWindows) return remote.BrowserWindow;
	} catch (_error) {
		/* 这版 Joplin 没有把 remote 放进插件窗口 */
	}
	try {
		const electron = __non_webpack_require__('electron');
		if (electron && electron.BrowserWindow && electron.BrowserWindow.getAllWindows) return electron.BrowserWindow;
	} catch (_error) {
		/* 插件窗口拿不到 BrowserWindow */
	}
	return null;
}

function visibleWindows(): any[] {
	const api = browserWindowApi();
	if (!api) return [];
	let all: any[] = [];
	try {
		all = api.getAllWindows() || [];
	} catch (_error) {
		return [];
	}
	return all.filter((win) => {
		try {
			return Boolean(win && !win.isDestroyed() && win.isVisible() && win.webContents);
		} catch (_error) {
			return false;
		}
	});
}

function stopDrain() {
	if (!drainTimer) return;
	clearInterval(drainTimer);
	drainTimer = null;
}

function postToEditor(handle: string, message: any) {
	try {
		const result = joplin.views.editors.postMessage(handle, message) as Promise<void> | void;
		if (result && typeof (result as Promise<void>).catch === 'function') {
			void (result as Promise<void>).catch(() => undefined);
		}
	} catch (_error) {
		/* 编辑页已经关了 */
	}
}

function endHold() {
	const handle = heldHandle;
	if (!handle) return;
	heldHandle = null;
	stopDrain();
	void setHoldFlag(false);
	postToEditor(handle, { type: 'dragHoldEnd' });
}

async function ensureInstalled(win: any) {
	const contents = win.webContents;
	const id = Number(contents.id);
	if (armed.has(id)) return;
	if (typeof contents.executeJavaScript !== 'function') return;
	armed.add(id);
	if (typeof contents.once === 'function') contents.once('destroyed', () => armed.delete(id));
	try {
		await contents.executeJavaScript(INSTALL_SOURCE);
	} catch (_error) {
		armed.delete(id);
	}
	if (typeof win.on === 'function') {
		win.on('blur', () => {
			if (!heldHandle) return;
			const focused = visibleWindows().some((item) => {
				try { return item.isFocused(); } catch (_error) { return false; }
			});
			if (!focused) endHold();
		});
	}
}

async function setHoldFlag(down: boolean) {
	const source = down ? 'window.__wysiwygDragHold = true' : 'window.__wysiwygDragHold = false';
	const wins = visibleWindows();
	for (let i = 0; i < wins.length; i += 1) {
		const win = wins[i];
		try {
			if (win.isDestroyed()) continue;
			await ensureInstalled(win);
			await win.webContents.executeJavaScript(source);
		} catch (_error) {
			/* 这个窗口注不进监听时，编辑页里的滚轮仍然有效 */
		}
	}
}

async function drain() {
	if (draining || !heldHandle) return;
	draining = true;
	const handle = heldHandle;
	try {
		const wins = visibleWindows();
		for (let i = 0; i < wins.length; i += 1) {
			if (heldHandle !== handle) return;
			const win = wins[i];
			let batch: any[] = [];
			try {
				if (win.isDestroyed()) continue;
				const drained = await win.webContents.executeJavaScript(DRAIN_SOURCE);
				batch = Array.isArray(drained) ? drained : [];
			} catch (_error) {
				continue;
			}
			let pendingY = 0;
			let pendingMode = 0;
			let pending = false;
			const flush = () => {
				if (!pending || !pendingY || heldHandle !== handle) {
					pending = false;
					pendingY = 0;
					return;
				}
				postToEditor(handle, {
					type: 'dragWheel',
					deltaY: pendingY,
					deltaMode: pendingMode,
				});
				pending = false;
				pendingY = 0;
			};
			for (let j = 0; j < batch.length; j += 1) {
				const parsed = readDragWheelMessage(batch[j]);
				if (!parsed || heldHandle !== handle) continue;
				if (parsed.up) {
					flush();
					endHold();
					return;
				}
				if (!pending) {
					pending = true;
					pendingMode = parsed.deltaMode;
					pendingY = parsed.deltaY;
					continue;
				}
				if (parsed.deltaMode !== pendingMode) flush();
				pending = true;
				pendingMode = parsed.deltaMode;
				pendingY += parsed.deltaY;
			}
			flush();
		}
	} finally {
		draining = false;
	}
}

function startDrain() {
	if (drainTimer) return;
	drainTimer = setInterval(() => { void drain(); }, 16);
}

export async function prepareDragWheel(): Promise<void> {
	try {
		const wins = visibleWindows();
		for (let i = 0; i < wins.length; i += 1) await ensureInstalled(wins[i]);
	} catch (_error) {
		/* 窗口还没出来时，等按下再装 */
	}
}

export async function setEditorDragHold(handle: string, down: boolean): Promise<void> {
	try {
		if (down) {
			heldHandle = handle;
			await setHoldFlag(true);
			startDrain();
			return;
		}
		if (heldHandle && heldHandle !== handle) return;
		heldHandle = null;
		stopDrain();
		await setHoldFlag(false);
	} catch (_error) {
		/* 主窗口没有接住这次按下 */
	}
}
