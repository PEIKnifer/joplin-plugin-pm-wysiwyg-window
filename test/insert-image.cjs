const assert = require('assert');
const { schema } = require('prosemirror-schema-basic');
const { EditorState, TextSelection } = require('prosemirror-state');
const { markdownToHtml } = require('../src/webview/markdownToHtml');
const { buildResourceNodes } = require('../src/webview/resourceInsert');

const idA = 'a'.repeat(32);
const idB = 'b'.repeat(32);
const joined = markdownToHtml('![a.png](:/' + idA + ')\n![b.png](:/' + idB + ')');
assert.ok(joined.indexOf('<br>') >= 0, joined);

const nodes = buildResourceNodes(schema, [
	{ name: 'a.png', src: ':/' + idA, image: true },
	{ name: 'my file.png', src: ':/' + idB, image: true },
]);
assert.strictEqual(nodes.length, 2);
assert.ok(nodes.every(function(node) { return node.type.name === 'image'; }));
assert.strictEqual(nodes[1].attrs.alt, 'my file.png');

const doc = schema.node('doc', null, [
	schema.node('paragraph', null, [schema.text('前后')]),
]);
const state = EditorState.create({
	schema: schema,
	doc: doc,
	selection: TextSelection.create(doc, 2),
});
const tr = state.tr.replaceWith(2, 2, nodes);
const kinds = [];
tr.doc.firstChild.forEach(function(node) {
	if (node.isText) {
		assert.ok(node.text.indexOf('\n') < 0, node.text);
		assert.ok(node.text !== ' ', node.text);
		kinds.push(node.text);
		return;
	}
	assert.notStrictEqual(node.type.name, 'hard_break');
	kinds.push(node.type.name);
});
assert.deepStrictEqual(kinds, ['前', 'image', 'image', '后']);

console.log('insert-image ok');
