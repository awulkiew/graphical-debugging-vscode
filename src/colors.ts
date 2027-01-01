import * as vscode from 'vscode';

interface ColorChoice extends vscode.QuickPickItem {
	color?: string;
	useGenerated?: boolean;
}

export class Colors {
	pull(): number {
		const color = this.availableColors.shift();
		return color === undefined ? this.nextColor++ : color;
	}

	reserve(color: number): void {
		if (!Number.isSafeInteger(color) || color < 0) {
			throw new RangeError('Color ID must be a non-negative safe integer.');
		}

		if (color >= this.nextColor) {
			for (let availableColor = this.nextColor; availableColor < color; ++availableColor) {
				this.availableColors.push(availableColor);
			}
			this.nextColor = color + 1;
		}
		this.availableColors = this.availableColors.filter(availableColor => availableColor !== color);
	}

	push(color: number): void {
		if (color < 0 || color >= this.nextColor)
			return;

		let index = 0;
		while (index < this.availableColors.length && this.availableColors[index] < color)
			++index;
		if (this.availableColors[index] !== color)
			this.availableColors.splice(index, 0, color);
	}

	reset() {
		this.nextColor = 0;
		this.availableColors = [];
	}

	private nextColor = 0;
	private availableColors: number[] = [];
}

export function chooseColor(colorId: number, currentColor: string | undefined): Thenable<{ color: string | undefined } | undefined> {
	const lightTheme = isLightTheme(vscode.window.activeColorTheme.kind);
	const defaultColor = generatedColor(colorId, lightTheme);
	const choices: ColorChoice[] = [
		{
			label: defaultColor,
			description: 'Reset to default',
			iconPath: vscode.Uri.parse(colorIcon(defaultColor)),
			useGenerated: true
		}
	];
	for (let i = 0; i < 24; ++i) {
		const color = generatedColor(i, lightTheme);
		choices.push({
			label: color,
			iconPath: vscode.Uri.parse(colorIcon(color)),
			color
		});
	}

	return vscode.window.showQuickPick(choices, {
		title: 'Change Color',
		placeHolder: currentColor || generatedColor(colorId, lightTheme)
	}).then(choice => {
		if (choice === undefined)
			return undefined;

		return { color: choice.useGenerated ? undefined : choice.color };
	});
}

export function isLightTheme(kind: vscode.ColorThemeKind): boolean {
	return kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
}

export interface PlotThemeColors {
	color: string;
	gridcolor: string;
	activecolor: string;
}

export function plotThemeColors(kind: vscode.ColorThemeKind): PlotThemeColors {
	return isLightTheme(kind)
		? { color: '#555', gridcolor: '#aaa', activecolor: '#aaa' }
		: { color: '#aaa', gridcolor: '#555', activecolor: '#bbb' };
}

export function variableColor(colorId: number, customColor: string | undefined, kind: vscode.ColorThemeKind): string {
	return customColor || generatedColor(colorId, isLightTheme(kind));
}

export function generatedColor(colorId: number, lightTheme: boolean): string {
	const group = Math.floor(colorId / 3);
	const rotation = colorId % 3;
	const hue = (baseHue(group) + rotation * 120) % 360;
	const saturation = lightTheme ? 1 : 0.8;
	const value = lightTheme ? 0.8 : 1;
	const chroma = value * saturation;
	const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
	const m = value - chroma;
	let rgb: [number, number, number];

	if (hue < 60) {
		rgb = [chroma, x, 0];
	} else if (hue < 120) {
		rgb = [x, chroma, 0];
	} else if (hue < 180) {
		rgb = [0, chroma, x];
	} else if (hue < 240) {
		rgb = [0, x, chroma];
	} else if (hue < 300) {
		rgb = [x, 0, chroma];
	} else {
		rgb = [chroma, 0, x];
	}

	return '#' + rgb.map(channel => Math.round((channel + m) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function baseHue(group: number): number {
	let fraction = 0.5;
	let hue = 0;
	while (group > 0) {
		if (group % 2 >= 1)
			hue += fraction;
		group = Math.floor(group / 2);
		fraction *= 0.5;
	}
	return hue * 120;
}

export function colorIcon(color: string): string {
	const svg = `<svg width="16" height="16" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg"><path d="M1 1h13v13H1z" fill="${color}"/></svg>`;
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
