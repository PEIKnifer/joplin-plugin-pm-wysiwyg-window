const assert = require('assert');
const { Schema } = require('prosemirror-model');
const { EditorState } = require('prosemirror-state');
const { remapFindMatches } = require('../src/webview/findMatches');

const schema = new Schema({
	nodes: {
		doc: { content: 'block+' },
		paragraph: { content: 'inline*', group: 'block', toDOM() { return ['p', 0]; } },
		image: {
			inline: true,
			group: 'inline',
			atom: true,
			attrs: { width: { default: null } },
			toDOM(node) { return ['img', { width: node.attrs.width }]; },
		},
		text: { group: 'inline' },
	},
});

function docOf() {
	return schema.node('doc', null, [
		schema.node('paragraph', null, [
			schema.text('前abc后'),
			schema.nodes.image.create({ width: 40 }),
			schema.text('abc尾'),
		]),
	]);
}

const options = { matchCase: false, wholeWord: false, scope: null, wordEdge: () => true };

const original = docOf();
const state = EditorState.create({ doc: original });
const imagePos = 6;
const matches = [{ from: 2, to: 5 }, { from: 7, to: 10 }];
const resized = state.tr.setNodeMarkup(imagePos, undefined, { width: 80 });
const kept = remapFindMatches(resized.doc, resized.mapping, matches, 1, 'abc', options);
assert.deepStrictEqual(kept.matches, matches);
assert.strictEqual(kept.index, 1);

const edited = state.tr.insertText('X', 1);
const shifted = remapFindMatches(edited.doc, edited.mapping, matches, 0, 'abc', options);
assert.deepStrictEqual(shifted.matches, [{ from: 3, to: 6 }, { from: 8, to: 11 }]);
assert.strictEqual(shifted.index, 0);
assert.strictEqual(edited.doc.textBetween(3, 6, '', ''), 'abc');

const replaced = state.tr.insertText('xyz', 2, 5);
const dropped = remapFindMatches(replaced.doc, replaced.mapping, matches, 0, 'abc', options);
assert.deepStrictEqual(dropped.matches, [{ from: 7, to: 10 }]);
assert.strictEqual(dropped.index, 0);

console.log('find-matches ok');
