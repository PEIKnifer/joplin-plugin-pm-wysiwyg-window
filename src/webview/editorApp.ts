import { Editor, Extension, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Heading from '@tiptap/extension-heading';
import Code from '@tiptap/extension-code';
import CodeBlock from '@tiptap/extension-code-block';
import HorizontalRule from '@tiptap/extension-horizontal-rule';
import Underline from '@tiptap/extension-underline';
import Highlight from '@tiptap/extension-highlight';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { EditorState, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { DOMParser, DOMSerializer, Slice } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { LazyImage, syncImageSelection } from './imageExtension';
import { MathBlock, MathInline } from './mathExtension';

const { htmlToMarkdown, countImages } = require('./htmlToMarkdown');
const { markdownToHtml, setRenderOptions, slugify } = require('./markdownToHtml');
const {
	plainTextToHtml,
	shouldPasteResources,
	isMarkdownTag,
	hasProtocol,
	imageSources,
	decodeAttr,
	replaceImageSource,
	clipboardHtmlFragment,
	flattenCopiedListHtml,
	unwrapSingleParagraph,
	embedSlicePayload,
	readSlicePayload,
	withoutSlicePayload,
	loneParagraphSlice,
} = require('./paste');
const { dragEdge, sameVisualLine, caretAboveImage, imageBlankTop, wheelScrollDelta } = require('./pointerPlace');
const { remapFindMatches } = require('./findMatches');
const { buildResourceNodes } = require('./resourceInsert');
const { itemIdFromHref } = require('../mediaMenu');

const JoplinCode = Code.extend({
	renderHTML({ HTMLAttributes }) {
		return ['code', mergeAttributes(HTMLAttributes, { class: 'inline-code', spellcheck: 'false' }), 0];
	},
});

const CODE_KEYWORDS: Record<string, string> = {
	javascript: 'async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield',
	typescript: 'async await break case catch class const continue debugger default delete do else enum export extends finally for from function if implements import in instanceof interface let new of package private protected public return static super switch this throw try type typeof var void while with yield',
	python: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield',
	java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while',
	c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while',
	cpp: 'alignas alignof and and_eq asm auto bitand bitor bool break case catch char char8_t char16_t char32_t class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while xor xor_eq',
	sql: 'add all alter and as asc between by case create delete desc distinct drop else end exists from group having in insert into is join left like limit not null on or order select set table then union update values when where',
	bash: 'case do done elif else esac fi for function if in select then until while',
	css: 'important',
	html: '',
	xml: '',
	json: '',
	yaml: '',
	markdown: '',
};

function codeTokenRanges(language: string, code: string): Array<{ from: number; to: number; className: string }> {
	const lang = String(language || '').toLowerCase();
	const alias: Record<string, string> = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', sh: 'bash', shell: 'bash', yml: 'yaml', htm: 'html' };
	const name = CODE_KEYWORDS[lang] != null ? lang : (alias[lang] || '');
	const ranges: Array<{ from: number; to: number; className: string }> = [];
	if (name === 'html' || name === 'xml') {
		const pattern = /<\/?[\w:-]+/g;
		let found = pattern.exec(code);
		while (found) {
			ranges.push({ from: found.index, to: found.index + found[0].length, className: 'hljs-tag' });
			found = pattern.exec(code);
		}
		return ranges;
	}
	const words = new Set(String(CODE_KEYWORDS[name] || '').split(' ').filter(Boolean));
	const hashComment = name === 'python' || name === 'bash' || name === 'yaml';
	let i = 0;
	while (i < code.length) {
		const rest = code.slice(i);
		if (rest.startsWith('/*')) {
			const end = code.indexOf('*/', i + 2);
			const to = end < 0 ? code.length : end + 2;
			ranges.push({ from: i, to: to, className: 'hljs-comment' });
			i = to;
			continue;
		}
		if (rest.startsWith('//') || (hashComment && code.charAt(i) === '#')) {
			const end = code.indexOf('\n', i);
			const to = end < 0 ? code.length : end;
			ranges.push({ from: i, to: to, className: 'hljs-comment' });
			i = to;
			continue;
		}
		const quote = code.charAt(i);
		if (quote === '"' || quote === "'" || quote === '`') {
			let j = i + 1;
			while (j < code.length && code.charAt(j) !== quote) {
				if (code.charAt(j) === '\\') j += 1;
				j += 1;
			}
			const to = Math.min(code.length, j + 1);
			ranges.push({ from: i, to: to, className: 'hljs-string' });
			i = to;
			continue;
		}
		if (/[0-9]/.test(quote) && (i === 0 || !/[A-Za-z_]/.test(code.charAt(i - 1)))) {
			const match = /^[0-9]+(?:\.[0-9]+)?/.exec(rest);
			if (match) {
				ranges.push({ from: i, to: i + match[0].length, className: 'hljs-number' });
				i += match[0].length;
				continue;
			}
		}
		if (/[A-Za-z_]/.test(quote)) {
			const match = /^[A-Za-z_][\w]*/.exec(rest);
			const word = match ? match[0] : quote;
			if (words.has(word)) ranges.push({ from: i, to: i + word.length, className: 'hljs-keyword' });
			i += word.length;
			continue;
		}
		i += 1;
	}
	return ranges;
}

function codeDecorations(doc: any) {
	const found: any[] = [];
	doc.descendants((node: any, pos: number) => {
		if (node.type.name !== 'codeBlock') return;
		const text = node.textContent || '';
		const start = pos + 1;
		codeTokenRanges(String(node.attrs.language || ''), text).forEach((token) => {
			if (token.to > token.from) found.push(Decoration.inline(start + token.from, start + token.to, { class: token.className }));
		});
	});
	return DecorationSet.create(doc, found);
}

const JoplinCodeBlock = CodeBlock.extend({
	renderHTML({ node, HTMLAttributes }) {
		return ['pre', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { class: 'joplin-editable', spellcheck: 'false' }), [
			'code',
			{
				spellcheck: 'false',
				class: node.attrs.language ? this.options.languageClassPrefix + node.attrs.language : null,
			},
			0,
		]];
	},
	addInputRules() {
		return [];
	},
	addProseMirrorPlugins() {
		return [new Plugin({
			key: new PluginKey('codeColors'),
			props: {
				decorations(state) {
					return codeDecorations(state.doc);
				},
			},
		})];
	},
	addNodeView() {
		return ({ node }: { node: any }) => {
			const dom = document.createElement('pre');
			dom.className = 'joplin-editable';
			dom.setAttribute('spellcheck', 'false');
			const code = document.createElement('code');
			code.setAttribute('spellcheck', 'false');
			code.contentEditable = 'false';
			const language = String(node.attrs.language || '');
			if (language) code.className = 'language-' + language;
			dom.appendChild(code);
			return {
				dom: dom,
				contentDOM: code,
				update(updated: any) {
					if (updated.type.name !== 'codeBlock') return false;
					const next = String(updated.attrs.language || '');
					code.className = next ? 'language-' + next : '';
					return true;
				},
				selectNode() { dom.classList.add('selected'); },
				deselectNode() { dom.classList.remove('selected'); },
				stopEvent(event: Event) {
					return event.type === 'beforeinput' || event.type === 'paste' || event.type === 'drop';
				},
			};
		};
	},
});

const JoplinUnderline = Underline.extend({
	parseHTML() {
		return [
			{ tag: 'u' },
			{ tag: 'ins' },
			{
				style: 'text-decoration',
				consuming: false,
				getAttrs: (style: string) => (String(style).indexOf('underline') >= 0 ? {} : false),
			},
		];
	},
	renderHTML({ HTMLAttributes }) {
		return ['ins', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0];
	},
});

const JoplinTaskList = TaskList.extend({
	renderHTML({ HTMLAttributes }) {
		return ['ul', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
			'data-type': this.name,
			class: 'joplin-checklist',
		}), 0];
	},
});

const JoplinLink = Link.extend({
	addAttributes() {
		return {
			...this.parent?.(),
			title: {
				default: null,
				parseHTML: (element: HTMLElement) => element.getAttribute('title'),
				renderHTML: (attributes: { title?: string | null }) => {
					if (!attributes.title) return {};
					return { title: attributes.title };
				},
			},
		};
	},
});

function mergeStyle(style: string | null | undefined, name: string, value: string): string {
	const parts = String(style || '').split(';').map((part) => part.trim()).filter((part) => part && part.slice(0, name.length + 1).toLowerCase() !== name.toLowerCase() + ':');
	parts.push(name + ': ' + value);
	return parts.join('; ');
}

function cssSize(value: string | null | undefined): string {
	const text = String(value || '').trim();
	if (!text) return '';
	if (/^\d+(\.\d+)?$/.test(text)) return text + 'px';
	return text;
}

function readStyle(element: HTMLElement, name: string): string | null {
	const value = element.style.getPropertyValue(name);
	return value && value.trim() ? value.trim() : null;
}

const JoplinTable = Table.extend({
	addAttributes() {
		return {
			...this.parent?.(),
			tableWidth: {
				default: null,
				parseHTML: (element: HTMLElement) => element.style.width || element.getAttribute('width') || null,
				renderHTML: () => ({}),
			},
			tableHeight: {
				default: null,
				parseHTML: (element: HTMLElement) => element.style.height || element.getAttribute('height') || null,
				renderHTML: () => ({}),
			},
			cellspacing: {
				default: null,
				parseHTML: (element: HTMLElement) => element.getAttribute('cellspacing'),
				renderHTML: (attributes: { cellspacing?: string | null }) => attributes.cellspacing ? { cellspacing: attributes.cellspacing } : {},
			},
			cellpadding: {
				default: null,
				parseHTML: (element: HTMLElement) => element.getAttribute('cellpadding'),
				renderHTML: (attributes: { cellpadding?: string | null }) => attributes.cellpadding ? { cellpadding: attributes.cellpadding } : {},
			},
			border: {
				default: null,
				parseHTML: (element: HTMLElement) => readStyle(element, 'border-width') || element.getAttribute('border'),
				renderHTML: () => ({}),
			},
			borderStyle: {
				default: null,
				parseHTML: (element: HTMLElement) => readStyle(element, 'border-style'),
				renderHTML: () => ({}),
			},
			borderColor: {
				default: null,
				parseHTML: (element: HTMLElement) => readStyle(element, 'border-color') || element.getAttribute('bordercolor'),
				renderHTML: () => ({}),
			},
			backgroundColor: {
				default: null,
				parseHTML: (element: HTMLElement) => readStyle(element, 'background-color') || element.getAttribute('bgcolor'),
				renderHTML: () => ({}),
			},
			align: {
				default: null,
				parseHTML: (element: HTMLElement) => {
					const floated = element.style.float;
					if (floated === 'left' || floated === 'right') return floated;
					if (element.style.marginLeft === 'auto' && element.style.marginRight === 'auto') return 'center';
					const align = element.getAttribute('align');
					return align === 'left' || align === 'center' || align === 'right' ? align : null;
				},
				renderHTML: () => ({}),
			},
			caption: {
				default: null,
				parseHTML: (element: HTMLElement) => {
					const caption = element.querySelector(':scope > caption');
					return caption && caption.textContent ? caption.textContent : null;
				},
				renderHTML: () => ({}),
			},
		};
	},
	renderHTML(props: { node: any; HTMLAttributes: Record<string, any> }) {
		const rendered = this.parent?.(props);
		if (!Array.isArray(rendered)) return rendered;
		const table = rendered[0] === 'div' ? rendered[2] : rendered;
		if (!Array.isArray(table) || !table[1]) return rendered;
		const attrs = table[1];
		const node = props.node;
		const width = cssSize(node.attrs.tableWidth);
		const height = cssSize(node.attrs.tableHeight);
		const border = cssSize(node.attrs.border);
		if (width) attrs.style = mergeStyle(attrs.style, 'width', width);
		if (height) attrs.style = mergeStyle(attrs.style, 'height', height);
		if (border) attrs.style = mergeStyle(attrs.style, 'border-width', border);
		if (node.attrs.borderStyle) attrs.style = mergeStyle(attrs.style, 'border-style', node.attrs.borderStyle);
		if (node.attrs.borderColor) attrs.style = mergeStyle(attrs.style, 'border-color', node.attrs.borderColor);
		if (node.attrs.backgroundColor) attrs.style = mergeStyle(attrs.style, 'background-color', node.attrs.backgroundColor);
		if (node.attrs.align === 'left' || node.attrs.align === 'right') attrs.style = mergeStyle(attrs.style, 'float', node.attrs.align);
		if (node.attrs.align === 'center') {
			attrs.style = mergeStyle(attrs.style, 'margin-left', 'auto');
			attrs.style = mergeStyle(attrs.style, 'margin-right', 'auto');
		}
		if (node.attrs.caption) {
			const bodyAt = table.findIndex((part: any, index: number) => index > 1 && Array.isArray(part) && part[0] === 'tbody');
			const caption = ['caption', {}, node.attrs.caption];
			if (bodyAt >= 0) table.splice(bodyAt, 0, caption);
			else table.push(caption);
		}
		return rendered;
	},
});

const JoplinHeading = Heading.extend({
	addAttributes() {
		return {
			...this.parent?.(),
			id: {
				default: null,
				parseHTML: (element: HTMLElement) => element.getAttribute('id'),
				renderHTML: (attributes: { id?: string | null }) => attributes.id ? { id: attributes.id } : {},
			},
		};
	},
	// 标题文字一变，锚点 id 就变。默认渲染会把整颗标题拆掉重建。
	// 输入法组字期间重建会把每一拍拼音都上屏：m mo mof … 模仿。
	// 这里保住原来的标题元素，只改 id。
	addNodeView() {
		return ({ node }: { node: any }) => {
			let level = Number(node.attrs.level) || 1;
			const dom = document.createElement('h' + level);
			const writeId = (id: unknown) => {
				if (id) dom.id = String(id);
				else dom.removeAttribute('id');
			};
			writeId(node.attrs.id);
			return {
				dom,
				contentDOM: dom,
				update(updated: any) {
					if (updated.type.name !== 'heading') return false;
					const nextLevel = Number(updated.attrs.level) || 1;
					if (nextLevel !== level) return false;
					writeId(updated.attrs.id);
					return true;
				},
			};
		};
	},
});

const JoplinHr = HorizontalRule.extend({
	addInputRules() {
		return [];
	},
});

const JoplinTaskItem = TaskItem.extend({
	addAttributes() {
		return {
			checked: {
				default: false,
				keepOnSplit: true,
				parseHTML: (element: HTMLElement) => {
					const dataChecked = element.getAttribute('data-checked');
					return dataChecked === '' || dataChecked === 'true' || element.classList.contains('checked');
				},
				renderHTML: (attributes: { checked?: boolean }) => ({
					'data-checked': attributes.checked ? 'true' : 'false',
				}),
			},
		};
	},
	addInputRules() {
		return [];
	},
	renderHTML({ node, HTMLAttributes }) {
		const attrs: Record<string, string> = { 'data-type': this.name };
		if (node.attrs.checked) attrs.class = 'checked';
		return ['li', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, attrs), 0];
	},
});

interface Match { from: number; to: number; }
interface NoteItem { id: string; title: string; }

let editor: Editor;
let noteId = '';
let plainPaste = false;
let lastSaved = '';
let dirty = false;
let applying = false;
let generation = 0;
let saveTimer: number | null = null;
let matches: Match[] = [];
let matchIndex = 0;
let matchDoc: any = null;
let findScope: { from: number; to: number } | null = null;
let armedQuery = '';
let findToken = 0;
let swallowEditorEnter = false;
const findKey = new PluginKey('findMarks');

function $(id: string): HTMLElement {
	const el = document.getElementById(id);
	if (!el) throw new Error('缺少界面节点 ' + id);
	return el;
}

function setStatus(text: string) {
	$('status').textContent = text;
}

async function openHref(href: string) {
	if (!href) return;
	if (href.charAt(0) === '#') {
		const anchor = document.getElementById(href.slice(1));
		if (anchor) anchor.scrollIntoView();
		return;
	}
	await post({ type: 'openLink', href: href });
}

function post(message: any): Promise<any> {
	const api = (window as any).webviewApi;
	if (!api || typeof api.postMessage !== 'function') {
		return Promise.reject(new Error('不在 Joplin 窗口里。'));
	}
	return api.postMessage(message);
}

function editorImageCount(): number {
	let count = 0;
	editor.state.doc.descendants((node) => {
		if (node.type.name === 'image') count += 1;
	});
	return count;
}

function scheduleSave() {
	if (applying) return;
	dirty = true;
	const gen = ++generation;
	if (saveTimer != null) window.clearTimeout(saveTimer);
	setStatus('正在等待保存…');
	saveTimer = window.setTimeout(() => {
		saveTimer = null;
		void saveNow(gen);
	}, 1000);
}

