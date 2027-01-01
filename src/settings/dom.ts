export const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const select = (id: string) => element<HTMLSelectElement>(id);
export const input = (id: string) => element<HTMLInputElement>(id);
export const button = (id: string) => element<HTMLButtonElement>(id);

export function setText(id: string, text: string): void {
	if (element(id).textContent != text) element(id).textContent = text;
}

export interface Choice {
	value: string;
	label: string;
	group?: string;
}

export function fill(target: HTMLSelectElement, choices: Choice[], value: string): void {
	// Replacing the options closes the list, so it is left alone if nothing is different.
	const key = JSON.stringify(choices);
	if (target.dataset.key != key) {
		target.replaceChildren();
		const groups = new Map<string, HTMLOptGroupElement>();
		for (const { value, label, group } of choices) {
			let parent: HTMLElement = target;
			if (group) {
				if (!groups.has(group)) {
					groups.set(group, Object.assign(document.createElement("optgroup"), { label: group }));
					target.append(groups.get(group)!);
				}
				parent = groups.get(group)!;
			}
			parent.append(new Option(label, value));
		}
		target.dataset.key = key;
	}
	if (target.value != value) target.value = value;
}
