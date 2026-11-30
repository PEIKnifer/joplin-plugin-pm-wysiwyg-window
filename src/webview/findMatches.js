// 查找黄标跟着正文走。改图片尺寸、在别处打字，都不再把已经标出的结果整表清掉。
// 被改掉或删掉的那一处去掉。后面新打出来的同样文字，要等下一次查找才标上。

function textAt(doc, from, to) {
	if (from < 0 || to > doc.content.size || from >= to) return null;
	try {
		return doc.textBetween(from, to, '\n', '');
	} catch (_error) {
		return null;
	}
}

function remapFindMatches(doc, mapping, matches, index, query, options) {
	const matchCase = Boolean(options && options.matchCase);
	const wholeWord = Boolean(options && options.wholeWord);
	const scope = options && options.scope;
	let nextScope = null;
	if (scope && scope.to > scope.from) {
		const scopeFrom = mapping.map(scope.from, 1);
		const scopeTo = mapping.map(scope.to, -1);
		if (scopeTo <= scopeFrom) return { matches: [], index: -1, scope: null };
		nextScope = { from: scopeFrom, to: scopeTo };
	}
	const needle = matchCase ? String(query || '') : String(query || '').toLowerCase();
	if (!needle) return { matches: [], index: -1, scope: nextScope };
	const kept = [];
	let nextIndex = -1;
	(matches || []).forEach((match, i) => {
		const from = mapping.map(match.from, 1);
		const to = mapping.map(match.to, -1);
		const text = textAt(doc, from, to);
		const hay = text == null ? null : (matchCase ? text : text.toLowerCase());
		const outside = nextScope && (from < nextScope.from || to > nextScope.to);
		let edged = true;
		if (wholeWord && text != null && options.wordEdge) {
			edged = options.wordEdge(doc, from, false) && options.wordEdge(doc, to, true);
		}
		if (text == null || hay !== needle || outside || !edged) {
			if (i === index && nextIndex < 0) nextIndex = kept.length;
			return;
		}
		if (i === index) nextIndex = kept.length;
		kept.push({ from: from, to: to });
	});
	if (!kept.length) return { matches: [], index: -1, scope: nextScope };
	if (nextIndex < 0 || nextIndex >= kept.length) nextIndex = Math.min(kept.length - 1, Math.max(0, index));
	return { matches: kept, index: nextIndex, scope: nextScope };
}

module.exports = { remapFindMatches };