async function saveNow(gen: number) {
	if (!noteId || !dirty || gen !== generation) return;
	const savingId = noteId;
	const html = editor.getHTML();
	let body = '';
	try {
		body = htmlToMarkdown(html);
	} catch (error) {
		setStatus('转换成 Markdown 失败，没有保存。');
		return;
	}
	const inDoc = editorImageCount();
	const inMarkdown = countImages(body);
	if (inMarkdown < inDoc) {
		setStatus('转换后图片比编辑器里少，已取消保存。');
		return;
	}
	const plain = editor.getText().trim();
	if (!String(body).trim() && (plain || inDoc > 0)) {
		setStatus('转换结果是空的，已取消保存。');
		return;
	}
	if (gen !== generation || noteId !== savingId) return;
	setStatus('正在保存…');
	try {
		const result = await post({ type: 'save', noteId: savingId, body: body });
		if (result && result.error) throw new Error(result.error);
	} catch (error) {
		setStatus('保存失败，笔记没有被空内容覆盖。');
		return;
	}
	if (gen !== generation) return;
	lastSaved = body;
	dirty = false;
	setStatus('已保存。这次按官方规则重印了整篇。');
}

function cssFamily(value: unknown): string {
	const text = String(value || '').trim();
	if (!text) return '';
	if (!/^[\p{L}\p{N}\s,'"._\-]+$/u.test(text)) return '';
	return text;
}

let patternsEnabled = true;

function applyAppearance(message: any) {
	setRenderOptions({
		softbreaks: message.softbreaks === true,
		linkify: message.linkify !== false,
		katex: message.katex !== false,
	});
	patternsEnabled = message.textPatterns !== false;
	if (!message) return;
	const family = cssFamily(message.fontFamily);
	const mono = cssFamily(message.monoFamily);
	const root = document.documentElement;
	if (family) root.style.setProperty('--note-font-family', family);
	else root.style.removeProperty('--note-font-family');
	if (mono) root.style.setProperty('--note-mono-family', mono);
	else root.style.removeProperty('--note-mono-family');
}

async function saveCaptured(savingId: string, html: string, inDoc: number, plain: string): Promise<string | null> {
	let body = '';
	try {
		body = htmlToMarkdown(html);
	} catch (_error) {
		setStatus('转换成 Markdown 失败，没有保存。');
		return null;
	}
	if (countImages(body) < inDoc) {
		setStatus('转换后图片比编辑器里少，已取消保存。');
		return null;
	}
	if (!String(body).trim() && (plain || inDoc > 0)) {
		setStatus('转换结果是空的，已取消保存。');
		return null;
	}
	try {
		const result = await post({ type: 'saveDetached', noteId: savingId, body: body });
		if (result && result.error) throw new Error(result.error);
	} catch (_error) {
		setStatus('保存失败，笔记没有被空内容覆盖。');
		return null;
	}
	return body;
}

let noteQueue: Promise<void> = Promise.resolve();

interface NoteSession {
	body: string;
	state: EditorState;
	scrollTop: number;
}

interface EditPlace {
	anchor: number;
	head: number;
	scrollTop: number;
	hash: string;
}

const sessions = new Map<string, NoteSession>();

function loadNote(nextId: string, body: string, appearance?: any, source: 'selection' | 'update' = 'update') {
	noteQueue = noteQueue
		.then(() => applyLoadedNote(nextId, body, appearance, source))
		.catch(() => undefined);
}

function stateFromHtml(html: string): EditorState {
	const parsed = new window.DOMParser().parseFromString('<body>' + (html || '<p></p>') + '</body>', 'text/html');
	const doc = DOMParser.fromSchema(editor.schema).parse(parsed.body);
	return EditorState.create({
		doc: doc,
		plugins: editor.view.state.plugins,
	});
}

function focusEditingSurface() {
	if (!editor || !editor.view) return;
	const overlay = document.getElementById('overlay');
	if (overlay && !overlay.hidden) return;
	window.focus();
	editor.view.focus();
}

function editorScroller(): HTMLElement | null {
	return document.getElementById('editor');
}

function currentScroll(): number {
	const scroller = editorScroller();
	return scroller ? scroller.scrollTop : 0;
}

let hashedBody = '';
let hashedValue = '';

function hashBody(body: string): string {
	if (body === hashedBody) return hashedValue;
	let hash = 5381;
	for (let i = 0; i < body.length; i += 1) hash = Math.imul(hash, 33) ^ body.charCodeAt(i);
	hashedBody = body;
	hashedValue = (hash >>> 0).toString(16) + ':' + body.length;
	return hashedValue;
}

function restoreScroll(top: number) {
	const scroller = editorScroller();
	if (!scroller) return;
	const apply = () => {
		scroller.scrollTop = top;
	};
	apply();
	window.requestAnimationFrame(apply);
	window.setTimeout(apply, 0);
}

function stateWithPlace(state: EditorState, place: EditPlace): EditorState {
	const max = state.doc.content.size;
	const anchor = Math.max(0, Math.min(max, place.anchor));
	const head = Math.max(0, Math.min(max, place.head));
	try {
		return EditorState.create({
			doc: state.doc,
			plugins: state.plugins,
			selection: TextSelection.create(state.doc, anchor, head),
		});
	} catch (_error) {
		return state;
	}
}

function rememberPlace(id: string, body: string) {
	if (!id || !editor) return;
	const scrollTop = currentScroll();
	const selection = editor.state.selection;
	sessions.set(id, { body: body, state: editor.view.state, scrollTop: scrollTop });
	void post({
		type: 'place',
		noteId: id,
		anchor: selection.anchor,
		head: selection.head,
		scrollTop: scrollTop,
		hash: hashBody(body),
	});
}

let placeTimer = 0;

function schedulePlace() {
	if (placeTimer) window.clearTimeout(placeTimer);
	placeTimer = window.setTimeout(() => {
		placeTimer = 0;
		if (!noteId || !editor || applying || dirty) return;
		rememberPlace(noteId, lastSaved);
	}, 300);
}

function incomingPlace(appearance: any, body: string): EditPlace | null {
	const place = appearance && appearance.place;
	if (!place || place.hash !== hashBody(body)) return null;
	const anchor = Number(place.anchor);
	const head = Number(place.head);
	const scrollTop = Number(place.scrollTop);
	if (!Number.isFinite(anchor) || !Number.isFinite(head) || !Number.isFinite(scrollTop)) return null;
	if (anchor < 0 || head < 0 || scrollTop < 0) return null;
	return { anchor: anchor, head: head, scrollTop: scrollTop, hash: place.hash };
}

function showState(nextId: string, body: string, state: EditorState, scrollTop: number) {
	applying = true;
	try {
		editor.view.updateState(state);
		noteId = nextId;
		lastSaved = body;
		dirty = false;
		generation += 1;
		if (saveTimer != null) {
			window.clearTimeout(saveTimer);
			saveTimer = null;
		}
		clearFindPaint();
		sessions.set(nextId, { body: body, state: editor.view.state, scrollTop: scrollTop });
		restoreScroll(scrollTop);
		setStatus('已打开。改一个字也会按官方规则重印整篇再保存。');
		syncToolbar();
		syncImageSelection(editor.view);
		reapplyOpenFind();
	} finally {
		applying = false;
	}
}

async function applyLoadedNote(nextId: string, body: string, appearance?: any, source: 'selection' | 'update' = 'update') {
	if (appearance) applyAppearance(appearance);
	if (!nextId) return;
	// 只有左侧笔记列表改选时才换文档。撤销和正文回写都不能换。
	if (source !== 'selection' || nextId === noteId) {
		if (source === 'selection' && nextId === noteId) focusEditingSurface();
		return;
	}
	closeOverlay();

	if (noteId && nextId !== noteId && dirty) {
		applying = true;
		const savingId = noteId;
		const html = editor.getHTML();
		const inDoc = editorImageCount();
		const plain = editor.getText().trim();
		if (saveTimer != null) {
			window.clearTimeout(saveTimer);
			saveTimer = null;
		}
		generation += 1;
		const saved = await saveCaptured(savingId, html, inDoc, plain);
		if (saved == null) {
			applying = false;
			dirty = true;
			const gen = ++generation;
			saveTimer = window.setTimeout(() => {
				saveTimer = null;
				void saveNow(gen);
			}, 1000);
			focusEditingSurface();
			return;
		}
		rememberPlace(savingId, saved);
	} else if (noteId && nextId !== noteId) {
		rememberPlace(noteId, lastSaved);
	}

	setStatus('正在打开…');
	const remembered = sessions.get(nextId);
	const savedPlace = incomingPlace(appearance, body);
	let state: EditorState;
	let scrollTop = 0;
	if (remembered && remembered.body === body) {
		state = remembered.state;
		scrollTop = remembered.scrollTop;
	} else {
		state = stateFromHtml(markdownToHtml(body || ''));
		if (savedPlace) {
			state = stateWithPlace(state, savedPlace);
			scrollTop = savedPlace.scrollTop;
		}
	}
	try {
		showState(nextId, body, state, scrollTop);
		focusEditingSurface();
		restoreScroll(scrollTop);
	} catch (_error) {
		applying = false;
		setStatus('这篇笔记没能放进编辑器。');
	}
}

const WORD_EDGE = /[\s\u00A0\u3000!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\u2010-\u2027\u3001-\u303F\uFF01-\uFF65]/;

function wordEdge(doc: any, pos: number, after: boolean): boolean {
	const from = after ? pos : Math.max(0, pos - 1);
	const to = after ? Math.min(doc.content.size, pos + 1) : pos;
	if (from >= to) return true;
	const ch = doc.textBetween(from, to, '', '');
	return !ch || WORD_EDGE.test(ch);
}

function collectMatches(query: string, locked?: { from: number; to: number } | null) {
	matches = [];
	matchIndex = 0;
	matchDoc = editor.state.doc;
	if (!query) {
		findScope = null;
		return;
	}
	const caseInput = document.getElementById('find-case') as HTMLInputElement | null;
	const wordInput = document.getElementById('find-word') as HTMLInputElement | null;
	const selectionInput = document.getElementById('find-selection') as HTMLInputElement | null;
	const matchCase = Boolean(caseInput && caseInput.checked);
	const wholeWord = Boolean(wordInput && wordInput.checked);
	const inSelection = Boolean(selectionInput && selectionInput.checked);
	let range: { from: number; to: number } | null = null;
	if (inSelection) {
		if (locked && locked.to > locked.from) range = locked;
		else {
			const selection = editor.state.selection;
			if (selection.empty || selection.to <= selection.from) {
				findScope = null;
				return;
			}
			range = { from: selection.from, to: selection.to };
		}
	}
	findScope = range;
	const needle = matchCase ? query : query.toLowerCase();
	const doc = editor.state.doc;
	doc.descendants((node, pos) => {
		if (!node.isText || !node.text) return;
		const hay = matchCase ? node.text : node.text.toLowerCase();
		let from = 0;
		while (from <= hay.length) {
			const at = hay.indexOf(needle, from);
			if (at < 0) break;
			const start = pos + at;
			const end = start + needle.length;
			const inside = !range || (start >= range.from && end <= range.to);
			const edged = !wholeWord || (wordEdge(doc, start, false) && wordEdge(doc, end, true));
			if (inside && edged) matches.push({ from: start, to: end });
			from = at + 1;
		}
	});
}

function paintFind(announceMiss?: boolean, moveView = true) {
	editor.view.dispatch(editor.state.tr.setMeta(findKey, {
		matches: matches.map((match) => ({ from: match.from, to: match.to })),
		index: matchIndex,
	}));
	syncFindButtons();
	const alert = document.getElementById('find-alert');
	if (alert) alert.hidden = !(announceMiss && matches.length === 0);
	if (!matches.length) {
		if (announceMiss) setStatus('未找到搜索内容.');
		return;
	}
	setStatus('第 ' + (matchIndex + 1) + ' / ' + matches.length + ' 处');
	if (!moveView) return;
	const match = matches[matchIndex];
	try {
		const coords = editor.view.coordsAtPos(match.from);
		const scroller = $('editor');
		const box = scroller.getBoundingClientRect();
		if (coords.top < box.top + 8 || coords.bottom > box.bottom - 8) {
			scroller.scrollTop += coords.top - box.top - 48;
		}
	} catch (_error) {
		/* 这篇位置还没画出来时不滚动 */
	}
}

function syncFindButtons() {
	const count = matches.length;
	const setDisabled = (id: string, disabled: boolean) => {
		const button = document.getElementById(id) as HTMLButtonElement | null;
		if (button) button.disabled = disabled;
	};
	setDisabled('find-prev', count <= 1);
	setDisabled('find-next', count <= 1);
	setDisabled('replace-one', count === 0);
	setDisabled('replace-all', count === 0);
}

function dropFindResults() {
	findToken += 1;
	armedQuery = '';
	findScope = null;
	matches = [];
	matchIndex = 0;
	syncFindButtons();
	const alert = document.getElementById('find-alert');
	if (alert) alert.hidden = true;
	if (!editor) return;
	editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false).setMeta(findKey, { matches: [], index: -1 }));
}

function replaceMatches(items: Match[], text: string) {
	let tr = editor.state.tr;
	for (let i = items.length - 1; i >= 0; i -= 1) {
		const match = items[i];
		if (match.from < 0 || match.to > tr.doc.content.size || match.from >= match.to) continue;
		const marks = tr.doc.resolve(match.from).marks();
		if (text) tr = tr.replaceWith(match.from, match.to, editor.schema.text(text, marks));
		else tr = tr.delete(match.from, match.to);
	}
	editor.view.dispatch(tr);
	return tr.mapping;
}

function clearFindPaint() {
	armedQuery = '';
	findScope = null;
	matches = [];
	matchIndex = 0;
	findToken += 1;
	syncFindButtons();
	const alert = document.getElementById('find-alert');
	if (alert) alert.hidden = true;
	if (!editor) return;
	editor.view.dispatch(editor.state.tr.setMeta(findKey, { matches: [], index: -1 }));
}

function findMatchCase(): boolean {
	const input = document.getElementById('find-case') as HTMLInputElement | null;
	return Boolean(input && input.checked);
}

function findWholeWord(): boolean {
	const input = document.getElementById('find-word') as HTMLInputElement | null;
	return Boolean(input && input.checked);
}

function reapplyOpenFind() {
	const bar = document.getElementById('findbar');
	if (!bar || bar.hidden || !editor) return;
	const input = document.getElementById('find-q') as HTMLInputElement | null;
	const query = input ? input.value : '';
	if (!query) return;
	collectMatches(query);
	armedQuery = query;
	const origin = editor.state.selection.from;
	const index = matches.findIndex((match) => match.to > origin);
	matchIndex = index < 0 ? 0 : index;
	paintFind(true, false);
}

function stepFind(forward: boolean, fromStart = false) {
	const input = $('find-q') as HTMLInputElement;
	const query = input.value;
	if (!editor) return;
	if (!query) {
		setStatus('先输入要找的文字。');
		input.focus();
		return;
	}
	if (fromStart || query !== armedQuery || !matches.length) {
		if (query !== armedQuery || !matches.length) {
			collectMatches(query);
			armedQuery = query;
		}
		if (fromStart) {
			matchIndex = 0;
		} else {
			const origin = editor.state.selection.from;
			const index = matches.findIndex((match) => match.to > origin);
			matchIndex = index < 0 ? 0 : index;
		}
	} else if (matches.length) {
		matchIndex = (matchIndex + (forward ? 1 : matches.length - 1)) % matches.length;
	}
	paintFind(true);
	input.focus();
	const token = ++findToken;
	const picked = matches[matchIndex];
	const doc = editor.state.doc;
	window.setTimeout(() => {
		if (token !== findToken || $('findbar').hidden || !picked || editor.state.doc !== doc) return;
		let tr;
		try {
			tr = editor.state.tr
				.setSelection(TextSelection.create(editor.state.doc, picked.from, picked.to))
				.scrollIntoView();
		} catch (_error) {
			return;
		}
		tr.setMeta(findKey, {
			matches: matches.map((match) => ({ from: match.from, to: match.to })),
			index: matchIndex,
		});
		editor.view.dispatch(tr);
		input.focus();
	}, 0);
}

