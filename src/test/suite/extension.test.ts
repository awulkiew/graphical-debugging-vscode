import * as assert from 'assert';

// You can import and use all API from the 'vscode' module
// as well as import your extension to test it
import * as vscode from 'vscode';
import { generatedColor, isLightTheme } from '../../colors';
import { GraphicalWatchProvider, GraphicalWatchVariable, isGraphicalWatchVariableStateArray } from '../../graphicalwatch';
// import * as myExtension from '../../extension';

suite('Extension Test Suite', () => {
	vscode.window.showInformationMessage('Start all tests.');

	test('Sample test', () => {
		assert.strictEqual(-1, [1, 2, 3].indexOf(5));
		assert.strictEqual(-1, [1, 2, 3].indexOf(0));
	});

	test('preserves the former symmetric palette', () => {
		assert.deepStrictEqual(
			Array.from({ length: 12 }, (_, i) => generatedColor(i, true)),
			['#CC0000', '#00CC00', '#0000CC', '#CCCC00', '#00CCCC', '#CC00CC',
				'#CC6600', '#00CC66', '#6600CC', '#66CC00', '#0066CC', '#CC0066']
		);
		assert.deepStrictEqual(
			Array.from({ length: 12 }, (_, i) => generatedColor(i, false)),
			['#FF3333', '#33FF33', '#3333FF', '#FFFF33', '#33FFFF', '#FF33FF',
				'#FF9933', '#33FF99', '#9933FF', '#99FF33', '#3399FF', '#FF3399']
		);
	});

	test('generates distinct theme-aware colors beyond the former palette size', () => {
		const lightColor = generatedColor(12, true);
		const darkColor = generatedColor(12, false);

		assert.match(lightColor, /^#[0-9A-F]{6}$/);
		assert.match(darkColor, /^#[0-9A-F]{6}$/);
		assert.notStrictEqual(lightColor, darkColor);
		assert.notStrictEqual(generatedColor(12, true), generatedColor(13, true));
	});

	test('maps high-contrast themes to their corresponding color palettes', () => {
		assert.strictEqual(isLightTheme(vscode.ColorThemeKind.Light), true);
		assert.strictEqual(isLightTheme(vscode.ColorThemeKind.HighContrastLight), true);
		assert.strictEqual(isLightTheme(vscode.ColorThemeKind.Dark), false);
		assert.strictEqual(isLightTheme(vscode.ColorThemeKind.HighContrast), false);
	});

	test('shows the action available for the checkbox state', () => {
		const item = new GraphicalWatchVariable('variable', 0);

		assert.deepStrictEqual(item.checkboxState, {
			state: vscode.TreeItemCheckboxState.Checked,
			tooltip: 'Disable'
		});

		item.enabled = false;
		assert.deepStrictEqual(item.checkboxState, {
			state: vscode.TreeItemCheckboxState.Unchecked,
			tooltip: 'Enable'
		});
	});

	test('restores watch state and assigns new variables an unused color ID', () => {
		const state = [{
			name: 'points',
			enabled: false,
			color: 2,
			customColor: '#123ABC'
		}];
		const provider = new GraphicalWatchProvider(state);

		assert.deepStrictEqual(provider.getState(), state);
		assert.strictEqual(provider.variables[0].type, 'not available');

		provider.addVariable('newPoints');
		assert.strictEqual(provider.getState()[1].color, 0);
		provider.addVariable('morePoints');
		assert.strictEqual(provider.getState()[2].color, 1);
		provider.addVariable('otherPoints');
		assert.strictEqual(provider.getState()[3].color, 3);
	});

	test('validates persisted watch state', () => {
		assert.strictEqual(isGraphicalWatchVariableStateArray([]), true);
		assert.strictEqual(isGraphicalWatchVariableStateArray([
			{ name: 'points', enabled: true, color: 0, customColor: '#123ABC' }
		]), true);
		assert.strictEqual(isGraphicalWatchVariableStateArray([
			{ name: 'points', enabled: true, color: -1 }
		]), false);
		assert.strictEqual(isGraphicalWatchVariableStateArray([
			{ name: 'points', enabled: true, color: 0, customColor: 'red' }
		]), false);
		assert.strictEqual(isGraphicalWatchVariableStateArray([
			{ name: 'points', enabled: true, color: 0 },
			{ name: 'morePoints', enabled: true, color: 0 }
		]), false);
	});
});
