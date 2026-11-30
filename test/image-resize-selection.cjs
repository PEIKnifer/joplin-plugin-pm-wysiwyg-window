const assert = require('assert');
const { Schema } = require('prosemirror-model');
const { EditorState, NodeSelection, TextSelection } = require('prosemirror-state');

const schema = new Schema({
	nodes: {
		doc: { content: 'block+' },
		paragraph: {
			content: 'inline*',
			group: 'block',
			toDOM() { return ['p', 0]; },
		},
		image: {
			inline: true,
			group: 'inline',
			atom: true,
			selectable: true,
			attrs: { width: { default: null }, height: { default: null } },
			toDOM(node) { return ['img', { width: node.attrs.width, height: node.attrs.height }]; },
		},
		text: { group: 'inline' },
	},
});

const image = schema.nodes.image.create({ width: 100, height: 80 });
const doc = schema.node('doc', null, [
	schema.node('paragraph', null, [schema.text('前'), image, schema.text('后')]),
]);
const pos = 2;
const state = EditorState.create({ doc, selection: NodeSelection.create(doc, pos) });
assert.ok(state.selection instanceof NodeSelection, '开始时选中的是图片');

const replaced = state.tr.setNodeMarkup(pos, undefined, { width: 140, height: 90 });
assert.ok(!(replaced.selection instanceof NodeSelection), '只换叶子节点时，图片选区会被映射成文字光标');
assert.ok(replaced.selection instanceof TextSelection);

const kept = state.tr.setNodeMarkup(pos, undefined, { width: 140, height: 90 });
kept.setSelection(NodeSelection.create(kept.doc, pos));
const next = state.apply(kept);
assert.ok(next.selection instanceof NodeSelection, '写回选区后，手柄仍停在这张图上');
assert.strictEqual(next.selection.from, pos);
assert.strictEqual(next.doc.nodeAt(pos).attrs.width, 140);
assert.strictEqual(next.doc.nodeAt(pos).attrs.height, 90);

console.log('image-resize-selection ok');