function openFind() {
	if (!editor) return true;
	const bar = $('findbar');
	bar.hidden = false;
	const openingAlert = document.getElementById('find-alert');
	if (openingAlert) openingAlert.hidden = true;
	const input = $('find-q') as HTMLInputElement;
	const sel = editor.state.selection as any;
	if (!sel.empty && !sel.node) {
		const text = editor.state.doc.textBetween(sel.from, sel.to, '\n');
		if (text && text !== input.value) {
			input.value = text;
			dropFindResults();
		}
	}
	const focusInput = () => {
		input.focus();
		input.select();
	};
	focusInput();
	window.requestAnimationFrame(focusInput);
	syncFindButtons();
	return true;
}

function closeFind() {
	$('findbar').hidden = true;
	const closingAlert = document.getElementById('find-alert');
	if (closingAlert) closingAlert.hidden = true;
	findToken += 1;
	const match = matches[matchIndex];
	armedQuery = '';
	editor.view.dispatch(editor.state.tr.setMeta(findKey, { matches: [], index: -1 }));
	if (match && editor.state.doc === matchDoc) {
		try {
			editor.view.dispatch(editor.state.tr
				.setSelection(TextSelection.create(editor.state.doc, match.from, match.to))
				.scrollIntoView());
		} catch (_error) {
			/* 命中范围已经对不上当前正文 */
		}
	}
	matches = [];
	matchIndex = 0;
	findScope = null;
	syncFindButtons();
	editor.view.focus();
}

let askResolve: ((value: string | null) => void) | null = null;
let askEscape: ((event: KeyboardEvent) => void) | null = null;

function releaseAskEscape() {
	if (!askEscape) return;
	document.removeEventListener('keydown', askEscape, true);
	askEscape = null;
}

function settleAsk(value: string | null) {
	const resolve = askResolve;
	askResolve = null;
	releaseAskEscape();
	const overlay = $('overlay');
	overlay.hidden = true;
	overlay.innerHTML = '';
	if (resolve) resolve(value);
}

function ask(title: string, initial: string): Promise<string | null> {
	if (askResolve) settleAsk(null);
	const overlay = $('overlay');
	overlay.hidden = false;
	overlay.innerHTML = '';
	const box = document.createElement('div');
	box.className = 'dialog';
	const heading = document.createElement('div');
	heading.textContent = title;
	const input = document.createElement('input');
	input.value = initial;
	const row = document.createElement('div');
	row.className = 'dialog-row';
	const ok = document.createElement('button');
	ok.type = 'button';
	ok.textContent = '确定';
	const cancel = document.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '取消';
	row.append(ok, cancel);
	box.append(heading, input, row);
	overlay.appendChild(box);
	input.focus();
	return new Promise((resolve) => {
		askResolve = resolve;
		ok.addEventListener('click', () => settleAsk(input.value));
		cancel.addEventListener('click', () => settleAsk(null));
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Enter') settleAsk(input.value);
		});
		askEscape = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
			event.preventDefault();
			event.stopPropagation();
			settleAsk(null);
		};
		document.addEventListener('keydown', askEscape, true);
	});
}

function readBase64(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const value = String(reader.result || '');
			const comma = value.indexOf(',');
			resolve(comma >= 0 ? value.slice(comma + 1) : value);
		};
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

function escapeTitle(value: string): string {
	return String(value || '').replace(/[\u0000-\u001f]/g, '').replace(/\\/g, '\\\\').replace(/[\[\]]/g, '\\$&');
}

function sniffBase64(base64: string): string {
	if (base64.indexOf('iVBORw0KGgo') === 0) return 'image/png';
	if (base64.indexOf('/9j/') === 0) return 'image/jpeg';
	if (base64.indexOf('R0lGOD') === 0) return 'image/gif';
	if (base64.indexOf('UklGR') === 0) return 'image/webp';
	return '';
}

function insertMarkdown(markdown: string) {
	let html = markdownToHtml(markdown);
	if (markdown.trim().indexOf('\n') < 0) html = unwrapSingleParagraph(html);
	if (html && html.trim()) insertHtmlLikeNote(html);
}

// Markdown 渲染出的 <br> 后面带着换行符。insertContent 会保留这个换行符，段内就多出一行。
// 这里和打开笔记用同一种解析，换行符按 HTML 空白折掉，硬换行只留一个。
function insertHtmlLikeNote(html: string) {
	if (!editor || !html) return;
	try {
		const parsed = new window.DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
		const parsedSlice = DOMParser.fromSchema(editor.schema).parseSlice(parsed.body);
		if (!parsedSlice.content.size) return;
		editor.view.dispatch(editor.state.tr.replaceSelection(parsedSlice).scrollIntoView());
		editor.view.focus();
	} catch (_error) {
		setStatus('这段没有粘进去。');
	}
}

function insertCopiedSlice(payload: any): boolean {
	if (!editor || !editor.view) return false;
	try {
		const slice = Slice.fromJSON(editor.schema, payload);
		editor.view.dispatch(editor.state.tr.replaceSelection(slice).scrollIntoView());
		editor.view.focus();
		return true;
	} catch (_error) {
		return false;
	}
}

function insertReadyResources(items: Array<{ name: string; id: string; image: boolean }>) {
	if (!editor || !items.length) return;
	const schema = editor.schema;
	const nodes = buildResourceNodes(schema, items.map((item) => ({
		name: item.name,
		src: ':/' + item.id,
		image: item.image,
	})));
	if (!nodes.length) return;
	const view = editor.view;
	const { from, to } = view.state.selection;
	let tr;
	try {
		tr = view.state.tr.replaceWith(from, to, nodes);
	} catch (_error) {
		try {
			tr = view.state.tr.replaceWith(from, to, schema.nodes.paragraph.create(null, nodes));
		} catch (_failed) {
			setStatus('这里插不进图片。');
			return;
		}
	}
	view.dispatch(tr.scrollIntoView());
	view.focus();
}

async function insertFiles(files: ArrayLike<File>, started: string = noteId) {
	const ready: Array<{ name: string; id: string; image: boolean }> = [];
	for (let i = 0; i < files.length; i += 1) {
		if (noteId !== started) return;
		const file = files[i];
		const base64 = await readBase64(file);
		if (noteId !== started) return;
		const mime = (file.type || '').indexOf('image/') === 0 ? file.type : (sniffBase64(base64) || file.type || '');
		const created = await post({ type: 'createResource', name: file.name, mime: mime, base64: base64 });
		if (noteId !== started) return;
		if (!created || !created.id) {
			setStatus(created && created.error ? created.error : '附件没有写进笔记。');
			continue;
		}
		ready.push({ name: file.name || '', id: created.id, image: mime.indexOf('image/') === 0 });
	}
	if (noteId !== started || !ready.length || !editor) return;
	insertReadyResources(ready);
}

function fileLooksImage(file: File): boolean {
	if ((file.type || '').indexOf('image/') === 0) return true;
	return /\.(png|jpe?g|gif|webp)$/i.test(file.name || '');
}

function imageFilesFrom(data: DataTransfer | null): File[] {
	const found: File[] = [];
	if (!data) return found;
	if (data.files) {
		for (let i = 0; i < data.files.length; i += 1) {
			const file = data.files[i];
			if (fileLooksImage(file)) found.push(file);
		}
	}
	if (found.length || !data.items) return found;
	for (let i = 0; i < data.items.length; i += 1) {
		const item = data.items[i];
		if (item.kind !== 'file') continue;
		const file = item.getAsFile();
		if (file && (item.type.indexOf('image/') === 0 || fileLooksImage(file))) found.push(file);
	}
	return found;
}

async function resourceForSource(src: string): Promise<string | null> {
	const decoded = decodeAttr(src).trim();
	const compact = decoded.replace(/\s/g, '');
	if (/^:\/[0-9a-fA-F]{32}$/.test(compact)) return compact;
	const data = compact.match(/^data:((?!image\/svg\+xml)[^;]+);base64,([\s\S]+)$/i);
	if (data) {
		const created = await post({
			type: 'createResource',
			name: 'image.' + (data[1].indexOf('png') >= 0 ? 'png' : 'jpg'),
			mime: data[1],
			base64: data[2],
		});
		return created && created.id ? ':/' + created.id : null;
	}
	if (/^https?:\/\//i.test(decoded) || /^file:/i.test(decoded)) {
		const created = await post({ type: 'importImageUrl', src: decoded });
		return created && created.id ? ':/' + created.id : null;
	}
	return null;
}

async function pastedHtmlForEditor(html: string): Promise<string> {
	let next = html.replace(/[\u202F\u00A0]/g, ' ');
	const sources = imageSources(next);
	const seen = new Map<string, string>();
	const unique: string[] = [];
	sources.forEach((src: string) => {
		if (unique.indexOf(src) < 0) unique.push(src);
	});
	await Promise.all(unique.map(async (src) => {
		try {
			const replacement = await resourceForSource(src);
			if (replacement) seen.set(src, replacement);
		} catch (_error) {
			/* 这张图导不进来时保留原来的地址 */
		}
	}));
	sources.forEach((src: string) => {
		const known = seen.get(src);
		if (known) next = replaceImageSource(next, src, known);
	});
	const markdown = htmlToMarkdown(next);
	let rendered = markdownToHtml(markdown);
	if (markdown.trim().indexOf('\n') < 0) rendered = unwrapSingleParagraph(rendered);
	return rendered;
}

let pasteQueue: Promise<void> = Promise.resolve();

function enqueuePaste(job: () => Promise<void>) {
	pasteQueue = pasteQueue.then(job, job);
}

async function handlePaste(started: string, text: string, html: string, images: File[], files: File[]) {
	if (!editor || noteId !== started) return;
	const copied = readSlicePayload(html);
	if (copied && insertCopiedSlice(copied)) return;
	html = withoutSlicePayload(html);
	if (shouldPasteResources(text, html, images.length > 0)) {
		if (images.length) await insertFiles(images, started);
		else if (files.length) await insertFiles(files, started);
		return;
	}
	if (noteId !== started) return;
	if (isMarkdownTag(text) || hasProtocol(text, ['https', 'joplin', 'file'])) {
		insertMarkdown(text);
		return;
	}
	if (html) {
		const rendered = await pastedHtmlForEditor(html);
		if (noteId !== started || !rendered || !rendered.trim()) return;
		insertHtmlLikeNote(rendered);
		return;
	}
	if (text && noteId === started) editor.chain().focus().insertContent(plainTextToHtml(text)).run();
}

async function insertLink() {
	if (editor.isActive('link')) editor.chain().extendMarkRange('link').run();
	const linkFrom = editor.state.selection.from;
	const linkTo = editor.state.selection.to;
	const previous = editor.getAttributes('link').href || '';
	const selected = editor.state.doc.textBetween(linkFrom, linkTo, '');
	const overlay = $('overlay');
	overlay.hidden = false;
	overlay.innerHTML = '';
	const box = document.createElement('div');
	box.className = 'dialog';
	const previousTitle = editor.getAttributes('link').title || '';
	const heading = document.createElement('div');
	heading.textContent = '插入/编辑链接';
	const urlLabel = document.createElement('label');
	urlLabel.textContent = 'URL';
	const url = document.createElement('input');
	url.value = previous || 'https://';
	const textLabel = document.createElement('label');
	textLabel.textContent = '显示文字';
	const text = document.createElement('input');
	text.value = selected;
	const titleLabel = document.createElement('label');
	titleLabel.textContent = '标题';
	const title = document.createElement('input');
	title.value = previousTitle;
	const row = document.createElement('div');
	row.className = 'dialog-row';
	const ok = document.createElement('button');
	ok.type = 'button';
	ok.textContent = '保存';
	const cancel = document.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '取消';
	row.append(ok, cancel);
	box.append(heading, urlLabel, url, textLabel, text, titleLabel, title, row);
	overlay.appendChild(box);
	url.focus();
	const started = noteId;
	await new Promise<void>((resolve) => {
		let settled = false;
		const finish = (save: boolean) => {
			if (settled) return;
			settled = true;
			releaseLinkDialogEscape();
			overlay.hidden = true;
			overlay.innerHTML = '';
			if (save && started === noteId) {
				const href = url.value.trim();
				const label = text.value;
				const linkTitle = title.value;
				const attrs = { href: href, title: linkTitle || null };
				const selectLink = () => editor.chain().focus().setTextSelection({ from: linkFrom, to: linkTo });
				if (!href) {
					if (linkFrom !== linkTo) selectLink().unsetLink().run();
				} else if (linkFrom === linkTo) {
					editor.chain().focus().insertContent({
						type: 'text',
						text: label || href,
						marks: [{ type: 'link', attrs: attrs }],
					}).run();
				} else if (label !== selected) {
					selectLink().insertContent({
						type: 'text',
						text: label || href,
						marks: [{ type: 'link', attrs: attrs }],
					}).run();
				} else {
					selectLink().setLink(attrs).run();
				}
			}
			resolve();
		};
		ok.addEventListener('click', () => finish(true));
		cancel.addEventListener('click', () => finish(false));
		box.addEventListener('keydown', (event) => {
			if (event.key === 'Enter') finish(true);
		});
		linkDialogEscape = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
			event.preventDefault();
			event.stopPropagation();
			finish(false);
		};
		document.addEventListener('keydown', linkDialogEscape, true);
	});
}

async function insertNoteLink() {
	const overlay = $('overlay');
	overlay.hidden = false;
	overlay.innerHTML = '';
	const box = document.createElement('div');
	box.className = 'dialog';
	const heading = document.createElement('div');
	heading.textContent = '链到笔记';
	const input = document.createElement('input');
	input.placeholder = '输入标题里的字';
	const list = document.createElement('div');
	list.className = 'note-list';
	const cancel = document.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '取消';
	box.append(heading, input, list, cancel);
	overlay.appendChild(box);
	input.focus();
	let timer: number | null = null;
	const close = () => {
		overlay.hidden = true;
		overlay.innerHTML = '';
	};
	cancel.addEventListener('click', close);
	box.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') close();
	});
	input.addEventListener('input', () => {
		if (timer != null) window.clearTimeout(timer);
		timer = window.setTimeout(async () => {
			const query = input.value.trim();
			list.innerHTML = '';
			if (!query) return;
			const result = await post({ type: 'searchNotes', query: query });
			const items: NoteItem[] = (result && result.items) || [];
			items.forEach((item) => {
				const button = document.createElement('button');
				button.type = 'button';
				button.textContent = item.title || item.id;
				button.addEventListener('click', () => {
					const label = escapeTitle(item.title || '笔记');
					insertMarkdown('[' + label + '](:/' + item.id + ')');
					close();
				});
				list.appendChild(button);
			});
		}, 250);
	});
}

function fenceMarkdown(language: string, content: string, inlineMath: boolean): string {
	if (language === 'katex' && inlineMath) return '$' + content + '$';
	if (language === 'katex') return '\n$$\n' + content + '\n$$\n';
	if (language === 'frontmatter') return '---\n' + content + '\n---\n';
	return '\n```' + language + '\n' + content + '\n```\n';
}

let linkDialogEscape: ((event: KeyboardEvent) => void) | null = null;

function releaseLinkDialogEscape() {
	if (!linkDialogEscape) return;
	document.removeEventListener('keydown', linkDialogEscape, true);
	linkDialogEscape = null;
}

function closeOverlay() {
	releaseLinkDialogEscape();
	releaseCodeDialogEscape();
	releaseTablePickerEscape();
	if (askResolve) settleAsk(null);
	else {
		const overlay = $('overlay');
		overlay.hidden = true;
		overlay.innerHTML = '';
	}
	closeColorMenu();
}

let codeDialogEscape: ((event: KeyboardEvent) => void) | null = null;

function releaseCodeDialogEscape() {
	if (!codeDialogEscape) return;
	document.removeEventListener('keydown', codeDialogEscape, true);
	codeDialogEscape = null;
}

function closeCodeDialog() {
	releaseCodeDialogEscape();
	closeOverlay();
}

