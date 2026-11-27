import { Node, mergeAttributes } from '@tiptap/core';

const katex = require('katex');

function renderTex(dom: HTMLElement, tex: string, displayMode: boolean) {
	dom.textContent = '';
	try {
		katex.render(tex || '', dom, { throwOnError: false, displayMode: displayMode });
	} catch (_error) {
		dom.textContent = tex || '';
	}
}

export const MathInline = Node.create({
	name: 'mathInline',
	group: 'inline',
	inline: true,
	atom: true,

	addAttributes() {
		return { tex: { default: '' } };
	},

	parseHTML() {
		return [{
			tag: 'span[data-math-inline]',
			getAttrs: (element) => ({ tex: (element as HTMLElement).getAttribute('data-math-inline') || '' }),
		}];
	},

	renderHTML({ HTMLAttributes }) {
		return ['span', mergeAttributes({ 'data-math-inline': HTMLAttributes.tex || '' })];
	},

	addNodeView() {
		return ({ node }) => {
			const dom = document.createElement('span');
			dom.className = 'math-inline';
			dom.contentEditable = 'false';
			renderTex(dom, node.attrs.tex, false);
			return { dom: dom };
		};
	},
});

export const MathBlock = Node.create({
	name: 'mathBlock',
	group: 'block',
	atom: true,

	addAttributes() {
		return { tex: { default: '' } };
	},

	parseHTML() {
		return [{
			tag: 'div[data-math-block]',
			getAttrs: (element) => ({ tex: (element as HTMLElement).getAttribute('data-math-block') || '' }),
		}];
	},

	renderHTML({ HTMLAttributes }) {
		return ['div', mergeAttributes({ 'data-math-block': HTMLAttributes.tex || '' })];
	},

	addNodeView() {
		return ({ node }) => {
			const dom = document.createElement('div');
			dom.className = 'math-block';
			dom.contentEditable = 'false';
			renderTex(dom, node.attrs.tex, true);
			return { dom: dom };
		};
	},
});
