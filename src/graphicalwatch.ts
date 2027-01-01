import * as vscode from 'vscode';
import { chooseColor, colorIcon, Colors, generatedColor } from './colors';

export class GraphicalWatchVariable extends vscode.TreeItem {
	constructor(name: string, color: number) {
		super(name, vscode.TreeItemCollapsibleState.None);
		this.description = '';
		this.tooltip = '';
		this.contextValue = 'watchVariable';
		this.setCheckboxState(vscode.TreeItemCheckboxState.Checked);

		this.color = color;
		this.refreshColorIcon();
	}

	get name(): string { return this.label as string; }
	set name(n : string) { this.label = n; }
	get type(): string { return this.description as string; }
	set type(t : string) { this.description = t; this.tooltip = t; }
	get enabled(): boolean {
		const state = this.checkboxState;
		return (typeof state === 'object' ? state.state : state) === vscode.TreeItemCheckboxState.Checked;
	}
	set enabled(enabled: boolean) {
		this.setCheckboxState(enabled ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked);
	}
	get customColor(): string | undefined { return this._customColor; }
	set customColor(color: string | undefined) {
		this._customColor = color;
		this.refreshColorIcon();
	}

	private setCheckboxState(state: vscode.TreeItemCheckboxState): void {
		this.checkboxState = {
			state,
			tooltip: state === vscode.TreeItemCheckboxState.Checked ? 'Disable' : 'Enable'
		};
	}

	private refreshColorIcon() {
		this.iconPath = {
			light: vscode.Uri.parse(colorIcon(this._customColor || generatedColor(this.color, true))),
			dark: vscode.Uri.parse(colorIcon(this._customColor || generatedColor(this.color, false)))
		};
	}

	private _customColor: string | undefined;
	readonly color: number = -1;
}

export interface GraphicalWatchVariableState {
	name: string;
	enabled: boolean;
	color: number;
	customColor?: string;
}

export function isGraphicalWatchVariableStateArray(value: unknown): value is GraphicalWatchVariableState[] {
	if (!Array.isArray(value)) {
		return false;
	}

	const colorPattern = /^#[0-9A-Fa-f]{6}$/;
	const colorIds = new Set<number>();
	return value.every(variable => {
		const isValid =
			typeof variable === 'object'
		&& variable !== null
		&& typeof variable.name === 'string'
		&& variable.name.trim() !== ''
		&& typeof variable.enabled === 'boolean'
		&& Number.isSafeInteger(variable.color)
		&& variable.color >= 0
		&& (variable.customColor === undefined
			|| (typeof variable.customColor === 'string' && colorPattern.test(variable.customColor)));
		if (!isValid || colorIds.has(variable.color)) {
			return false;
		}
		colorIds.add(variable.color);
		return true;
	});
}

type TreeDataEventParameter = GraphicalWatchVariable | undefined | null | void;

export enum GraphicalWatchEventType { Add, Edit, Toggle, Color, Remove, RemoveAll };

export class GraphicalWatchEventData {
	constructor(
		readonly eventType: GraphicalWatchEventType,
		readonly variable?: GraphicalWatchVariable
	) {}
}

export class GraphicalWatchProvider implements vscode.TreeDataProvider<GraphicalWatchVariable> {
	constructor(initialVariables: GraphicalWatchVariableState[] = []) {
		for (const state of initialVariables) {
			const variable = new GraphicalWatchVariable(state.name, state.color);
			variable.type = 'not available';
			variable.enabled = state.enabled;
			variable.customColor = state.customColor;
			this._variables.push(variable);
			this._colors.reserve(state.color);
		}
	}
	
	private _onDidChangeTreeData: vscode.EventEmitter<TreeDataEventParameter> = new vscode.EventEmitter<TreeDataEventParameter>();
	readonly onDidChangeTreeData: vscode.Event<TreeDataEventParameter> = this._onDidChangeTreeData.event;

	// These are needed because they work differently than the ones required for the TreeView to properly refresh the view
	private _onChange: vscode.EventEmitter<GraphicalWatchEventData> = new vscode.EventEmitter<GraphicalWatchEventData>();
	readonly onChange: vscode.Event<GraphicalWatchEventData> = this._onChange.event;

	add(): void {
		vscode.window.showInputBox({title: "Add", value: ""}).then((input: string | undefined) => {
			if (input && input != '') {
				this.addVariable(input);
			}
		});
	}

	addVariable(name: string): void {
		const c = this._colors.pull();
		const item = new GraphicalWatchVariable(name, c);
		this._variables.push(item);
		this._onDidChangeTreeData.fire();
		this._onChange.fire(new GraphicalWatchEventData(GraphicalWatchEventType.Add, item));
	}