function openCodeDialog(language: string, content: string, lockLanguage: boolean, replace: { from: number; to: number } | null, inlineMath: boolean) {
	const started = noteId;
	releaseCodeDialogEscape();
	const overlay = $('overlay');
	overlay.hidden = false;
	overlay.innerHTML = '';
	const box = document.createElement('div');
	box.className = 'dialog code-dialog';
	const heading = document.createElement('div');
	heading.textContent = '编辑';
	const label = document.createElement('label');
	label.textContent = 'Language';
	const languageInput = document.createElement('input');
	languageInput.value = language;
	languageInput.disabled = lockLanguage;
	const area = document.createElement('textarea');
	area.className = 'code-area';
	area.value = content;
	area.addEventListener('keydown', (event) => {
		if (event.key !== 'Tab') return;
		event.preventDefault();
		const start = area.selectionStart;
		const end = area.selectionEnd;
		const value = area.value;
		if (start === end) {
			if (event.shiftKey) {
				const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
				const lead = value.slice(lineStart, start);
				const remove = lead.endsWith('\t') ? 1 : (lead.match(/ {1,4}$/) || [''])[0].length;
				if (remove) {
					area.value = value.slice(0, start - remove) + value.slice(start);
					area.selectionStart = start - remove;
					area.selectionEnd = start - remove;
				}
			} else {
				area.value = value.slice(0, start) + '\t' + value.slice(end);
				area.selectionStart = start + 1;
				area.selectionEnd = start + 1;
			}
			return;
		}
		const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
		const lines = value.slice(lineStart, end).split('\n');
		const indented = lines.map((line) => (event.shiftKey ? line.replace(/^(?:\t| {1,4})/, '') : '\t' + line)).join('\n');
		area.value = value.slice(0, lineStart) + indented + value.slice(end);
		area.selectionStart = lineStart;
		area.selectionEnd = lineStart + indented.length;
	});
	const row = document.createElement('div');
	row.className = 'dialog-row';
	const ok = document.createElement('button');
	ok.type = 'button';
	ok.textContent = 'OK';
	const cancel = document.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '取消';
	row.append(ok, cancel);
	box.append(heading, label, languageInput, area, row);
	overlay.appendChild(box);
	const onEscape = (event: KeyboardEvent) => {
		if (event.key !== 'Escape' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
		event.preventDefault();
		event.stopPropagation();
		closeCodeDialog();
	};
	codeDialogEscape = onEscape;
	document.addEventListener('keydown', onEscape, true);
	overlay.addEventListener('mousedown', (event) => {
		if (event.target === overlay) closeCodeDialog();
	});
	cancel.addEventListener('click', () => closeCodeDialog());
	area.focus();
	ok.addEventListener('click', () => {
		if (started !== noteId) {
			closeCodeDialog();
			return;
		}
		const nextLanguage = languageInput.value;
		const nextContent = area.value;
		const markdown = fenceMarkdown(nextLanguage.trim() === 'katex' ? 'katex' : nextLanguage, nextContent, inlineMath);
		closeCodeDialog();
		if (replace) {
			editor.chain().focus().insertContentAt(replace, markdownToHtml(markdown)).run();
			return;
		}
		insertMarkdown(markdown);
	});
}

let tablePickerEscape: ((event: KeyboardEvent) => void) | null = null;

function releaseTablePickerEscape() {
	if (!tablePickerEscape) return;
	document.removeEventListener('keydown', tablePickerEscape, true);
	tablePickerEscape = null;
}

function openTablePicker() {
	releaseTablePickerEscape();
	const overlay = $('overlay');
	overlay.hidden = false;
	overlay.innerHTML = '';
	const box = document.createElement('div');
	box.className = 'dialog';
	const heading = document.createElement('div');
	heading.textContent = '1 × 1';
	const grid = document.createElement('div');
	grid.className = 'table-picker';
	const cells: HTMLButtonElement[] = [];
	for (let row = 1; row <= 10; row += 1) {
		for (let column = 1; column <= 10; column += 1) {
			const cell = document.createElement('button');
			cell.type = 'button';
			cell.dataset.row = String(row);
			cell.dataset.column = String(column);
			cell.addEventListener('mouseenter', () => {
				heading.textContent = row + ' × ' + column;
				cells.forEach((item) => {
					const itemRow = Number(item.dataset.row);
					const itemColumn = Number(item.dataset.column);
					item.classList.toggle('on', itemRow <= row && itemColumn <= column);
				});
			});
			cell.addEventListener('click', () => {
				releaseTablePickerEscape();
				closeOverlay();
				editor.chain().focus().insertTable({ rows: row, cols: column, withHeaderRow: true }).run();
			});
			cells.push(cell);
			grid.appendChild(cell);
		}
	}
	const row = document.createElement('div');
	row.className = 'dialog-row';
	const cancel = document.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '取消';
	cancel.addEventListener('click', () => closeOverlay());
	row.appendChild(cancel);
	box.append(heading, grid, row);
	overlay.appendChild(box);
	tablePickerEscape = (event: KeyboardEvent) => {
		if (event.key !== 'Escape' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
		event.preventDefault();
		event.stopPropagation();
		closeOverlay();
	};
	document.addEventListener('keydown', tablePickerEscape, true);
}

async function insertDateTime() {
	const started = noteId;
	const result = await post({ type: 'formatNow' });
	if (started !== noteId) return;
	const text = result && result.text ? String(result.text) : '';
	if (!text) return;
	editor.chain().focus().insertContent(text).run();
}

function selectionClipboard(): { html: string; text: string } | null {
	const state = editor.state;
	const selection = state.selection;
	if (selection.empty) return null;
	const slice = selection.content();
	const serializer = DOMSerializer.fromSchema(state.schema);
	const holder = document.createElement('div');
	holder.appendChild(serializer.serializeFragment(slice.content));
	const htmlInner = flattenCopiedListHtml(holder.innerHTML);
	if (!htmlInner) return null;
	return {
		html: embedSlicePayload(htmlInner, slice.toJSON()),
		text: htmlToMarkdown(htmlInner, { disableEscapeContent: true }),
	};
}

// 完整复制记在编辑器里，不经过系统剪贴板，也不把选区转成 Markdown。
// 空选区不覆盖上一次。单独一个闭合段落在粘贴时打开，避免插进另一段中间把那段拆开。
let fullCopySlice: any = null;
let fullCopyAt: { copy: number; cut: number; paste: number } = { copy: 0, cut: 0, paste: 0 };

function captureFullCopy(): any | null {
	if (!editor || !editor.state) return null;
	const selection = editor.state.selection;
	if (selection.empty) return null;
	const slice = selection.content();
	if (!slice || !slice.content.size) return null;
	const json = slice.toJSON();
	if (!json || !Array.isArray(json.content) || !json.content.length) return null;
	return json;
}

function beginFullCopy(action: 'copy' | 'cut' | 'paste'): boolean {
	const now = Date.now();
	if (now - fullCopyAt[action] < 500) return false;
	fullCopyAt[action] = now;
	return true;
}

function fullCopy() {
	if (!beginFullCopy('copy')) return;
	const captured = captureFullCopy();
	if (!captured) {
		setStatus(fullCopySlice ? '没有选区。上一次完整复制还在。' : '请先选中要复制的内容。');
		return;
	}
	fullCopySlice = captured;
	setStatus('已完整复制。剪贴板还是原来的。');
}

function fullCut() {
	if (!beginFullCopy('cut')) return;
	const captured = captureFullCopy();
	if (!captured) {
		setStatus(fullCopySlice ? '没有选区。上一次完整复制还在。' : '请先选中要剪切的内容。');
		return;
	}
	fullCopySlice = captured;
	const removed = editor.chain().focus().deleteSelection().run();
	setStatus(removed ? '已完整剪切。剪贴板还是原来的。' : '选区已保存，但没有从笔记里删掉。');
}

function selectionInCodeBlock(): boolean {
	const sel = editor.state.selection as any;
	if (sel.node && sel.node.type && sel.node.type.name === 'codeBlock') return true;
	return Boolean(sel.$from && sel.$from.parent && sel.$from.parent.type && sel.$from.parent.type.name === 'codeBlock');
}

function fullPaste() {
	if (!beginFullCopy('paste')) return;
	if (!fullCopySlice) {
		setStatus('还没有完整复制的内容。先用 Ctrl+Shift+C 或 Ctrl+Shift+X。');
		return;
	}
	if (!editor || selectionInCodeBlock()) {
		setStatus('代码块里不贴这段。');
		return;
	}
	if (insertCopiedSlice(loneParagraphSlice(fullCopySlice))) setStatus('已粘贴完整复制的内容。');
	else setStatus('这段没有粘进去。');
}

function bindFullCopy() {
	document.addEventListener('keydown', (event) => {
		if (event.isComposing || event.altKey || event.repeat) return;
		if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return;
		if (event.code !== 'KeyC' && event.code !== 'KeyX' && event.code !== 'KeyQ') return;
		const target = event.target as HTMLElement | null;
		const typingElsewhere = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
		if (typingElsewhere) return;
		const overlay = document.getElementById('overlay');
		if (overlay && !overlay.hidden) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.code === 'KeyC') fullCopy();
		else if (event.code === 'KeyX') fullCut();
		else fullPaste();
	}, true);
}

// 按住框选时，ProseMirror 在编辑窗口外拿不到坐标就会停。
// 只有指针离开 #editor 这个窗口，或者拖到窗口的顶边、底边，才接着选并滚动。
// 窗口内部按住，包括图片堆里，不能自己往下滚。
// 按下就捕获指针。贴边每帧只滚 1 像素，出了窗口每帧 2 像素。按住期间拦住 scrollIntoView。
// 按住时滚轮自己滚 #editor。指针在不在这一页里都一样。这个位置不被贴边的钉回盖掉。
// 拖到笔记列表后，滚轮由主窗口转回来。buttonHeldInEditor 只在左键真正松开时清掉。
let outsideDrag: { id: number; x: number; y: number; raf: number; engaged: boolean } | null = null;
let dragScroll: number | null = null;
let buttonHeldInEditor = false;

function editorPort(): { left: number; top: number; right: number; bottom: number } | null {
	const port = $('editor').getBoundingClientRect();
	if (port.right - port.left < 4 || port.bottom - port.top < 4) return null;
	return { left: port.left, top: port.top, right: port.right, bottom: port.bottom };
}

function suppressSelectionScroll(): boolean {
	// 按住的整段时间都拦住 ProseMirror 的 scrollIntoView。
	// 选区落在比窗口高的图片行上时，它会把整行顶对齐到窗口顶，一次翻出几十行。
	return Boolean(outsideDrag);
}

function selectionMouseDown(): {
	mightDrag: unknown;
	anchorRange: { from: number; to: number } | null;
	lastPos: number;
	didMove: boolean;
	done: () => void;
} | null {
	const input = editor && editor.view && (editor.view as any).input;
	return input && input.mouseDown ? input.mouseDown : null;
}

function lineBoundary(view: { state: { doc: { content: { size: number } } }; coordsAtPos: (pos: number, side?: number) => { left: number; right: number; top: number; bottom: number } }, pos: number, dir: -1 | 1): number {
	const docSize = view.state.doc.content.size;
	let edge = pos;
	let prev: { left: number; right: number; top: number; bottom: number };
	try {
		prev = view.coordsAtPos(pos, dir);
	} catch (_error) {
		return pos;
	}
	for (let step = 1; step <= 4000; step += 1) {
		const next = pos + dir * step;
		if (next < 0 || next > docSize) break;
		let coords: { left: number; right: number; top: number; bottom: number };
		try {
			coords = view.coordsAtPos(next, dir > 0 ? -1 : 1);
		} catch (_error) {
			break;
		}
		if (!sameVisualLine(prev, coords)) break;
		if (dir > 0 && coords.left + 1 < prev.left) break;
		if (dir < 0 && coords.right - 1 > prev.right) break;
		edge = next;
		prev = coords;
	}
	return edge;
}

function ownDragScroll(top: number) {
	const scroller = $('editor');
	const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
	const next = Math.max(0, Math.min(max, top));
	dragScroll = next;
	if (scroller.scrollTop !== next) scroller.scrollTop = next;
}

function pinDragScroll() {
	if (dragScroll == null) return;
	const scroller = $('editor');
	if (scroller.scrollTop !== dragScroll) scroller.scrollTop = dragScroll;
}

function syncDragSelection(x: number, y: number) {
	const mouseDown = selectionMouseDown();
	if (!mouseDown || mouseDown.mightDrag || !editor || !editor.view) return;
	const box = editorPort();
	if (!box) return;
	const view = editor.view;
	let found: { pos: number } | null = null;
	for (let inset = 1; inset <= 12 && !found; inset += 3) {
		const cx = Math.min(box.right - inset, Math.max(box.left + inset, x));
		const cy = Math.min(box.bottom - inset, Math.max(box.top + inset, y));
		found = view.posAtCoords({ left: cx, top: cy });
	}
	if (!found) {
		pinDragScroll();
		return;
	}
	let head = found.pos;
	if (x < box.left) head = lineBoundary(view, head, -1);
	else if (x > box.right) head = lineBoundary(view, head, 1);
	const doc = view.state.doc;
	const anchor = mouseDown.anchorRange;
	let anchorPos = view.state.selection.anchor;
	if (anchor) {
		if (anchor.from < head) anchorPos = anchor.from;
		else if (anchor.to > head) anchorPos = anchor.to;
		else anchorPos = anchor.from;
	}
	let selection;
	try {
		selection = TextSelection.between(doc.resolve(anchorPos), doc.resolve(head));
	} catch (_error) {
		pinDragScroll();
		return;
	}
	mouseDown.lastPos = head;
	if (!selection.eq(view.state.selection)) {
		view.dispatch(view.state.tr.setSelection(selection).setMeta('pointer', true));
	}
	pinDragScroll();
	queueMicrotask(pinDragScroll);
}

function extendOutsideSelection(x: number, y: number, allowScroll: boolean): boolean {
	const mouseDown = selectionMouseDown();
	if (!mouseDown || mouseDown.mightDrag || !editor || !editor.view) return false;
	const edge = dragEdge(editorPort(), x, y);
	if (!edge.active) return false;
	mouseDown.didMove = true;
	const before = dragScroll;
	if (allowScroll && edge.scroll && dragScroll != null) ownDragScroll(dragScroll + edge.scroll);
	syncDragSelection(x, y);
	return dragScroll !== before;
}

function releaseEditorHold() {
	if (!buttonHeldInEditor) return;
	buttonHeldInEditor = false;
	void post({ type: 'dragHold', down: false }).catch(() => undefined);
}

function applyHeldWheel(deltaY: number, deltaMode: number) {
	const scroller = $('editor');
	if (!scroller) return;
	if (dragScroll == null) dragScroll = scroller.scrollTop;
	const line = parseFloat(window.getComputedStyle(scroller).lineHeight);
	const dy = wheelScrollDelta(deltaY, deltaMode, Number.isFinite(line) ? line : 24, scroller.clientHeight);
	if (!dy) return;
	ownDragScroll(dragScroll + dy);
	if (!outsideDrag) return;
	const mouseDown = selectionMouseDown();
	if (!mouseDown || mouseDown.mightDrag) return;
	mouseDown.didMove = true;
	syncDragSelection(outsideDrag.x, outsideDrag.y);
}

function scrollByWheel(event: WheelEvent) {
	if (!outsideDrag || dragScroll == null) return;
	if (event.ctrlKey || event.metaKey) return;
	if (!event.deltaY) return;
	if (event.cancelable) event.preventDefault();
	event.stopPropagation();
	applyHeldWheel(event.deltaY, event.deltaMode);
}

function cancelOutsideRaf() {
	if (!outsideDrag || !outsideDrag.raf) return;
	window.cancelAnimationFrame(outsideDrag.raf);
	outsideDrag.raf = 0;
}

function tickOutsideSelect() {
	if (!outsideDrag || !outsideDrag.engaged) return;
	outsideDrag.raf = 0;
	const mouseDown = selectionMouseDown();
	if (!mouseDown || mouseDown.mightDrag) return;
	const edge = dragEdge(editorPort(), outsideDrag.x, outsideDrag.y);
	if (!edge.active || !edge.scroll) return;
	const more = extendOutsideSelection(outsideDrag.x, outsideDrag.y, true);
	if (more && outsideDrag && outsideDrag.engaged) outsideDrag.raf = window.requestAnimationFrame(tickOutsideSelect);
}

function scheduleOutsideTick() {
	if (!outsideDrag || outsideDrag.raf) return;
	outsideDrag.raf = window.requestAnimationFrame(tickOutsideSelect);
}

function finishOutsideSelect(x: number, y: number, released: boolean) {
	const current = outsideDrag;
	if (!current) {
		if (released) releaseEditorHold();
		return;
	}
	dragScroll = null;
	cancelOutsideRaf();
	const dom = editor && editor.view ? editor.view.dom as HTMLElement : null;
	if (dom) {
		try { dom.releasePointerCapture(current.id); } catch (_error) { /* 松开时捕获已经结束 */ }
	}
	const mouseDown = selectionMouseDown();
	if (mouseDown && current.engaged && dragEdge(editorPort(), x, y).active) mouseDown.done();
	// 松手后的 mouseup 还会再请求滚到选区。等它走完再清，窗口内的点击才不会被补一脚滑走。
	queueMicrotask(() => {
		if (outsideDrag === current) outsideDrag = null;
	});
	if (released) releaseEditorHold();
}

function trackOutsidePointer(x: number, y: number, buttons: number): 'stop' | 'pass' {
	if (!outsideDrag) return 'pass';
	if ((buttons & 1) === 0) {
		finishOutsideSelect(x, y, true);
		return 'pass';
	}
	outsideDrag.x = x;
	outsideDrag.y = y;
	const mouseDown = selectionMouseDown();
	if (!mouseDown || mouseDown.mightDrag) {
		cancelOutsideRaf();
		return 'pass';
	}
	const edge = dragEdge(editorPort(), x, y);
	if (!edge.active) {
		cancelOutsideRaf();
		return 'pass';
	}
	outsideDrag.engaged = true;
	extendOutsideSelection(x, y, false);
	if (edge.scroll) scheduleOutsideTick();
	return 'stop';
}

function rememberImageScroll(target: HTMLElement | null) {
	const slot = target && target.closest ? target.closest('.img-slot') : null;
	if (!slot) return;
	const scroller = $('editor');
	const top = scroller.scrollTop;
	const left = scroller.scrollLeft;
	const ownedAtPress = dragScroll;
	const restore = () => {
		if (dragScroll !== ownedAtPress) return;
		if (outsideDrag && outsideDrag.engaged) return;
		if (scroller.scrollTop !== top) scroller.scrollTop = top;
		if (scroller.scrollLeft !== left) scroller.scrollLeft = left;
	};
	queueMicrotask(restore);
	window.requestAnimationFrame(() => {
		restore();
		window.requestAnimationFrame(restore);
	});
}

function blankAboveSlot(slot: HTMLElement): { left: number; right: number; top: number; bottom: number; blankTop: number } | null {
	const rect = slot.getBoundingClientRect();
	if (rect.width < 2 || rect.height < 2) return null;
	const parent = slot.parentElement;
	let lineTop: number | null = null;
	if (parent) {
		const lines = parent.getClientRects();
		for (let i = 0; i < lines.length; i += 1) {
			const line = lines[i];
			const overlapY = Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top);
			const overlapX = Math.min(line.right, rect.right) - Math.max(line.left, rect.left);
			if (overlapY > 4 && overlapX > 4) lineTop = lineTop == null ? line.top : Math.min(lineTop, line.top);
		}
	}
	let previousBottom: number | null = null;
	const prev = parent ? parent.previousElementSibling : null;
	if (prev) {
		const prevLines = prev.getClientRects();
		for (let i = 0; i < prevLines.length; i += 1) {
			const line = prevLines[i];
			const overlapX = Math.min(line.right, rect.right) - Math.max(line.left, rect.left);
			if (overlapX <= 4 || line.bottom > rect.top) continue;
			if (previousBottom == null || line.bottom > previousBottom) previousBottom = line.bottom;
		}
	}
	const margin = parent ? parseFloat(window.getComputedStyle(parent).marginTop) || 0 : 0;
	const blankTop = imageBlankTop(
		{ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
		lineTop,
		margin,
		previousBottom,
	);
	if (typeof blankTop !== 'number') return null;
	return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, blankTop: blankTop };
}

