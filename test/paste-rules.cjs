'use strict';

const assert = require('assert');
const paste = require('../src/webview/paste');

assert.strictEqual(paste.htmlDocIsImageOnly('<html><body><img src="a.png"></body></html>'), true);
assert.strictEqual(paste.htmlDocIsImageOnly('<img src="a.png">'), true);
assert.strictEqual(paste.htmlDocIsImageOnly('<p><img src="a.png"></p>'), false);
assert.strictEqual(paste.htmlDocIsImageOnly('<img src="a.png">文字'), false);
assert.strictEqual(paste.htmlDocIsImageOnly('<img src="a.png"><img src="b.png">'), false);

assert.strictEqual(paste.shouldPasteResources('', '', true), true);
assert.strictEqual(paste.shouldPasteResources('有字', '<img src="a.png">', true), false);
assert.strictEqual(paste.shouldPasteResources('', '<p>字<img src="a.png"></p>', true), false);
assert.strictEqual(paste.shouldPasteResources('', '<img src="a.png">', true), true);
assert.strictEqual(paste.shouldPasteResources('', '<img src="a.png">', false), false);

assert.strictEqual(paste.isMarkdownTag('[笔记](:/' + 'a'.repeat(32) + ')'), true);
assert.strictEqual(paste.isMarkdownTag('普通文字'), false);
assert.strictEqual(paste.hasProtocol('https://example.com/a.png', ['https', 'joplin', 'file']), true);
assert.strictEqual(paste.hasProtocol('不是链接', ['https', 'joplin', 'file']), false);

const kept = paste.replaceImageSource('<p><img alt="图" src="data:image/png;base64,qq" width="320" height="180"></p>', 'data:image/png;base64,qq', ':/' + 'a'.repeat(32));
assert.ok(kept.indexOf('width="320"') >= 0, kept);
assert.ok(kept.indexOf('height="180"') >= 0, kept);
assert.ok(kept.indexOf(':/' + 'a'.repeat(32)) >= 0, kept);
assert.ok(kept.indexOf('data:image') < 0, kept);

assert.strictEqual(
	paste.clipboardHtmlFragment('Version:0.9\r\nStartHTML:1\r\n<html><body><!--StartFragment--><p><strong>你好</strong></p><!--EndFragment--></body></html>'),
	'<p><strong>你好</strong></p>'
);
assert.strictEqual(
	paste.flattenCopiedListHtml('<ul><li><p><strong>甲</strong></p></li><li><p>乙</p></li></ul>'),
	'<ul><li><strong>甲</strong></li><li>乙</li></ul>'
);
const { htmlToMarkdown } = require('../src/webview/htmlToMarkdown');
assert.strictEqual(htmlToMarkdown(paste.flattenCopiedListHtml('<ul><li><p><strong>甲</strong></p></li><li><p>乙</p></li></ul>')), '- **甲**\n- 乙');
assert.ok(htmlToMarkdown('<p>a * b</p>').indexOf('\\*') >= 0);
assert.ok(htmlToMarkdown('<p>a * b</p>', { disableEscapeContent: true }).indexOf('\\*') < 0);

assert.strictEqual(paste.plainTextToHtml('甲<乙'), '甲&lt;乙');
assert.ok(paste.plainTextToHtml('甲\n乙').indexOf('<p>') >= 0, paste.plainTextToHtml('甲\n乙'));

const sliceJson = {
	content: [{ type: 'text', text: 'qqqqq' }, { type: 'hardBreak' }],
	openStart: 1,
	openEnd: 1,
};
const packed = paste.embedSlicePayload('<p>qqqqq<br>qqqqq</p>', sliceJson);
const packedRead = paste.readSlicePayload(packed);
assert.deepStrictEqual(packedRead, sliceJson);
assert.strictEqual(paste.withoutSlicePayload(packed), '<p>qqqqq<br>qqqqq</p>');
const wrappedClip = paste.clipboardHtmlFragment(
	'Version:0.9\r\nStartHTML:1\r\n<html><body><!--StartFragment-->' + packed + '<!--EndFragment--></body></html>'
);
assert.deepStrictEqual(paste.readSlicePayload(wrappedClip), sliceJson);
assert.strictEqual(paste.readSlicePayload('<p>没有切片</p>'), null);
assert.strictEqual(paste.readSlicePayload('<div data-joplin-slice="%%%">x</div>'), null);

const { JSDOM } = require('jsdom');
const { Schema, DOMParser, Slice } = require('prosemirror-model');
const { schema: basic } = require('prosemirror-schema-basic');
const { EditorState, TextSelection } = require('prosemirror-state');
const { markdownToHtml } = require('../src/webview/markdownToHtml');

