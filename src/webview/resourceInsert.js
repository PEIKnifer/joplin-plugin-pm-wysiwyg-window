'use strict';

// 图片和附件直接放进当前段落。节点之间不插文字、不插换行。
function resourceTitle(value) {
	return String(value || '').replace(/[\u0000-\u001f]/g, '');
}

function buildResourceNodes(schema, items) {
	const nodes = [];
	if (!items || !schema) return nodes;
	items.forEach(function(item) {
		if (!item || !item.src) return;
		const title = resourceTitle(item.name);
		if (item.image && schema.nodes.image) {
			nodes.push(schema.nodes.image.create({ src: item.src, alt: title || null }));
			return;
		}
		if (!schema.marks.link) return;
		nodes.push(schema.text(title || '附件', [schema.marks.link.create({ href: item.src })]));
	});
	return nodes;
}

module.exports = {
	resourceTitle: resourceTitle,
	buildResourceNodes: buildResourceNodes,
};