function correctCaretAboveImage(event: MouseEvent): boolean {
	if (event.button !== 0 || !editor || !editor.view) return false;
	const view = editor.view;
	const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
	if (!hit) return false;
	const $pos = view.state.doc.resolve(hit.pos);
	let image = $pos.nodeAfter;
	let imagePos = $pos.pos;
	if (!image || image.type.name !== 'image') {
		image = $pos.nodeBefore;
		if (!image || image.type.name !== 'image') return false;
		imagePos = $pos.pos - image.nodeSize;
	}
	const slot = view.nodeDOM(imagePos) as HTMLElement | null;
	if (!slot || !slot.getBoundingClientRect) return false;
	const blank = blankAboveSlot(slot);
	if (!blank) return false;
	const side = caretAboveImage({ x: event.clientX, y: event.clientY }, blank, blank.blankTop);
	if (!side) return false;
	const target = side === 'before' ? imagePos : imagePos + image.nodeSize;
	let selection;
	try {
		selection = TextSelection.create(view.state.doc, target);
	} catch (_error) {
		return false;
	}
	if (!selection.eq(view.state.selection)) {
		view.dispatch(view.state.tr.setSelection(selection).setMeta('pointer', true));
	}
	const mouseDown = selectionMouseDown();
	if (mouseDown) {
		mouseDown.anchorRange = { from: target, to: target };
		mouseDown.lastPos = target;
	}
	return true;
}

function bindOutsideDragSelect() {
	const dom = editor.view.dom as HTMLElement;
	const root: Document | ShadowRoot = (editor.view as any).root || document;
	let pointerId: number | null = null;
	dom.addEventListener('pointerdown', (event: PointerEvent) => {
		if (event.button !== 0) return;
		if (!dom.contains(event.target as Node)) return;
		pointerId = event.pointerId;
		outsideDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, raf: 0, engaged: false };
		dragScroll = $('editor').scrollTop;
		buttonHeldInEditor = true;
		void post({ type: 'dragHold', down: true }).catch(() => undefined);
		// 按下就捕获。等到已经出了这个页面再捕获，移动事件不会再进来。
		// https://github.com/w3c/pointerevents/issues/493
		try { dom.setPointerCapture(event.pointerId); } catch (_error) { /* 捕获失败时，还在本页里的移动仍能接着选 */ }
		rememberImageScroll(event.target as HTMLElement | null);
	});
	dom.addEventListener('mousedown', (event: MouseEvent) => {
		if (event.button !== 0 || pointerId == null) return;
		const slot = (event.target as HTMLElement | null) && (event.target as HTMLElement).closest
			? (event.target as HTMLElement).closest('.img-slot') as HTMLElement | null
			: null;
		if (slot) slot.removeAttribute('draggable');
		if (!outsideDrag) {
			outsideDrag = { id: pointerId, x: event.clientX, y: event.clientY, raf: 0, engaged: false };
			if (dragScroll == null) dragScroll = $('editor').scrollTop;
		}
		else {
			outsideDrag.x = event.clientX;
			outsideDrag.y = event.clientY;
		}
		correctCaretAboveImage(event);
	});
	root.addEventListener('mousemove', (event: MouseEvent) => {
		const action = trackOutsidePointer(event.clientX, event.clientY, event.buttons);
		if (action !== 'stop') return;
		event.stopPropagation();
		event.preventDefault();
	}, true);
	window.addEventListener('wheel', scrollByWheel, { capture: true, passive: false });
	window.addEventListener('pointermove', (event: PointerEvent) => {
		if (!outsideDrag || event.pointerId !== outsideDrag.id) return;
		trackOutsidePointer(event.clientX, event.clientY, event.buttons);
	});
	const finishFromPointer = (event: PointerEvent) => {
		if (pointerId != null && event.pointerId === pointerId && !outsideDrag) {
			try { dom.releasePointerCapture(pointerId); } catch (_error) { /* 已经松开 */ }
			pointerId = null;
		}
		if (!outsideDrag || event.pointerId !== outsideDrag.id) return;
		finishOutsideSelect(event.clientX, event.clientY, true);
		pointerId = null;
	};
	window.addEventListener('pointerup', finishFromPointer);
	window.addEventListener('pointercancel', finishFromPointer);
	dom.addEventListener('lostpointercapture', (event: PointerEvent) => {
		if (!outsideDrag || event.pointerId !== outsideDrag.id) return;
		if ((event.buttons & 1) !== 0) return;
		// 离开这一页时捕获会掉，左键可能还按着。不要据此告诉主窗口已经松手。
		finishOutsideSelect(event.clientX, event.clientY, false);
		pointerId = null;
	});
	root.addEventListener('mouseup', (event: MouseEvent) => {
		if (!outsideDrag || event.button !== 0) return;
		finishOutsideSelect(event.clientX, event.clientY, true);
		pointerId = null;
	});
}

let mediaMenuCloser: (() => void) | null = null;

function closeMediaMenu() {
	if (mediaMenuCloser) mediaMenuCloser();
}

function fileFromDataUrl(dataUrl: string): File | null {
	const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
	if (!match) return null;
	const binary = atob(match[2].replace(/\s/g, ''));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
	const subtype = match[1].split('/')[1] || 'png';
	return new File([bytes], 'clipboard.' + subtype, { type: match[1] });
}

function applyMenuEdit(message: any) {
	const action = String(message.action || '');
	const started = noteId;
	if (action === 'copy' || action === 'cut') {
		const picked = selectionClipboard();
		if (!picked) {
			setStatus('请先选中要复制的内容。');
			return;
		}
		void post({ type: 'writeSelectionClipboard', text: picked.text, html: picked.html }).then((result) => {
			if (!result || !result.ok || action !== 'cut' || !editor || noteId !== started) return;
			editor.chain().focus().deleteSelection().run();
		});
		return;
	}
	if (action === 'pasteText') {
		enqueuePaste(async () => {
			if (!editor || noteId !== started) return;
			let plain = markdownToPlain(String(message.text || ''));
			if (!plain && message.html) {
				const holder = document.createElement('div');
				holder.innerHTML = String(message.html);
				plain = holder.innerText || holder.textContent || '';
			}
			if (plain) editor.chain().focus().insertContent(plainTextToHtml(plain)).run();
		});
		return;
	}
	if (action !== 'paste') return;
	const file = fileFromDataUrl(String(message.image || ''));
	const images = file ? [file] : [];
	enqueuePaste(() => handlePaste(started, String(message.text || ''), clipboardHtmlFragment(String(message.html || '')), images, []));
}

function mediaHit(event: MouseEvent): { kind: string; resourceId: string; href: string } | null {
	const raw = event.target as Node | null;
	const target = raw && raw.nodeType === 1 ? raw as HTMLElement : (raw && (raw as Text).parentElement);
	if (!target || !target.closest) return null;
	const slot = target.closest('.img-slot') as HTMLElement | null;
	if (slot) {
		const src = slot.getAttribute('data-resource-src') || '';
		return { kind: 'image', resourceId: itemIdFromHref(src), href: src };
	}
	const anchor = target.closest('a') as HTMLAnchorElement | null;
	if (anchor) {
		const href = anchor.getAttribute('href') || '';
		const resourceId = itemIdFromHref(href);
		if (resourceId) return { kind: 'resource', resourceId: resourceId, href: href };
		if (href) return { kind: 'link', resourceId: '', href: href };
	}
	if (event.button !== 0 || !editor) return null;
	const selected = editor.state.selection as any;
	if (selected.node && selected.node.type && selected.node.type.name === 'image') {
		const src = String(selected.node.attrs.src || '');
		return { kind: 'image', resourceId: itemIdFromHref(src), href: src };
	}
	return null;
}

function showFallbackMenu(entries: Array<{ id: string; label: string }>, x: number, y: number, payload: { kind: string; resourceId: string; href: string }) {
	closeMediaMenu();
	const menu = document.createElement('div');
	menu.id = 'media-menu';
	entries.forEach((entry) => {
		if (entry.id === 'sep') {
			const line = document.createElement('div');
			line.className = 'media-menu-sep';
			menu.appendChild(line);
			return;
		}
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = entry.label;
		button.addEventListener('click', () => {
			closeMediaMenu();
			void post({
				type: 'mediaAction',
				action: entry.id,
				kind: payload.kind,
				resourceId: payload.resourceId,
				href: payload.href,
			});
		});
		menu.appendChild(button);
	});
	menu.addEventListener('mousedown', (event) => event.preventDefault());
	document.body.appendChild(menu);
	menu.style.left = Math.max(0, x) + 'px';
	menu.style.top = Math.max(0, y) + 'px';
	const rect = menu.getBoundingClientRect();
	if (rect.right > window.innerWidth) menu.style.left = Math.max(0, window.innerWidth - rect.width - 4) + 'px';
	if (rect.bottom > window.innerHeight) menu.style.top = Math.max(0, window.innerHeight - rect.height - 4) + 'px';
	const close = () => {
		document.removeEventListener('mousedown', onPointer, true);
		document.removeEventListener('keydown', onKey, true);
		const scroller = document.getElementById('editor');
		if (scroller) scroller.removeEventListener('scroll', close);
		menu.remove();
		if (mediaMenuCloser === close) mediaMenuCloser = null;
	};
	const onPointer = (event: MouseEvent) => {
		if (menu.contains(event.target as Node)) return;
		close();
	};
	const onKey = (event: KeyboardEvent) => {
		if (event.key === 'Escape') close();
	};
	mediaMenuCloser = close;
	window.setTimeout(() => {
		document.addEventListener('mousedown', onPointer, true);
		document.addEventListener('keydown', onKey, true);
		const scroller = document.getElementById('editor');
		if (scroller) scroller.addEventListener('scroll', close, { passive: true });
	}, 0);
}

function bindMediaMenu() {
	$('editor').addEventListener('contextmenu', (event) => {
		const hit = mediaHit(event as MouseEvent);
		if (!hit) return;
		event.preventDefault();
		event.stopPropagation();
		const mouse = event as MouseEvent;
		const hasSelection = Boolean(editor && !editor.state.selection.empty);
		void post({
			type: 'mediaMenu',
			kind: hit.kind,
			resourceId: hit.resourceId,
			href: hit.href,
			hasSelection: hasSelection,
		}).then((result) => {
			if (!result || !result.fallback || !Array.isArray(result.entries)) return;
			showFallbackMenu(result.entries, mouse.clientX, mouse.clientY, {
				kind: String(result.kind || hit.kind),
				resourceId: String(result.resourceId || hit.resourceId),
				href: String(result.href || hit.href),
			});
		}).catch(() => {
			setStatus('右键菜单没有打开。');
		});
	}, true);
}

function bindClipboard() {
	const surface = $('editor');
	surface.addEventListener('copy', (event) => {
		const picked = selectionClipboard();
		if (!picked || !event.clipboardData) return;
		event.preventDefault();
		event.stopPropagation();
		event.clipboardData.setData('text/html', picked.html);
		event.clipboardData.setData('text/plain', picked.text);
	}, true);
	surface.addEventListener('cut', (event) => {
		event.preventDefault();
		event.stopPropagation();
		const picked = selectionClipboard();
		if (!picked || !event.clipboardData) return;
		event.clipboardData.setData('text/html', picked.html);
		event.clipboardData.setData('text/plain', picked.text);
		editor.chain().focus().deleteSelection().run();
	}, true);
	surface.addEventListener('dblclick', (event) => {
		const mouse = event as MouseEvent;
		const coords = editor.view.posAtCoords({ left: mouse.clientX, top: mouse.clientY });
		if (!coords) return;
		const direct = editor.state.doc.nodeAt(coords.pos);
		if (direct && direct.type.name === 'codeBlock') {
			event.preventDefault();
			openCodeDialog(String(direct.attrs.language || ''), String(direct.attrs.code || ''), false, {
				from: coords.pos,
				to: coords.pos + direct.nodeSize,
			}, false);
			return;
		}
		const $pos = editor.state.doc.resolve(coords.pos);
		for (let depth = $pos.depth; depth > 0; depth -= 1) {
			const node = $pos.node(depth);
			if (node.type.name !== 'codeBlock') continue;
			event.preventDefault();
			openCodeDialog(String(node.attrs.language || ''), String(node.attrs.code || node.textContent || ''), false, {
				from: $pos.before(depth),
				to: $pos.after(depth),
			}, false);
			return;
		}
		const math = editor.state.doc.nodeAt(coords.pos) || $pos.nodeBefore;
		if (!math || (math.type.name !== 'mathInline' && math.type.name !== 'mathBlock')) return;
		const from = math === $pos.nodeBefore ? coords.pos - math.nodeSize : coords.pos;
		event.preventDefault();
		openCodeDialog('katex', String(math.attrs.tex || ''), true, { from: from, to: from + math.nodeSize }, math.type.name === 'mathInline');
	});
}

function runCommand(name: string) {
	const chain = editor.chain().focus();
	const commands: Record<string, () => void> = {
		undo: () => chain.undo().run(),
		redo: () => chain.redo().run(),
		bold: () => chain.toggleBold().run(),
		italic: () => chain.toggleItalic().run(),
		highlight: () => chain.toggleHighlight().run(),
		strike: () => chain.toggleStrike().run(),
		underline: () => chain.toggleUnderline().run(),
		superscript: () => chain.toggleSuperscript().run(),
		subscript: () => chain.toggleSubscript().run(),
		code: () => chain.toggleCode().run(),
		bullet: () => chain.toggleBulletList().run(),
		ordered: () => chain.toggleOrderedList().run(),
		task: () => chain.toggleTaskList().run(),
		h1: () => chain.toggleHeading({ level: 1 }).run(),
		h2: () => chain.toggleHeading({ level: 2 }).run(),
		h3: () => chain.toggleHeading({ level: 3 }).run(),
		hr: () => chain.setHorizontalRule().run(),
		quote: () => chain.toggleBlockquote().run(),
		table: () => { openTablePicker(); },
		date: () => { void insertDateTime(); },
		codeBlock: () => { void openCodeDialog('', '', false, null, false); },
		link: () => { void insertLink(); },
		noteLink: () => { void insertNoteLink(); },
		attach: () => ($('file') as HTMLInputElement).click(),
		math: () => { void insertMath(false); },
		mathBlock: () => { void insertMath(true); },
		find: () => openFind(),
		fullCopy: () => fullCopy(),
		fullCut: () => fullCut(),
		fullPaste: () => fullPaste(),
	};
	const command = commands[name];
	if (command) command();
}