	edit(item: GraphicalWatchVariable): void {
		vscode.window.showInputBox({title: "Edit", value: item.name}).then((input: string | undefined) => {
			if (input && input != '' && input != item.name) {
				item.name = input;
				this._onDidChangeTreeData.fire(item);
				this._onChange.fire(new GraphicalWatchEventData(GraphicalWatchEventType.Edit, item));
			}
		});
	}

	toggle(item: GraphicalWatchVariable, state: vscode.TreeItemCheckboxState): void {
		if (this._variables.indexOf(item) >= 0) {
			item.enabled = state === vscode.TreeItemCheckboxState.Checked;
			this._onDidChangeTreeData.fire(item);
			this._onChange.fire(new GraphicalWatchEventData(GraphicalWatchEventType.Toggle, item));
		}
	}

	changeColor(item: GraphicalWatchVariable): void {
		if (this._variables.indexOf(item) < 0)
			return;

		chooseColor(item.color, item.customColor).then(selection => {
			if (selection !== undefined)
				this.setColor(item, selection.color);
		});
	}

	private setColor(item: GraphicalWatchVariable, color: string | undefined): void {
		item.customColor = color;
		this._onDidChangeTreeData.fire(item);
		this._onChange.fire(new GraphicalWatchEventData(GraphicalWatchEventType.Color, item));
	}

	remove(item: GraphicalWatchVariable): void {
		const i = this._variables.indexOf(item);
		if (i >= 0) {
			let item = this._variables[i];
			this._onChange.fire(new GraphicalWatchEventData(GraphicalWatchEventType.Remove, item));
			this._variables.splice(i, 1);
			this._colors.push(item.color);
			this._onDidChangeTreeData.fire();
		}
	}

	removeAll(): void {
		this._variables = [];
		this._colors.reset();
		this._onDidChangeTreeData.fire();
		this._onChange.fire(new GraphicalWatchEventData(GraphicalWatchEventType.RemoveAll));
	}

	refreshAll() {
		this._onDidChangeTreeData.fire();
	}

	refresh(element: GraphicalWatchVariable) {
		this._onDidChangeTreeData.fire(element);
	}

	getTreeItem(element: GraphicalWatchVariable): vscode.TreeItem | Thenable<vscode.TreeItem> {
		return element;
	}

	getChildren(element?: GraphicalWatchVariable): vscode.ProviderResult<GraphicalWatchVariable[]> {
		if (element)
			return Promise.resolve([]);	
		else
			return Promise.resolve(this._variables);
	}

	get variables(): GraphicalWatchVariable[] { return this._variables; }

	getState(exclude?: GraphicalWatchVariable): GraphicalWatchVariableState[] {
		return this._variables
			.filter(variable => variable !== exclude)
			.map(variable => ({
				name: variable.name,
				enabled: variable.enabled,
				color: variable.color,
				customColor: variable.customColor
			}));
	}

	private _variables: GraphicalWatchVariable[] = [];
	private _colors: Colors = new Colors();
}

export class GraphicalWatch {
	constructor(initialVariables: GraphicalWatchVariableState[] = []) {
		this.provider = new GraphicalWatchProvider(initialVariables);
		this.treeView = vscode.window.createTreeView('graphicalWatch', { treeDataProvider: this.provider });
		this.treeView.onDidChangeCheckboxState(({ items }) => {
			for (const [item, state] of items) {
				this.provider.toggle(item, state);
			}
		});
		vscode.commands.registerCommand('graphicalWatch.add', () => this.provider.add());
		vscode.commands.registerCommand('graphicalWatch.removeAll', () => this.provider.removeAll());
		vscode.commands.registerCommand('graphicalWatch.edit', (item: GraphicalWatchVariable) => this.provider.edit(item));
		vscode.commands.registerCommand('graphicalWatch.changeColor', (item: GraphicalWatchVariable) => this.provider.changeColor(item));
		vscode.commands.registerCommand('graphicalWatch.remove', (item: GraphicalWatchVariable) => this.provider.remove(item));
	}

	refreshAll() { this.provider.refreshAll(); }
	refresh(element: GraphicalWatchVariable) { this.provider.refresh(element); }
	addVariable(name: string) { this.provider.addVariable(name); }

	get onChange(): vscode.Event<GraphicalWatchEventData> { return this.provider.onChange; }
	get variables(): GraphicalWatchVariable[] { return this.provider.variables; }
	getState(exclude?: GraphicalWatchVariable): GraphicalWatchVariableState[] { return this.provider.getState(exclude); }

	private provider: GraphicalWatchProvider;
	private treeView: vscode.TreeView<GraphicalWatchVariable>;
}