const dom = new JSDOM('<!doctype html><body></body>');
const nodes = basic.spec.nodes.update('hard_break', Object.assign({}, basic.spec.nodes.get('hard_break'), {
	linebreakReplacement: true,
}));
const schema = new Schema({ nodes: nodes, marks: basic.spec.marks });
const resource = ':/' + 'a'.repeat(32);
const sourceHtml = '<p>qqqqq<br>qqqqq<br><img alt="图" src="' + resource + '" width="320" height="180"></p>';
const rendered = markdownToHtml(htmlToMarkdown(sourceHtml));
const body = new dom.window.DOMParser().parseFromString('<body>' + rendered + '</body>', 'text/html').body;
const parsed = DOMParser.fromSchema(schema).parseSlice(body);
const full = DOMParser.fromSchema(schema).parse(body, { preserveWhitespace: 'full' });

function walk(node, out) {
	if (node.isText) {
		out.push(node.text);
		return;
	}
	if (node.type && node.type.name === 'hard_break') out.push('br');
	else if (node.type && node.type.name === 'image') out.push('img');
	if (node.forEach) node.forEach((child) => walk(child, out));
}
const plainParts = [];
walk(parsed.content, plainParts);
assert.deepStrictEqual(plainParts, ['qqqqq', 'br', 'qqqqq', 'br', 'img'], plainParts.join('|'));
const fullParts = [];
walk(full, fullParts);
assert.ok(fullParts.indexOf('\nqqqqq') >= 0, fullParts.join('|'));

const midDoc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('前'), schema.text('后')])]);
const pasted = EditorState.create({
	schema: schema,
	doc: midDoc,
	selection: TextSelection.create(midDoc, 2),
}).tr.replaceSelection(parsed);
const midParts = [];
walk(pasted.doc, midParts);
assert.deepStrictEqual(midParts, ['前qqqqq', 'br', 'qqqqq', 'br', 'img', '后'], midParts.join('|'));

const br = schema.nodes.hard_break.create();
const image = schema.nodes.image.create({ src: resource, alt: '图' });
const original = new Slice(FragmentOf(schema, [
	schema.text('qqqqq'), br, schema.text('qqqqq'), br, image,
]), 1, 1);
const restored = Slice.fromJSON(schema, JSON.parse(JSON.stringify(original.toJSON())));
const restoredParts = [];
walk(restored.content, restoredParts);
assert.deepStrictEqual(restoredParts, ['qqqqq', 'br', 'qqqqq', 'br', 'img']);
assert.strictEqual(restored.openStart, 1);
assert.strictEqual(restored.openEnd, 1);

const closedParagraph = {
	content: [{ type: 'paragraph', content: [{ type: 'text', text: '甲' }] }],
	openStart: 0,
	openEnd: 0,
};
const openedParagraph = paste.loneParagraphSlice(closedParagraph);
assert.strictEqual(openedParagraph.openStart, 1);
assert.strictEqual(openedParagraph.openEnd, 1);
assert.strictEqual(openedParagraph.content, closedParagraph.content);
assert.strictEqual(paste.loneParagraphSlice({
	content: [{ type: 'paragraph', content: [{ type: 'text', text: '甲' }] }],
	openStart: 1,
	openEnd: 1,
}).openStart, 1);
assert.strictEqual(paste.loneParagraphSlice({
	content: [
		{ type: 'paragraph', content: [{ type: 'text', text: '甲' }] },
		{ type: 'paragraph', content: [{ type: 'text', text: '乙' }] },
	],
	openStart: 0,
	openEnd: 0,
}).openStart, 0);
assert.strictEqual(paste.loneParagraphSlice({
	content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '题' }] }],
	openStart: 0,
	openEnd: 0,
}).content[0].type, 'heading');
assert.deepStrictEqual(paste.loneParagraphSlice({
	content: [{ type: 'paragraph', content: [] }],
	openStart: 0,
	openEnd: 0,
}).openStart, 0);
const merged = Slice.fromJSON(schema, paste.loneParagraphSlice(closedParagraph));
const into = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('前'), schema.text('后')])]);
const mergedState = EditorState.create({
	schema: schema,
	doc: into,
	selection: TextSelection.create(into, 2),
}).tr.replaceSelection(merged);
const mergedParts = [];
walk(mergedState.doc, mergedParts);
assert.deepStrictEqual(mergedParts, ['前甲后'], mergedParts.join('|'));

function FragmentOf(activeSchema, children) {
	return activeSchema.nodes.paragraph.create(null, children).content;
}

console.log('paste-rules ok');