async function insertMath(block: boolean) {
	const tex = await ask(block ? '公式块' : '行内公式', '');
	if (!tex) return;
	editor.chain().focus().insertContent(block
		? { type: 'mathBlock', attrs: { tex: tex } }
		: { type: 'mathInline', attrs: { tex: tex } }).run();
}

interface ToolItem {
	name: string;
	title: string;
	icon?: string;
	text?: string;
	color?: boolean;
}

const COLOR_SWATCHES = [
	'#BFEDD2', '#FBEEB8', '#F8CAC6', '#ECCAFA', '#C2E0F4',
	'#2DC26B', '#F1C40F', '#E03E2D', '#B96AD9', '#3598DB',
	'#169179', '#E67E23', '#BA372A', '#843FA1', '#236FA1',
	'#ECF0F1', '#CED4D9', '#95A5A6', '#7E8C8D', '#34495E',
	'#000000', '#ffffff',
];
let colorMenu: HTMLElement | null = null;

function closeColorMenu() {
	if (colorMenu) colorMenu.hidden = true;
}

function openColorMenu(anchor: HTMLElement, apply: (hex: string) => void, clear: () => void, custom: () => void) {
	if (!colorMenu) {
		colorMenu = document.createElement('div');
		colorMenu.id = 'color-menu';
		colorMenu.hidden = true;
		document.body.appendChild(colorMenu);
		document.addEventListener('mousedown', (event) => {
			if (!colorMenu || colorMenu.hidden) return;
			if (colorMenu.contains(event.target as Node)) return;
			colorMenu.hidden = true;
		});
	}
	if (!colorMenu.hidden) {
		colorMenu.hidden = true;
		return;
	}
	colorMenu.innerHTML = '';
	COLOR_SWATCHES.forEach((hex) => {
		const swatch = document.createElement('button');
		swatch.type = 'button';
		swatch.className = 'swatch';
		swatch.style.background = hex;
		swatch.addEventListener('click', (event) => {
			event.stopPropagation();
			apply(hex);
			closeColorMenu();
		});
		colorMenu.appendChild(swatch);
	});
	const remove = document.createElement('button');
	remove.type = 'button';
	remove.className = 'menu-text';
	remove.textContent = '移除颜色';
	remove.addEventListener('click', (event) => {
		event.stopPropagation();
		clear();
		closeColorMenu();
	});
	const customButton = document.createElement('button');
	customButton.type = 'button';
	customButton.className = 'menu-text';
	customButton.textContent = '自定义颜色';
	customButton.addEventListener('click', (event) => {
		event.stopPropagation();
		closeColorMenu();
		custom();
	});
	const cancel = document.createElement('button');
	cancel.type = 'button';
	cancel.className = 'menu-text';
	cancel.textContent = '取消';
	cancel.addEventListener('click', (event) => {
		event.stopPropagation();
		closeColorMenu();
	});
	colorMenu.append(remove, customButton, cancel);
	const rect = anchor.getBoundingClientRect();
	colorMenu.style.left = Math.max(8, rect.left) + 'px';
	colorMenu.style.top = rect.bottom + 2 + 'px';
	colorMenu.hidden = false;
}

function buildToolbar() {
	// 分组和顺序对齐 Joplin 3.7 TinyMCE 工具栏。撤销用 Ctrl+Z，查找用 Ctrl+F，公式用 $...$。
	const groups: ToolItem[][] = [
		[
			{ name: 'bold', title: '粗体', icon: 'fas fa-bold' },
			{ name: 'italic', title: '斜体', icon: 'fas fa-italic' },
			{ name: 'highlight', title: '高亮', icon: 'fas fa-highlighter' },
			{ name: 'strike', title: '删除线', icon: 'fas fa-strikethrough' },
		],
		[
			{ name: 'underline', title: '下划线', icon: 'fas fa-underline' },
			{ name: 'superscript', title: '上标', icon: 'fas fa-superscript' },
			{ name: 'subscript', title: '下标', icon: 'fas fa-subscript' },
			{ name: 'color', title: '文字颜色', icon: 'fas fa-font', color: true },
		],
		[
			{ name: 'link', title: '链接', icon: 'fas fa-link' },
			{ name: 'noteLink', title: '笔记链接', icon: 'fas fa-sticky-note' },
			{ name: 'code', title: '行内代码', icon: 'fas fa-code' },
			{ name: 'codeBlock', title: '代码块', icon: 'fas fa-file-code' },
			{ name: 'attach', title: '附件', icon: 'fas fa-paperclip' },
		],
		[
			{ name: 'bullet', title: '无序列表', icon: 'fas fa-list-ul' },
			{ name: 'ordered', title: '有序列表', icon: 'fas fa-list-ol' },
			{ name: 'task', title: '待办', icon: 'fas fa-check-square' },
		],
		[
			{ name: 'h1', title: '标题 1', text: 'H1' },
			{ name: 'h2', title: '标题 2', text: 'H2' },
			{ name: 'h3', title: '标题 3', text: 'H3' },
		],
		[{ name: 'hr', title: '分割线', icon: 'fas fa-minus' }],
		[{ name: 'quote', title: '引用', icon: 'fas fa-quote-left' }],
		[{ name: 'table', title: '表格', icon: 'fas fa-table' }],
		[{ name: 'date', title: '日期时间', icon: 'fas fa-calendar-alt' }],
		[
			{ name: 'fullCopy', title: '完整复制选区（Ctrl+Shift+C）', icon: 'fas fa-copy' },
			{ name: 'fullCut', title: '完整剪切选区（Ctrl+Shift+X）', icon: 'fas fa-cut' },
			{ name: 'fullPaste', title: '粘贴完整复制（Ctrl+Shift+Q）', icon: 'fas fa-paste' },
		],
	];
	const bar = $('toolbar');
	const row = document.createElement('div');
	row.id = 'toolbar-row';
	const main = document.createElement('div');
	main.id = 'toolbar-main';
	const more = document.createElement('button');
	more.id = 'toolbar-more';
	more.type = 'button';
	more.title = '更多';
	more.setAttribute('aria-label', '更多');
	more.hidden = true;
	const moreIcon = document.createElement('i');
	moreIcon.className = 'fas fa-ellipsis-h';
	more.appendChild(moreIcon);
	const overflow = document.createElement('div');
	overflow.id = 'toolbar-overflow';
	overflow.hidden = true;
	const overflowCancel = document.createElement('button');
	overflowCancel.id = 'toolbar-overflow-cancel';
	overflowCancel.type = 'button';
	overflowCancel.textContent = '取消';
	overflowCancel.addEventListener('click', () => {
		overflow.hidden = true;
	});
	row.append(main, more);
	bar.append(row, overflow);
	more.addEventListener('click', () => {
		overflow.hidden = !overflow.hidden;
	});
	document.addEventListener('mousedown', (event) => {
		if (overflow.hidden) return;
		const target = event.target as Node;
		if (overflow.contains(target) || more.contains(target)) return;
		overflow.hidden = true;
	});
	groups.forEach((group) => {
		const wrap = document.createElement('span');
		wrap.className = 'tool-group';
		group.forEach((item) => {
			const button = document.createElement('button');
			button.type = 'button';
			button.title = item.title;
			button.setAttribute('aria-label', item.title);
			button.dataset.name = item.name;
			if (item.text) {
				button.className = 'tool-text';
				button.textContent = item.text;
			} else {
				const icon = document.createElement('i');
				icon.className = item.icon || '';
				button.appendChild(icon);
			}
			if (item.color) {
				button.classList.add('tool-color');
				const swatch = document.createElement('span');
				swatch.className = 'color-swatch';
				const input = document.createElement('input');
				input.type = 'color';
				input.value = '#000000';
				input.className = 'color-input';
				input.tabIndex = -1;
				const caret = document.createElement('span');
				caret.className = 'color-caret';
				caret.title = '文字颜色';
				swatch.style.background = '#000000';
				const useColor = (hex: string) => {
					input.value = hex;
					swatch.style.background = hex;
					editor.chain().focus().setColor(hex).run();
				};
				input.addEventListener('input', () => useColor(input.value));
				input.addEventListener('click', (event) => event.stopPropagation());
				caret.addEventListener('mousedown', (event) => event.stopPropagation());
				caret.addEventListener('click', (event) => {
					event.preventDefault();
					event.stopPropagation();
					openColorMenu(button, useColor, () => {
						swatch.style.background = '#000000';
						editor.chain().focus().unsetColor().run();
					}, () => input.click());
				});
				button.addEventListener('click', (event) => {
					const target = event.target as HTMLElement;
					if (target.classList.contains('color-caret') || target.classList.contains('color-input')) return;
					editor.chain().focus().setColor(input.value).run();
				});
				button.append(swatch, caret, input);
			} else {
				if (item.name === 'mathBlock') button.classList.add('icon-block');
				button.addEventListener('click', () => runCommand(item.name));
			}
			wrap.appendChild(button);
		});
		main.appendChild(wrap);
	});
	const groupWidth = new WeakMap<HTMLElement, number>();
	const layoutToolbar = () => {
		const boxes = ([] as HTMLElement[]).concat(
			Array.prototype.slice.call(main.children),
			Array.prototype.slice.call(overflow.children),
		).filter((node) => node.classList && node.classList.contains('tool-group'));
		const widths = boxes.map((group) => {
			const known = groupWidth.get(group);
			if (known) return known;
			const measured = group.offsetWidth;
			if (measured > 0) groupWidth.set(group, measured);
			return measured;
		});
		const available = row.clientWidth || bar.clientWidth;
		const moreWidth = 26;
		let used = 0;
		let cut = boxes.length;
		for (let i = 0; i < boxes.length; i += 1) {
			const reserve = i < boxes.length - 1 ? moreWidth : 0;
			if (used + widths[i] + reserve > available) {
				cut = i;
				break;
			}
			used += widths[i];
		}
		const wantMore = cut < boxes.length;
		const placed = boxes.every((group, index) => group.parentElement === (index < cut ? main : overflow));
		if (placed && more.hidden === !wantMore) return;
		more.hidden = !wantMore;
		if (!wantMore) overflow.hidden = true;
		boxes.forEach((group, index) => {
			const parent = index < cut ? main : overflow;
			if (group.parentElement !== parent) parent.appendChild(group);
		});
		overflow.appendChild(overflowCancel);
	};
	let layoutQueued = false;
	const queueLayout = () => {
		if (layoutQueued) return;
		layoutQueued = true;
		window.requestAnimationFrame(() => {
			layoutQueued = false;
			layoutToolbar();
		});
	};
	queueLayout();
	if (typeof ResizeObserver === 'function') {
		const observer = new ResizeObserver(() => queueLayout());
		observer.observe(row);
	} else {
		window.addEventListener('resize', queueLayout);
	}
}

function syncToolbar() {
	if (!editor) return;
	const active: Record<string, boolean> = {
		bold: editor.isActive('bold'),
		italic: editor.isActive('italic'),
		highlight: editor.isActive('highlight'),
		strike: editor.isActive('strike'),
		underline: editor.isActive('underline'),
		superscript: editor.isActive('superscript'),
		subscript: editor.isActive('subscript'),
		code: editor.isActive('code'),
		codeBlock: editor.isActive('codeBlock'),
		bullet: editor.isActive('bulletList'),
		ordered: editor.isActive('orderedList'),
		task: editor.isActive('taskList'),
		h1: editor.isActive('heading', { level: 1 }),
		h2: editor.isActive('heading', { level: 2 }),
		h3: editor.isActive('heading', { level: 3 }),
		quote: editor.isActive('blockquote'),
	};
	const buttons = document.querySelectorAll('#toolbar button[data-name]');
	buttons.forEach((node) => {
		const button = node as HTMLButtonElement;
		const name = button.dataset.name || '';
		button.classList.toggle('on', Boolean(active[name]));
	});
}

function bindFindDrag() {
	const bar = $('findbar');
	const handle = document.getElementById('find-drag');
	if (!handle) return;
	let dragging = false;
	let originX = 0;
	let originY = 0;
	let startLeft = 0;
	let startTop = 0;
	handle.addEventListener('mousedown', (event) => {
		if (event.button !== 0) return;
		const box = bar.getBoundingClientRect();
		dragging = true;
		originX = event.clientX;
		originY = event.clientY;
		startLeft = box.left;
		startTop = box.top;
		bar.style.right = 'auto';
		bar.style.left = startLeft + 'px';
		bar.style.top = startTop + 'px';
		event.preventDefault();
	});
	window.addEventListener('mousemove', (event) => {
		if (!dragging) return;
		const maxLeft = Math.max(0, window.innerWidth - bar.offsetWidth);
		const maxTop = Math.max(0, window.innerHeight - 24);
		const left = Math.min(maxLeft, Math.max(0, startLeft + event.clientX - originX));
		const top = Math.min(maxTop, Math.max(0, startTop + event.clientY - originY));
		bar.style.left = left + 'px';
		bar.style.top = top + 'px';
	});
	window.addEventListener('mouseup', () => {
		dragging = false;
	});
}

function bindFind() {
	bindFindDrag();
	const query = $('find-q') as HTMLInputElement;
	const replacement = $('find-r') as HTMLInputElement;
	query.addEventListener('input', () => dropFindResults());
	['find-case', 'find-word', 'find-selection'].forEach((id) => {
		const box = document.getElementById(id);
		if (box) box.addEventListener('change', () => dropFindResults());
	});
	$('find-go').addEventListener('click', () => stepFind(true));
	$('find-from-start').addEventListener('click', () => stepFind(true, true));
	$('find-options').addEventListener('click', () => {
		const menu = document.getElementById('find-option-menu');
		if (menu) menu.hidden = !menu.hidden;
	});
	const optionMenu = document.getElementById('find-option-menu');
	if (optionMenu && !document.getElementById('find-option-cancel')) {
		const optionCancel = document.createElement('button');
		optionCancel.id = 'find-option-cancel';
		optionCancel.type = 'button';
		optionCancel.textContent = '取消';
		optionCancel.addEventListener('click', () => {
			optionMenu.hidden = true;
		});
		optionMenu.appendChild(optionCancel);
	}
	$('find-prev').addEventListener('click', () => stepFind(false));
	$('find-next').addEventListener('click', () => stepFind(true));
	$('replace-one').addEventListener('click', () => {
		if (!query.value) return;
		if (query.value !== armedQuery || !matches.length) {
			collectMatches(query.value);
			armedQuery = query.value;
			const origin = editor.state.selection.from;
			const index = matches.findIndex((match) => match.to > origin);
			matchIndex = index < 0 ? 0 : index;
		}
		const match = matches[matchIndex];
		if (!match) {
			paintFind(true);
			query.focus();
			return;
		}
		const next = replacement.value;
		const scope = findScope ? { from: findScope.from, to: findScope.to } : null;
		const mapping = replaceMatches([match], next);
		const mapped = scope ? { from: mapping.map(scope.from, -1), to: mapping.map(scope.to, 1) } : null;
		const after = mapping.map(match.to, 1);
		collectMatches(query.value, mapped);
		armedQuery = query.value;
		const index = matches.findIndex((item) => item.from >= after);
		matchIndex = index < 0 ? 0 : index;
		paintFind(false);
		const picked = matches[matchIndex];
		if (picked) {
			try {
				editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, picked.from, picked.to)).scrollIntoView());
			} catch (_error) {
				/* 替换后的位置已经对不上 */
			}
		}
		query.focus();
	});
	$('replace-all').addEventListener('click', () => {
		const needle = query.value;
		if (!needle) return;
		if (needle !== armedQuery || !matches.length) {
			collectMatches(needle);
			armedQuery = needle;
		}
		const next = replacement.value;
		const count = matches.length;
		const items = matches.slice();
		if (count) replaceMatches(items, next);
		armedQuery = '';
		findScope = null;
		matches = [];
		matchIndex = 0;
		paintFind();
		setStatus('已替换 ' + count + ' 处。');
		query.focus();
	});
	$('find-close').addEventListener('click', () => closeFind());
	window.addEventListener('keydown', (event) => {
		if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && (event.key === 'f' || event.key === 'F')) {
			event.preventDefault();
			event.stopPropagation();
			openFind();
			return;
		}
		if ($('findbar').hidden || !$('overlay').hidden) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			closeFind();
			return;
		}
		if (event.key !== 'Enter' || event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.isComposing || event.keyCode === 229) return;
		const target = event.target as HTMLElement;
		if (!target || (target.id !== 'find-q' && target.id !== 'find-r')) return;
		swallowEditorEnter = true;
		event.preventDefault();
		event.stopPropagation();
		stepFind(!event.shiftKey);
		window.setTimeout(() => {
			swallowEditorEnter = false;
		}, 0);
	}, true);
}

