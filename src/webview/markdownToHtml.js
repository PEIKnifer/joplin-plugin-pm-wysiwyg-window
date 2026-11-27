'use strict';

const MarkdownIt = require('markdown-it');
const multimdTable = require('markdown-it-multimd-table');
const mark = require('markdown-it-mark');

function escapeAttr(value) {
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function mathPlugin(md) {
	md.inline.ruler.after('escape', 'math_inline', function(state, silent) {
		const start = state.pos;
		if (state.src.charCodeAt(start) !== 0x24) return false;
		if (state.src.charCodeAt(start + 1) === 0x24) return false;
		const end = state.src.indexOf('$', start + 1);
		if (end < 0) return false;
		const tex = state.src.slice(start + 1, end);
		if (!tex || /[\n\r]/.test(tex)) return false;
		if (!silent) {
			const token = state.push('html_inline', '', 0);
			token.content = '<span data-math-inline="' + escapeAttr(tex) + '"></span>';
		}
		state.pos = end + 1;
		return true;
	});

	md.block.ruler.before('fence', 'math_block', function(state, startLine, endLine, silent) {
		const openPos = state.bMarks[startLine] + state.tShift[startLine];
		const openMax = state.eMarks[startLine];
		const first = state.src.slice(openPos, openMax);
		if (first.trim() !== '$$' && !first.trim().startsWith('$$')) return false;
		if (first.trim() !== '$$' && first.trim().endsWith('$$') && first.trim().length > 4) {
			if (silent) return true;
			const token = state.push('html_block', '', 0);
			token.content = '<div data-math-block="' + escapeAttr(first.trim().slice(2, -2)) + '"></div>\n';
			state.line = startLine + 1;
			return true;
		}
		if (first.trim() !== '$$') return false;
		const lines = [];
		let next = startLine + 1;
		for (; next < endLine; next++) {
			const pos = state.bMarks[next] + state.tShift[next];
			const max = state.eMarks[next];
			const line = state.src.slice(pos, max);
			if (line.trim() === '$$') {
				if (!silent) {
					const token = state.push('html_block', '', 0);
					token.content = '<div data-math-block="' + escapeAttr(lines.join('\n')) + '"></div>\n';
				}
				state.line = next + 1;
				return true;
			}
			lines.push(line);
		}
		return false;
	});
}

function taskPrefix(raw) {
	if (raw === '[ ]') return { checked: false, cut: 3 };
	if (raw.indexOf('[ ] ') === 0) return { checked: false, cut: 4 };
	if (raw === '[x]' || raw === '[X]') return { checked: true, cut: 3 };
	if (raw.indexOf('[x] ') === 0 || raw.indexOf('[X] ') === 0) return { checked: true, cut: 4 };
	return null;
}

function stripTaskPrefix(inline) {
	const raw = inline.content || '';
	const found = taskPrefix(raw);
	if (!found) return null;
	inline.content = raw.slice(found.cut);
	const first = inline.children && inline.children[0];
	if (first && first.type === 'text' && String(first.content || '').indexOf(raw.slice(0, found.cut)) === 0) {
		first.content = first.content.slice(found.cut);
	}
	return found.checked;
}

function cloneToken(state, token) {
	const copy = new state.Token(token.type, token.tag, token.nesting);
	copy.level = token.level;
	copy.block = token.block;
	copy.markup = token.markup;
	copy.map = token.map;
	copy.attrs = token.attrs ? token.attrs.map(function(attr) { return attr.slice(); }) : null;
	return copy;
}

function itemIsTask(item) {
	if (!item[0] || item[0].markup !== '-') return false;
	for (let i = 0; i < item.length; i += 1) {
		if (item[i].type === 'inline' && taskPrefix(item[i].content || '')) return true;
		if (item[i].type === 'paragraph_close') return false;
	}
	return false;
}

function markTaskList(state, open, items) {
	open.attrSet('data-type', 'taskList');
	open.attrJoin('class', 'joplin-checklist');
	items.forEach(function(item) {
		const inline = item.filter(function(token) { return token.type === 'inline'; })[0];
		const checked = inline ? stripTaskPrefix(inline) : false;
		item[0].attrSet('data-type', 'taskItem');
		item[0].attrSet('data-checked', checked ? 'true' : 'false');
		if (checked) item[0].attrJoin('class', 'checked');
	});
}

// 待办和普通条目不能放进同一种列表。混在一起时拆成相邻的两段，避免方括号被转义后丢失勾选。
function rewriteLists(state, tokens) {
	const out = [];
	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i];
		if (token.type !== 'bullet_list_open' && token.type !== 'ordered_list_open') {
			out.push(token);
			continue;
		}
		const level = token.level;
		const closeType = token.type === 'bullet_list_open' ? 'bullet_list_close' : 'ordered_list_close';
		const items = [];
		let j = i + 1;
		while (j < tokens.length && !(tokens[j].type === closeType && tokens[j].level === level)) {
			if (tokens[j].type === 'list_item_open' && tokens[j].level === level + 1) {
				const start = j;
				while (j < tokens.length && !(tokens[j].type === 'list_item_close' && tokens[j].level === level + 1)) j += 1;
				const item = tokens.slice(start, j + 1);
				if (item.length > 2) item.splice(1, item.length - 2, ...rewriteLists(state, item.slice(1, -1)));
				items.push(item);
				j += 1;
			} else {
				j += 1;
			}
		}
		const close = tokens[j];
		let cursor = 0;
		while (cursor < items.length) {
			const task = itemIsTask(items[cursor]);
			const run = [];
			while (cursor < items.length && itemIsTask(items[cursor]) === task) {
				run.push(items[cursor]);
				cursor += 1;
			}
			const open = cursor === run.length && cursor === items.length ? token : cloneToken(state, token);
			const listClose = cursor === items.length ? close : cloneToken(state, close);
			if (task) {
				open.tag = 'ul';
				if (listClose) listClose.tag = 'ul';
				markTaskList(state, open, run);
			}
			out.push(open);
			run.forEach(function(item) { item.forEach(function(part) { out.push(part); }); });
			if (listClose) out.push(listClose);
		}
		if (!items.length) {
			out.push(token);
			if (close) out.push(close);
		}
		i = j;
	}
	return out;
}

