/** Formats JSON objects and arrays for dense MCP display without rewriting their tokens. */
export function formatMcpDisplayText(text: string): string {
	const firstToken = text.search(/\S/);
	if (firstToken < 0 || (text[firstToken] !== "{" && text[firstToken] !== "[")) return text;
	try {
		JSON.parse(text);
	} catch {
		return text;
	}

	let formatted = "";
	let depth = 0;
	const nonemptyContainers: boolean[] = [];
	let inString = false;
	let escaped = false;
	for (let index = firstToken; index < text.length; index++) {
		const character = text[index] ?? "";
		if (inString) {
			formatted += character;
			if (escaped) escaped = false;
			else if (character === "\\") escaped = true;
			else if (character === '"') inString = false;
			continue;
		}
		if (character === '"') {
			inString = true;
			formatted += character;
		} else if (character === "{" || character === "[") {
			let next = index + 1;
			while (/\s/.test(text[next] ?? "")) next++;
			const nonempty = text[next] !== (character === "{" ? "}" : "]");
			nonemptyContainers.push(nonempty);
			formatted += character;
			if (nonempty) {
				depth++;
				formatted += newLine(depth);
			}
		} else if (character === "}" || character === "]") {
			if (nonemptyContainers.pop()) {
				depth--;
				formatted += newLine(depth);
			}
			formatted += character;
		} else if (character === ",") {
			formatted += `,${newLine(depth)}`;
		} else if (character === ":") {
			formatted += ": ";
		} else if (!/\s/.test(character)) {
			formatted += character;
		}
	}
	return formatted;
}

function newLine(depth: number): string {
	// Bound display-only whitespace for deeply nested network output without dropping any tokens.
	return `\n${"  ".repeat(Math.min(depth, 24))}`;
}