function bindFiles() {
	const input = $('file') as HTMLInputElement;
	input.addEventListener('change', () => {
		const started = noteId;
		const picked: File[] = [];
		if (input.files) {
			for (let i = 0; i < input.files.length; i += 1) picked.push(input.files[i]);
		}
		input.value = '';
		if (picked.length) enqueuePaste(() => insertFiles(picked, started));
	});
	const surface = $('editor');
	surface.addEventListener('dragover', (event) => event.preventDefault(), true);
	surface.addEventListener('drop', (event) => {
		const list = event.dataTransfer && event.dataTransfer.files;
		if (!list || !list.length) return;
		event.preventDefault();
		event.stopPropagation();
		const started = noteId;
		const dropped: File[] = [];
		for (let i = 0; i < list.length; i += 1) dropped.push(list[i]);
		enqueuePaste(() => insertFiles(dropped, started));
	}, true);
	document.addEventListener('keydown', (event) => {
		if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'v') plainPaste = true;
	}, true);
	surface.addEventListener('paste', (event) => {
		event.preventDefault();
		event.stopPropagation();
		if (editor) {
			const sel = editor.state.selection as any;
			const onCode = sel.node && sel.node.type.name === 'codeBlock';
			const inCode = sel.$from && sel.$from.parent && sel.$from.parent.type.name === 'codeBlock';
			if (onCode || inCode) return;
		}
		const started = noteId;
		const asText = plainPaste;
		plainPaste = false;
		const data = event.clipboardData;
		const text = data ? data.getData('text/plain') || '' : '';
		const html = asText ? '' : clipboardHtmlFragment(data ? data.getData('text/html') || '' : '');
		const images = imageFilesFrom(data);
		const files: File[] = [];
		if (data && data.files) {
			for (let i = 0; i < data.files.length; i += 1) files.push(data.files[i]);
		}
		if (asText) {
			enqueuePaste(async () => {
				if (!editor || noteId !== started) return;
				const plain = markdownToPlain(text);
				if (plain) editor.chain().focus().insertContent(plainTextToHtml(plain)).run();
			});
			return;
		}
		enqueuePaste(() => handlePaste(started, text, html, images, files));
	}, true);
}

function markdownToPlain(markdown: string): string {
	const holder = document.createElement('div');
	holder.innerHTML = markdownToHtml(markdown);
	return holder.innerText || holder.textContent || '';
}

function syncTableBar() {
	let bar = document.getElementById('tablebar');
	if (!bar) {
		bar = document.createElement('div');
		bar.id = 'tablebar';
		bar.hidden = true;
		const actions: Array<[string, () => void]> = [
			['表格属性', () => openTableProps()],
			['删除表格', () => editor.chain().focus().deleteTable().run()],
			['在上方插入', () => editor.chain().focus().addRowBefore().run()],
			['在下方插入', () => editor.chain().focus().addRowAfter().run()],
			['删除行', () => editor.chain().focus().deleteRow().run()],
			['在左侧插入', () => editor.chain().focus().addColumnBefore().run()],
			['在右侧插入', () => editor.chain().focus().addColumnAfter().run()],
			['删除列', () => editor.chain().focus().deleteColumn().run()],
		];
		actions.forEach((action) => {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = action[0];
			button.addEventListener('click', () => action[1]());
			bar.appendChild(button);
		});
		document.body.appendChild(bar);
	}
	if (!editor || !editor.isActive('table')) {
		bar.hidden = true;
		return;
	}
	const coords = editor.view.coordsAtPos(editor.state.selection.from);
	bar.hidden = false;
	bar.style.left = Math.max(8, coords.left) + 'px';
	bar.style.top = Math.max(8, coords.bottom + 4) + 'px';
}

function currentTable(): { node: any; pos: number } | null {
	if (!editor) return null;
	const $from = editor.state.selection.$from;
	for (let depth = $from.depth; depth > 0; depth -= 1) {
		const node = $from.node(depth);
		if (node.type.name === 'table') return { node, pos: $from.before(depth) };
	}
	return null;
}

function paintTableChrome(view: any) {
	if (!view || !view.dom) return;
	const tables = view.dom.querySelectorAll('table');
	let index = 0;
	view.state.doc.descendants((node: any) => {
		if (node.type.name !== 'table') return;
		const el = tables[index] as HTMLTableElement | undefined;
		index += 1;
		if (!el) return;
		const attrs = node.attrs || {};
		const width = cssSize(attrs.tableWidth);
		const height = cssSize(attrs.tableHeight);
		const border = cssSize(attrs.border);
		const padding = cssSize(attrs.cellpadding);
		const spacing = cssSize(attrs.cellspacing);
		if (width) el.style.width = width;
		if (height) el.style.height = height;
		else el.style.removeProperty('height');
		if (border) el.style.borderWidth = border;
		else el.style.removeProperty('border-width');
		if (attrs.borderStyle) el.style.borderStyle = String(attrs.borderStyle);
		else el.style.removeProperty('border-style');
		if (attrs.borderColor) el.style.borderColor = String(attrs.borderColor);
		else el.style.removeProperty('border-color');
		if (attrs.backgroundColor) el.style.backgroundColor = String(attrs.backgroundColor);
		else el.style.removeProperty('background-color');
		if (attrs.align === 'left' || attrs.align === 'right') el.style.float = String(attrs.align);
		else el.style.removeProperty('float');
		if (attrs.align === 'center') {
			el.style.marginLeft = 'auto';
			el.style.marginRight = 'auto';
		} else {
			el.style.removeProperty('margin-left');
			el.style.removeProperty('margin-right');
		}
		if (spacing) {
			el.style.borderCollapse = 'separate';
			el.style.borderSpacing = spacing;
			el.setAttribute('cellspacing', String(attrs.cellspacing));
		} else {
			el.style.removeProperty('border-collapse');
			el.style.removeProperty('border-spacing');
			el.removeAttribute('cellspacing');
		}
		if (attrs.cellpadding) el.setAttribute('cellpadding', String(attrs.cellpadding));
		else el.removeAttribute('cellpadding');
		el.querySelectorAll('td, th').forEach((cell) => {
			const item = cell as HTMLElement;
			if (border) item.style.borderWidth = border;
			else item.style.removeProperty('border-width');
			if (attrs.borderStyle) item.style.borderStyle = String(attrs.borderStyle);
			else item.style.removeProperty('border-style');
			if (attrs.borderColor) item.style.borderColor = String(attrs.borderColor);
			else item.style.removeProperty('border-color');
			if (padding) item.style.padding = padding;
			else item.style.removeProperty('padding');
		});
		if (attrs.caption) el.setAttribute('data-caption', String(attrs.caption));
		else el.removeAttribute('data-caption');
	});
}

function field(labelText: string, value: string): { label: HTMLLabelElement; input: HTMLInputElement } {
	const label = document.createElement('label');
	label.textContent = labelText;
	const input = document.createElement('input');
	input.value = value || '';
	label.appendChild(input);
	return { label, input };
}

function openTableProps() {
	const found = currentTable();
	if (!found || !editor) return;
	const attrs = found.node.attrs || {};
	const pos = found.pos;
	const overlay = $('overlay');
	overlay.hidden = false;
	overlay.innerHTML = '';
	const box = document.createElement('div');
	box.className = 'dialog';
	const heading = document.createElement('div');
	heading.textContent = '表格属性';
	const width = field('宽', attrs.tableWidth || '');
	const height = field('高', attrs.tableHeight || '');
	const spacing = field('单元格外间距', attrs.cellspacing || '');
	const padding = field('单元格内边距', attrs.cellpadding || '');
	const border = field('边框宽度', attrs.border || '');
	const advanced = document.createElement('div');
	advanced.textContent = '高级';
	const borderStyleLabel = document.createElement('label');
	borderStyleLabel.textContent = '边框样式';
	const borderStyle = document.createElement('select');
	[['', '选择...'], ['solid', '实线'], ['dotted', '点状'], ['dashed', '虚线'], ['double', '双线'], ['groove', '凹槽'], ['ridge', '垄状'], ['inset', '嵌入'], ['outset', '外凸'], ['none', '无'], ['hidden', '隐藏']].forEach((item) => {
		const option = document.createElement('option');
		option.value = item[0];
		option.textContent = item[1];
		if ((attrs.borderStyle || '') === item[0]) option.selected = true;
		borderStyle.appendChild(option);
	});
	borderStyleLabel.appendChild(borderStyle);
	const borderColor = field('边框颜色', attrs.borderColor || '');
	const background = field('背景色', attrs.backgroundColor || '');
	const captionLabel = document.createElement('label');
	const captionToggle = document.createElement('input');
	captionToggle.type = 'checkbox';
	captionToggle.checked = Boolean(attrs.caption);
	captionLabel.append(captionToggle, document.createTextNode('显示标题'));
	const caption = field('标题', attrs.caption || '');
	const alignLabel = document.createElement('label');
	alignLabel.textContent = '对齐方式';
	const align = document.createElement('select');
	[['','无'], ['left','左对齐'], ['center','居中'], ['right','右对齐']].forEach((item) => {
		const option = document.createElement('option');
		option.value = item[0];
		option.textContent = item[1];
		if ((attrs.align || '') === item[0]) option.selected = true;
		align.appendChild(option);
	});
	alignLabel.appendChild(align);
	const row = document.createElement('div');
	row.className = 'dialog-row';
	const ok = document.createElement('button');
	ok.type = 'button';
	ok.textContent = '保存';
	const cancel = document.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '取消';
	row.append(ok, cancel);
	box.append(heading, width.label, height.label, spacing.label, padding.label, border.label, captionLabel, caption.label, alignLabel, advanced, borderStyleLabel, borderColor.label, background.label, row);
	overlay.appendChild(box);
	width.input.focus();
	const finish = (save: boolean) => {
		overlay.hidden = true;
		overlay.innerHTML = '';
		if (!save) return;
		const node = editor.state.doc.nodeAt(pos);
		if (!node || node.type.name !== 'table') return;
		const text = (value: string) => value.trim() || null;
		editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {
			...node.attrs,
			tableWidth: text(width.input.value),
			tableHeight: text(height.input.value),
			cellspacing: text(spacing.input.value),
			cellpadding: text(padding.input.value),
			border: text(border.input.value),
			borderStyle: borderStyle.value || null,
			borderColor: text(borderColor.input.value),
			backgroundColor: text(background.input.value),
			align: align.value || null,
			caption: captionToggle.checked ? text(caption.input.value) : null,
		}));
		paintTableChrome(editor.view);
	};
	ok.addEventListener('click', () => finish(true));
	cancel.addEventListener('click', () => finish(false));
	box.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') finish(true);
		if (event.key === 'Escape') finish(false);
	});
}

function isImageNode(node: any) {
	return Boolean(node && node.type && node.type.name === 'image');
}

function clearCheckedOnEmptyTask(view: any) {
	const sel = view.state.selection;
	if (!sel || sel.node) return;
	const $from = sel.$from;
	for (let depth = $from.depth; depth > 0; depth -= 1) {
		const node = $from.node(depth);
		if (!node || node.type.name !== 'taskItem') continue;
		if (!node.attrs.checked || node.textContent.replace(/\u200b/g, '').trim() !== '') return;
		const pos = $from.before(depth);
		view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: false }));
		return;
	}
}

let lastKeyWasEscape = false;

function insideListOrTable($from: any): boolean {
	for (let depth = $from.depth; depth > 0; depth -= 1) {
		const name = $from.node(depth).type.name;
		if (name === 'listItem' || name === 'taskItem' || name === 'bulletList' || name === 'orderedList' || name === 'taskList' || name === 'table' || name === 'tableCell' || name === 'tableHeader' || name === 'tableRow') return true;
	}
	return false;
}

function handleEditorTab(view: any, event: KeyboardEvent): boolean {
	if (event.key === 'Escape' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
		lastKeyWasEscape = true;
		return false;
	}
	if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) {
		if (event.key !== 'Shift') lastKeyWasEscape = false;
		return false;
	}
	if (lastKeyWasEscape) {
		lastKeyWasEscape = false;
		return false;
	}
	const selection = view.state.selection;
	const $from = selection.$from;
	if (selection.node && selection.node.type.name === 'codeBlock') return true;
	if (insideListOrTable($from)) return false;
	if ($from.parent.type.name === 'codeBlock') return true;
	if (event.shiftKey) {
		if (!selection.empty) return false;
		const before = $from.parent.textBetween(0, $from.parentOffset, '', '');
		let cut = 0;
		for (let i = before.length - 1; i >= 0 && cut < 8; i -= 1) {
			const ch = before.charAt(i);
			if (ch !== ' ' && ch !== '\u00a0' && ch !== '\t') break;
			cut += 1;
		}
		if (!cut) return false;
		view.dispatch(view.state.tr.delete($from.pos - cut, $from.pos));
		return true;
	}
	view.dispatch(view.state.tr.insertText('\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0', selection.from, selection.to));
	return true;
}

function isHardBreak(node: any) {
	return !!(node && node.type && node.type.spec && node.type.spec.linebreakReplacement);
}

function caretDocPos(view: any, node: Node | null, offset: number) {
	if (!node) return null;
	if (node.nodeType === 3) {
		const desc = (node as any).pmViewDesc;
		if (desc && typeof desc.posAtStart === 'number') return desc.posAtStart + offset;
	}
	try {
		return view.posAtDOM(node, offset, 1);
	} catch (_error) {
		return null;
	}
}

// 段首 Shift+Enter 空行前面，ProseMirror 会插一张零宽 img。
// 下箭头时它先把光标挪过这张图（文档位置没变），浏览器再走一格，两步叠成跳过下一行文字。
// 这里自己按行移动，直到文档位置真正改变，算作用户的这一下。
function moveOffEmptyBreak(view: any, event: KeyboardEvent) {
	if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return false;
	if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
	const sel = view.state.selection;
	if (!(sel instanceof TextSelection)) return false;
	if (!sel.empty && !event.shiftKey) return false;
	const $head = view.state.doc.resolve(sel.head);
	if (!$head.parent.isTextblock) return false;
	if (!isHardBreak($head.nodeAfter) || ($head.nodeBefore && !isHardBreak($head.nodeBefore))) return false;
	const domSel = view.domSelection() as Selection & { modify?: (alter: string, direction: string, granularity: string) => void };
	if (!domSel || typeof domSel.modify !== 'function' || domSel.rangeCount === 0) return false;
	const dir = event.key === 'ArrowDown' ? 'forward' : 'backward';
	const origin = sel.head;
	let head = origin;
	for (let step = 0; step < 4 && head === origin; step += 1) {
		domSel.modify('move', dir, 'line');
		const next = caretDocPos(view, domSel.focusNode, domSel.focusOffset);
		if (next == null || next < 0) break;
		head = next;
	}
	if (head === origin) return true;
	const anchor = event.shiftKey ? sel.anchor : head;
	let nextSel;
	try {
		nextSel = TextSelection.create(view.state.doc, anchor, head);
	} catch (_error) {
		return true;
	}
	view.dispatch(view.state.tr.setSelection(nextSel).scrollIntoView());
	return true;
}

function movePastImage(view: any, event: KeyboardEvent) {
	const sel = view.state.selection;
	const dir = event.key === 'ArrowRight' ? 1 : -1;
	if (sel.node && isImageNode(sel.node)) {
		const pos = dir > 0 ? sel.to : sel.from;
		const anchor = event.shiftKey ? (dir > 0 ? sel.from : sel.to) : pos;
		view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, pos)).scrollIntoView());
		return true;
	}
	const $head = view.state.doc.resolve(sel.head);
	const neighbor = dir > 0 ? $head.nodeAfter : $head.nodeBefore;
	if (!isImageNode(neighbor)) return false;
	const target = dir > 0 ? sel.head + neighbor.nodeSize : sel.head - neighbor.nodeSize;
	const anchor = event.shiftKey ? sel.anchor : target;
	view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, target)).scrollIntoView());
	return true;
}

function rootParagraph($from: any): boolean {
	return $from.parent.type.name === 'paragraph';
}