function taskPlugin(md) {
	md.core.ruler.after('inline', 'joplin_tasks', function(state) {
		state.tokens = rewriteLists(state, state.tokens);
	});
}

let parser = null;
let renderOptions = { breaks: true, linkify: true, math: true };

function slugify(value) {
	const text = String(value || '').trim().toLowerCase().replace(/\s+/g, '-');
	const cleaned = text.replace(/[^\w\u0080-\uFFFF-]/g, '');
	return cleaned || 'section';
}

function anchorPlugin(md) {
	md.core.ruler.push('heading_id', function(state) {
		const seen = {};
		for (let i = 0; i < state.tokens.length; i += 1) {
			const token = state.tokens[i];
			if (token.type !== 'heading_open') continue;
			const inline = state.tokens[i + 1];
			let slug = slugify(inline && inline.content);
			const count = seen[slug] || 0;
			seen[slug] = count + 1;
			if (count) slug = slug + '-' + (count + 1);
			token.attrSet('id', slug);
		}
	});
}

function addFileScheme(md) {
	if (!md.linkify) return;
	md.linkify.add('file:', {
		validate: function(text, pos) {
			const tail = text.slice(pos);
			const match = /^\/\/\S+/.exec(tail) || /^\/\S+/.exec(tail);
			return match ? match[0].length : 0;
		},
	});
}

function setRenderOptions(options) {
	const next = {
		breaks: !options || options.softbreaks !== true,
		linkify: !options || options.linkify !== false,
		math: !options || options.katex !== false,
	};
	if (next.breaks === renderOptions.breaks && next.linkify === renderOptions.linkify && next.math === renderOptions.math) return;
	renderOptions = next;
	parser = null;
}

function getParser() {
	if (parser) return parser;
	parser = new MarkdownIt({ html: true, linkify: renderOptions.linkify, breaks: renderOptions.breaks });
	if (renderOptions.linkify) addFileScheme(parser);
	parser.use(multimdTable, { multiline: true, rowspan: true, headerless: true });
	parser.use(mark);
	parser.use(anchorPlugin);
	if (renderOptions.math) parser.use(mathPlugin);
	parser.use(taskPlugin);
	return parser;
}

function markdownToHtml(markdown) {
	const html = getParser().render(String(markdown || ''));
	return html && html.trim() ? html : '<p></p>';
}

module.exports = { markdownToHtml: markdownToHtml, setRenderOptions: setRenderOptions, slugify: slugify };