function blockPattern(text: string): { kind: string; level?: number; rest: string } | null {
	const normalized = text.replace(/\u00a0/g, ' ');
	if (normalized === '---' || normalized === '***' || normalized === '___') return { kind: 'rule', rest: '' };
	const trimmedLength = normalized.trim().length;
	const starts: Array<{ start: string; kind: string; level?: number }> = [
		{ start: '######', kind: 'heading', level: 6 },
		{ start: '#####', kind: 'heading', level: 5 },
		{ start: '####', kind: 'heading', level: 4 },
		{ start: '###', kind: 'heading', level: 3 },
		{ start: '##', kind: 'heading', level: 2 },
		{ start: '#', kind: 'heading', level: 1 },
		{ start: '1.', kind: 'ordered' },
		{ start: '*', kind: 'bullet' },
		{ start: '-', kind: 'bullet' },
	];
	for (const item of starts) {
		if (normalized.indexOf(item.start) !== 0) continue;
		if ((item.start === '*' || item.start === '-') && normalized.charAt(item.start.length) === item.start) continue;
		if (trimmedLength === item.start.length) return null;
		let rest = normalized.slice(item.start.length);
		if (/^\s[^\s]/.test(rest)) rest = rest.slice(1);
		return { kind: item.kind, level: item.level, rest: rest };
	}
	return null;
}

function inlinePattern(before: string): { from: number; content: string; kind: string } | null {
	const rules = [
		{ start: '**', end: '**', kind: 'bold' },
		{ start: '==', end: '==', kind: 'highlight' },
		{ start: '`', end: '`', kind: 'code' },
		{ start: '*', end: '*', kind: 'italic' },
		{ start: '$', end: '$', kind: 'math' },
	];
	for (const rule of rules) {
		if (!before.endsWith(rule.end)) continue;
		if (rule.kind === 'italic' && before.endsWith('**')) continue;
		const endAt = before.length - rule.end.length;
		const region = before.slice(0, endAt);
		let open = region.lastIndexOf(rule.start);
		if (rule.kind === 'italic') {
			while (open >= 0 && (region.charAt(open - 1) === '*' || region.charAt(open + 1) === '*')) {
				open = region.lastIndexOf('*', open - 1);
			}
		}
		if (open < 0) continue;
		const content = region.slice(open + rule.start.length);
		if (!content || content.indexOf('\n') >= 0) continue;
		return { from: open, content: content, kind: rule.kind };
	}
	return null;
}

function writeInline(view: any, from: number, before: string, match: { from: number; content: string; kind: string }, typed: string) {
	const start = from - (before.length - match.from);
	const schema = view.state.schema;
	let node: any;
	if (match.kind === 'math') node = schema.nodes.mathInline.create({ tex: match.content });
	else {
		const markName = match.kind === 'bold' ? 'strong' : match.kind;
		const markType = schema.marks[markName];
		if (!markType) return false;
		node = schema.text(match.content, [markType.create()]);
	}
	const trigger = typed ? schema.text(typed) : null;
	let tr = view.state.tr.replaceWith(start, from, node);
	if (trigger) tr = tr.insert(start + node.nodeSize, trigger);
	view.dispatch(tr);
	return true;
}

function writeBlock(view: any, rest: string, kind: string, level?: number) {
	const $from = view.state.selection.$from;
	const start = $from.start();
	const end = $from.end();
	let tr = view.state.tr.insertText(rest, start, end);
	if (kind === 'heading' && level) {
		const mapped = tr.mapping.map($from.before());
		tr = tr.setBlockType(mapped, mapped + 1, view.state.schema.nodes.heading, { level: level });
	}
	view.dispatch(tr);
	if (kind === 'bullet') editor.chain().focus().toggleBulletList().run();
	if (kind === 'ordered') editor.chain().focus().toggleOrderedList().run();
}

function writeRule(view: any) {
	const $from = view.state.selection.$from;
	const from = $from.before();
	const to = $from.after();
	const rule = view.state.schema.nodes.horizontalRule.create();
	const paragraph = view.state.schema.nodes.paragraph.create();
	const tr = view.state.tr.replaceWith(from, to, [rule, paragraph]);
	tr.setSelection(TextSelection.create(tr.doc, from + rule.nodeSize + 1));
	view.dispatch(tr.scrollIntoView());
}

function newlineAfterPattern() {
	if (editor.isActive('heading')) {
		editor.chain().focus().splitBlock().setParagraph().run();
		return;
	}
	if (editor.isActive('bulletList') || editor.isActive('orderedList')) {
		editor.chain().focus().splitListItem('listItem').run();
		return;
	}
	editor.chain().focus().splitBlock().run();
}

function officialPatterns(): Plugin {
	return new Plugin({
		key: new PluginKey('officialPatterns'),
		props: {
			handleClick(_view, _pos, event) {
				if (correctCaretAboveImage(event as MouseEvent)) return true;
				if (!event.ctrlKey && !event.metaKey) return false;
				const target = event.target as HTMLElement | null;
				const anchor = target && target.closest ? target.closest('a') : null;
				const href = anchor ? anchor.getAttribute('href') || '' : '';
				if (!href) return false;
				event.preventDefault();
				void openHref(href);
				return true;
			},
			handleTextInput(view, from, to, text) {
				const selected = (view.state.selection as any).node;
				const $from = view.state.doc.resolve(from);
				if ((selected && selected.type.name === 'codeBlock') || $from.parent.type.name === 'codeBlock') return true;
				if (!patternsEnabled) return false;
				if (from !== to || text.length !== 1) return false;
				if (!$from.parent.isTextblock) return false;
				if ($from.parent.type.name === 'codeBlock') return true;
				if ($from.marks().some((mark) => mark.type.name === 'code')) return false;
				const triggers = ' ,.;:!?';
				if (triggers.indexOf(text) < 0) return false;
				const before = $from.parent.textBetween(0, $from.parentOffset, '', '');
				const after = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, '', '');
				const inline = inlinePattern(before);
				if (inline) return writeInline(view, from, before, inline, text);
				if (text === ' ' && !after && rootParagraph($from) && $from.depth === 1) {
					const block = blockPattern(before);
					if (block && block.kind === 'rule') {
						writeRule(view);
						return true;
					}
				}
				return false;
			},
			handleKeyDown(view, event) {
				if (event.altKey && event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
					const href = editor.getAttributes('link').href || '';
					if (!href) return false;
					event.preventDefault();
					void openHref(href);
					return true;
				}
				const selectedBlock = (view.state.selection as any).node;
				if (selectedBlock && selectedBlock.type.name === 'codeBlock') {
					if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
						openCodeDialog(String(selectedBlock.attrs.language || ''), selectedBlock.textContent || '', false, {
							from: view.state.selection.from,
							to: view.state.selection.to,
						}, false);
						return true;
					}
					if (event.key === 'Backspace' || event.key === 'Delete') return false;
					if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return true;
				}
				if (view.state.selection.$from.parent.type.name === 'codeBlock') {
					if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
						const $code = view.state.selection.$from;
						openCodeDialog(String($code.parent.attrs.language || ''), $code.parent.textContent || '', false, {
							from: $code.before(),
							to: $code.after(),
						}, false);
						return true;
					}
					if (event.key === 'Backspace' || event.key === 'Delete' || (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey)) return true;
				}
				if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return false;
				if (!patternsEnabled) return false;
				if (swallowEditorEnter) return false;
				const selection = view.state.selection;
				if (!selection.empty) return false;
				const $from = selection.$from;
				if (!$from.parent.isTextblock) return false;
				if ($from.parent.type.name === 'codeBlock') {
					openCodeDialog(String($from.parent.attrs.language || ''), $from.parent.textContent, false, {
						from: $from.before($from.depth),
						to: $from.after($from.depth),
					}, false);
					return true;
				}
				const before = $from.parent.textBetween(0, $from.parentOffset, '', '');
				const after = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, '', '');
				const inline = inlinePattern(before);
				const block = rootParagraph($from) && !after ? blockPattern($from.parent.textContent.replace(/\u00a0/g, ' ')) : null;
				if (!inline && !block) return false;
				if (block && block.kind === 'rule') {
					if ($from.depth !== 1) return false;
					writeRule(view);
					return true;
				}
				if (block) writeBlock(view, block.rest, block.kind, block.level);
				else if (inline) writeInline(view, selection.from, before, inline, '');
				newlineAfterPattern();
				return true;
			},
		},
	});
}

function bindDismissEscape() {
	document.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
		const overlay = document.getElementById('overlay');
		if (overlay && !overlay.hidden) return;
		const overflow = document.getElementById('toolbar-overflow');
		if (overflow && !overflow.hidden) {
			event.preventDefault();
			event.stopPropagation();
			overflow.hidden = true;
			return;
		}
		if (colorMenu && !colorMenu.hidden) {
			event.preventDefault();
			event.stopPropagation();
			closeColorMenu();
			return;
		}
		const options = document.getElementById('find-option-menu');
		if (options && !options.hidden) {
			event.preventDefault();
			event.stopPropagation();
			options.hidden = true;
		}
	}, true);
}

export function startEditor() {
	bindDismissEscape();
	buildToolbar();
	bindFind();
	bindFiles();
	const FindKey = Extension.create({
		name: 'findKey',
		addKeyboardShortcuts() {
			return {
				'Mod-f': () => openFind(),
				'Mod-k': () => { void insertLink(); return true; },
				'Mod-Alt-Minus': () => editor.chain().focus().toggleBulletList().run(),
				'Shift-Alt-l': () => { void insertNoteLink(); return true; },
				'Mod-Shift-t': () => { void insertDateTime(); return true; },
				'Mod-Shift-7': () => editor.chain().focus().toggleOrderedList().run(),
				'Mod-Shift-8': () => editor.chain().focus().toggleBulletList().run(),
				'Mod-Shift-9': () => editor.chain().focus().toggleTaskList().run(),
			};
		},
		addProseMirrorPlugins() {
			return [
				officialPatterns(),
				new Plugin({
					key: new PluginKey('headingIds'),
					appendTransaction(transactions, _old, state) {
						if (!transactions.some((tr) => tr.docChanged)) return null;
						const tr = state.tr;
						const seen: Record<string, number> = {};
						let changed = false;
						state.doc.descendants((node: any, pos: number) => {
							if (node.type.name !== 'heading') return;
							const base = slugify(node.textContent);
							const count = seen[base] || 0;
							seen[base] = count + 1;
							const id = count ? base + '-' + (count + 1) : base;
							if (node.attrs.id !== id) {
								tr.setNodeMarkup(pos, undefined, { ...node.attrs, id: id });
								changed = true;
							}
						});
						return changed ? tr : null;
					},
				}),
				new Plugin({
					key: findKey,
					state: {
						init() {
							return { matches: [] as Match[], index: -1 };
						},
						apply(tr, value) {
							const meta = tr.getMeta(findKey);
							if (meta) return meta;
							if (!tr.docChanged) return value;
							if (!armedQuery || !value.matches || !value.matches.length) return { matches: [], index: -1 };
							const next = remapFindMatches(tr.doc, tr.mapping, value.matches, value.index, armedQuery, {
								matchCase: findMatchCase(),
								wholeWord: findWholeWord(),
								scope: findScope,
								wordEdge: wordEdge,
							});
							matches = next.matches;
							matchIndex = next.matches.length ? next.index : 0;
							findScope = next.scope;
							matchDoc = tr.doc;
							return { matches: next.matches, index: next.matches.length ? next.index : -1 };
						},
					},
					props: {
						decorations(state) {
							const value = findKey.getState(state);
							if (!value || !value.matches || !value.matches.length) return null;
							const max = state.doc.content.size;
							const marks: any[] = [];
							value.matches.forEach((match: Match, index: number) => {
								if (match.from < 0 || match.to > max || match.from >= match.to) return;
								try {
									marks.push(Decoration.inline(match.from, match.to, {
										class: index === value.index ? 'find-current' : 'find-hit',
									}));
								} catch (_error) {
									/* 跨节点的范围不能画成行内高亮 */
								}
							});
							if (!marks.length) return null;
							return DecorationSet.create(state.doc, marks);
						},
					},
				}),
				new Plugin({
					key: new PluginKey('imageCursor'),
					props: {
						handleKeyDown(view, event) {
							if (handleEditorTab(view, event)) return true;
							if (event.key === 'Enter' && swallowEditorEnter) return true;
							if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing) {
								window.setTimeout(() => clearCheckedOnEmptyTask(view), 0);
							}
							if (moveOffEmptyBreak(view, event)) return true;
							if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return false;
							if (event.altKey || event.ctrlKey || event.metaKey) return false;
							return movePastImage(view, event);
						},
					},
					appendTransaction(trs, oldState, newState) {
						const sel = newState.selection as any;
						if (!isImageNode(sel.node)) return null;
						if (trs.some((tr) => tr.getMeta('pointer') || tr.getMeta('image-keep'))) return null;
						const old = oldState.selection as any;
						if (isImageNode(old.node)) return null;
						const pos = sel.from >= old.from ? sel.to : sel.from;
						return newState.tr.setSelection(TextSelection.create(newState.doc, pos));
					},
				}),
			];
		},
	});
	editor = new Editor({
		element: $('editor'),
		content: '<p></p>',
		extensions: [
			StarterKit.configure({ heading: false, code: false, codeBlock: false, horizontalRule: false }),
			JoplinHeading.configure({ levels: [1, 2, 3, 4, 5, 6] }),
			JoplinHr,
			JoplinCode,
			JoplinCodeBlock,
			JoplinUnderline,
			Highlight,
			TextStyle,
			Color,
			Subscript,
			Superscript,
			JoplinLink.configure({
				openOnClick: false,
				autolink: false,
				HTMLAttributes: { target: null, rel: null, class: null },
			}),
			Placeholder.configure({ placeholder: '在这里写' }),
			JoplinTable.configure({ resizable: true }),
			TableRow,
			TableHeader,
			TableCell,
			JoplinTaskList,
			JoplinTaskItem.configure({ nested: true }),
			LazyImage,
			MathInline,
			MathBlock,
			FindKey,
		],
		editorProps: {
			attributes: { spellcheck: 'true' },
			handleScrollToSelection() {
				return suppressSelectionScroll();
			},
		},
	});
	bindClipboard();
	bindMediaMenu();
	bindFullCopy();
	bindOutsideDragSelect();
	try {
		document.execCommand('enableObjectResizing', false, 'false');
		document.execCommand('enableInlineTableEditing', false, 'false');
	} catch (_error) {
		/* 拦不住时，图片本身不接收鼠标，浏览器画不出自己的调整框 */
	}
	editor.on('update', () => {
		if (applying) return;
		scheduleSave();
		const bar = document.getElementById('findbar');
		if (!bar || bar.hidden || !armedQuery) return;
		syncFindButtons();
	});
	editor.on('update', () => {
		paintTableChrome(editor.view);
	});
	editor.on('selectionUpdate', () => {
		syncToolbar();
		syncImageSelection(editor.view);
		paintTableChrome(editor.view);
		syncTableBar();
		schedulePlace();
	});
	const scroller = document.getElementById('editor');
	if (scroller) scroller.addEventListener('scroll', () => schedulePlace(), { passive: true });
	editor.on('transaction', () => syncToolbar());
	const api = (window as any).webviewApi;
	if (api && typeof api.onMessage === 'function') {
		api.onMessage((event: any) => {
			const message = event && event.message && typeof event.message === 'object' ? event.message : event;
			if (message && message.type === 'dragWheel') {
				if (!buttonHeldInEditor) return;
				applyHeldWheel(Number(message.deltaY), Number(message.deltaMode) || 0);
				return;
			}
			if (message && message.type === 'dragHoldEnd') {
				buttonHeldInEditor = false;
				if (outsideDrag) finishOutsideSelect(outsideDrag.x, outsideDrag.y, false);
				return;
			}
			if (message && message.type === 'fullCopy') {
				if (message.action === 'copy') fullCopy();
				else if (message.action === 'cut') fullCut();
				else if (message.action === 'paste') fullPaste();
				return;
			}
			if (message && message.type === 'menuEdit') {
				applyMenuEdit(message);
				return;
			}
			if (!message || message.type !== 'note' || typeof message.body !== 'string') return;
			closeMediaMenu();
			loadNote(String(message.noteId || ''), message.body, message, message.source === 'selection' ? 'selection' : 'update');
		});
	}
	void post({ type: 'ready' }).then((result) => {
		if (result) applyAppearance(result);
		if (result && result.ok && typeof result.body === 'string') {
			loadNote(String(result.noteId || ''), result.body, result, 'selection');
			return;
		}
		setStatus('没有拿到这篇笔记。');
	}).catch(() => {
		setStatus('还没有连上 Joplin。');
	});
}
