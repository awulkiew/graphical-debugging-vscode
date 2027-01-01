import { GraphicalWatch, GraphicalWatchEventData, GraphicalWatchEventType, GraphicalWatchVariable, GraphicalWatchVariableState, isGraphicalWatchVariableStateArray } from './graphicalwatch';
import { Debugger, Endianness, Language } from './debugger';
import { Webview } from './webview';
import { plotThemeColors, PlotThemeColors, variableColor } from './colors';
import * as draw from './drawable'
import * as load from './loader'
import * as util from './util'
import * as vscode from 'vscode';


async function handleVariable(dbg: Debugger, gwVariable: GraphicalWatchVariable): Promise<[string, draw.PlotlyData]> {
	const origType = await dbg.getType(gwVariable.name);
	if (origType !== undefined) {
		const type = dbg.rawType(origType);
		let variable: load.Variable = new load.Variable(gwVariable.name, type);
		let loader = await load.getLoader(dbg, variable);
		if (loader !== undefined) {
			await loader.initMem(dbg, variable);
			const drawable = await loader.load(dbg, variable);
			if (drawable !== undefined) {
				const data = drawable.toPlotly();
				return [origType, data];
			}
		}
		return ['unknown (' + origType + ')', draw.PlotlyData.empty()];
	}
	return ['not available', draw.PlotlyData.empty()];
}

function systemName(system: draw.System): string {
	switch(system) {
		case draw.System.Cartesian: return 'cartesian';
		case draw.System.Complex: return 'complex';
		case draw.System.Geographic: return 'geographic';
		default: return '';
	}
}

function createMessagePlot(message: any, system: draw.System): number {
	const systemStr = systemName(system);
	for (let i = 0; i < message.plots.length ; ++i)
		if (message.plots[i].system === systemStr)
			return i;
	message.plots.push({
		system: systemStr,
		traces: [] as any,
		lonintervals: [] as any,
		lonmid: 0
	});
	return message.plots.length - 1;
}

let drawableData: draw.PlotlyData[] = [];
let drawableRevision = 0;
const graphicalWatchStateKey = 'graphicalWatch.variables';
let flushGraphicalWatchState: (() => Promise<void>) | undefined;

function prepareMessage(potlyData: draw.PlotlyData[], variableColors: string[], themeColors: PlotThemeColors): any {
	let message = {
		revision: drawableRevision,
		...themeColors,
		projection: 'orthographic',
		plots: [] as any
	};
	for (let i = 0; i < potlyData.length; ++i) {
		const d = potlyData[i];
		if (d.traces.length < 1)
			continue;
		const colorStr = variableColors[i];
		const plotId = createMessagePlot(message, d.system);
		for (let trace of d.traces) {
			if (trace.type === "bar")
				trace.marker = {color: colorStr + '88'};
			else
				trace.line = {color: colorStr + 'CC'};
			if (trace.fill !== undefined && trace.fill !== 'none')
				trace.fillcolor = colorStr + '55';
			trace.hoverinfo = d.system === draw.System.Geographic ? "lon+lat" : "x+y";
			message.plots[plotId].traces.push(trace);

			for (let dir of d.directions) {
				let dirTrace : any = d.system === draw.System.Geographic ?
					{ lon: [dir.x], lat: [dir.y] } :
					{ x: [dir.x], y: [dir.y] };
				dirTrace.type = trace.type;
				dirTrace.mode = "markers";
				dirTrace.hoverinfo = "skip";
				dirTrace.marker = {
					size: 10,
					symbol: 'triangle-up',
					angleref: 'up',
					angle: dir.angle,
					color: colorStr + 'CC'
				};
				message.plots[plotId].traces.push(dirTrace);
			}
		}
		message.plots[plotId].lonintervals.push(d.lonInterval);
	}

	const cartesianStr = systemName(draw.System.Cartesian);
	const complexStr = systemName(draw.System.Complex);
	const geographicStr = systemName(draw.System.Geographic);
	for (let p of message.plots) {
		if (p.system === geographicStr) {
			const loninterval = util.LonInterval.fromIntervals(p.lonintervals);
			p.lonmid = (loninterval.min + loninterval.max) / 2;
		}
		p.scaleanchor = p.system === cartesianStr || p.system === complexStr;
	}

	let projection = vscode.workspace.getConfiguration().get<string>('graphicalDebugging.geographicProjection');
	if (projection !== undefined)
		message.projection = projection;

	return message;
}

export function activate(context: vscode.ExtensionContext) {
	
	const debugHelper: Debugger = new Debugger(context);
	const storedWatchState = context.workspaceState.get<unknown>(graphicalWatchStateKey, []);
	let initialWatchVariables: GraphicalWatchVariableState[] = [];
	if (isGraphicalWatchVariableStateArray(storedWatchState)) {
		initialWatchVariables = storedWatchState;
	} else {
		console.warn('Could not restore Graphical Watch because its saved state is invalid.');
	}
	const graphicalWatch: GraphicalWatch = new GraphicalWatch(initialWatchVariables);
	const webview: Webview = new Webview(context);
	context.subscriptions.push(vscode.commands.registerCommand(
		'graphicalWatch.addFromEditor',
		(_document?: vscode.TextDocument, position?: vscode.Position) => {
			const editor = vscode.window.activeTextEditor;
			if (!editor)
				return;

			const range = editor.selection.isEmpty
				? editor.document.getWordRangeAtPosition(position || editor.selection.active)
				: editor.selection;
			const expression = range ? editor.document.getText(range).trim() : '';
			if (expression)
				graphicalWatch.addVariable(expression);
		}
	));
	context.subscriptions.push(vscode.window.registerWebviewViewProvider(
		'graphicalViewer',
		webview,
		{ webviewOptions: { retainContextWhenHidden: true } }
	));
	const postDrawableData = (variables: GraphicalWatchVariable[]) => {
		++drawableRevision;
		const themeKind = vscode.window.activeColorTheme.kind;
		const variableColors = variables.map(variable => variableColor(variable.color, variable.customColor, themeKind));
		const message = prepareMessage(drawableData, variableColors, plotThemeColors(themeKind));
		webview.postMessage(message);
	};

	let watchStateUpdate: Promise<void> = Promise.resolve();
	const saveWatchState = (state: GraphicalWatchVariableState[]): Promise<void> => {
		watchStateUpdate = watchStateUpdate.then(async () => {
			try {
				await context.workspaceState.update(graphicalWatchStateKey, state);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				console.error(`Could not save Graphical Watch state: ${message}`);
			}
		});
		return watchStateUpdate;
	};
	flushGraphicalWatchState = () => saveWatchState(graphicalWatch.getState());

	// TODO: get variables asynchroniously?
	
	debugHelper.onStopped(async () => {
		// TEST v
		// const language = debugHelper.language();
		// const machineInfo = await debugHelper.machineInfo();
		// if (language !== undefined)
		// 	console.log(language);
		// if (machineInfo) {
		// 	console.log('pointer size: ' + machineInfo.pointerSize.toString());
		// 	console.log(machineInfo.endianness === Endianness.Little ? 'little endian' : 'big endian');
		// }
		// TEST ^

		if (graphicalWatch.variables.some(variable => variable.enabled))
			load.types.update(debugHelper);

		for (let variable of graphicalWatch.variables) {
			if (variable.enabled)
				variable.type = 'loading...';
		}
		graphicalWatch.refreshAll();

		drawableData = graphicalWatch.variables.map(() => draw.PlotlyData.empty());
		for (let i = 0; i < graphicalWatch.variables.length; ++i) {
			const variable = graphicalWatch.variables[i];
			if (!variable.enabled)
				continue;
			const [t, d] = await handleVariable(debugHelper, variable);
			if (variable.enabled && graphicalWatch.variables[i] === variable)
				drawableData[i] = d;
			variable.type = t;
			graphicalWatch.refresh(variable);
		}

		postDrawableData(graphicalWatch.variables);

		// TEST v
		//let expr2 = await debugHelper.evaluate("&arrd[0]");
		// let expr2 = await debugHelper.evaluate("arrd");
		// if (expr2 && expr2.memoryReference) {
		// 	let buffer = await debugHelper.readMemoryBuffer(expr2.memoryReference, 0, 10240);
		// 	if (buffer) {
		// 		let bufferLength = buffer.length;
		// 		let a = buffer.readDoubleLE(0);
		// 		let b = buffer.readDoubleLE(8);
		// 		let c = buffer.readDoubleLE(16);
		// 		let d = buffer.readDoubleLE(24);
		// 	}
		// 	let numbers: number[] = [];
		// 	let buffer2 = await debugHelper.readMemoryBuffer(expr2.memoryReference, 0, 8 * 4);
		// 	if (buffer2) {
		// 		for (let i = 0; i < 4; ++i) {
		// 			numbers.push(buffer2.readDoubleLE(i * 8));
		// 		}
		// 	}
		// 	let buffer3 = await debugHelper.readMemoryBuffer(expr2.memoryReference, 0, 8);
		// 	let a = 10;
		// }
		// TEST ^
	});

	// TODO: cancel processing of variables
	debugHelper.onUnavailable(() => {
		for (let variable of graphicalWatch.variables) {
			variable.type = 'not available';
		}
		graphicalWatch.refreshAll();
	});

	graphicalWatch.onChange(async (e: GraphicalWatchEventData) => {
		saveWatchState(graphicalWatch.getState(
			e.eventType === GraphicalWatchEventType.Remove ? e.variable : undefined
		));

		if (e.eventType === GraphicalWatchEventType.Add
			|| e.eventType === GraphicalWatchEventType.Edit
			|| e.eventType === GraphicalWatchEventType.Toggle) {

			if (e.variable === undefined) {
				return;
			}

			if (e.eventType === GraphicalWatchEventType.Add) {
				drawableData.push(draw.PlotlyData.empty());
			}
			const index = graphicalWatch.variables.indexOf(e.variable);
			if (index < 0) {
				return;
			}

			const isToggled = e.eventType === GraphicalWatchEventType.Toggle;
			const isStopped = debugHelper.isStopped();
			const shouldLoad = e.variable.enabled && isStopped;
			if (!e.variable.enabled) {
				drawableData[index] = draw.PlotlyData.empty();
				e.variable.type = 'not available';
			} else if (shouldLoad) {
				load.types.update(debugHelper);
				e.variable.type = 'loading...';
				graphicalWatch.refresh(e.variable);
				const [type, data] = await handleVariable(debugHelper, e.variable);
				drawableData[index] = data;
				e.variable.type = type;
			} else if (!isToggled) {
				if (!isStopped) {
					e.variable.type = 'not available';
				}
			}
			graphicalWatch.refresh(e.variable);

			if (isToggled || shouldLoad) {
				postDrawableData(graphicalWatch.variables);
			}
		} else if (e.eventType === GraphicalWatchEventType.Color) {
			if (e.variable) {
				const index = graphicalWatch.variables.indexOf(e.variable);
				if (index >= 0 && index < drawableData.length) {
					postDrawableData(graphicalWatch.variables);
				}
			}
		} else if (e.eventType === GraphicalWatchEventType.Remove) {
			if (e.variable) {
				const i = graphicalWatch.variables.indexOf(e.variable);
				if (i >= 0 && i < drawableData.length) {
					drawableData.splice(i, 1);
					const variables = graphicalWatch.variables.filter(variable => variable !== e.variable);
					postDrawableData(variables);
				}
			}
		} else if (e.eventType === GraphicalWatchEventType.RemoveAll) {
			drawableData = [];
			postDrawableData([]);
		}
	});

	vscode.window.onDidChangeActiveColorTheme((e: vscode.ColorTheme) => {
		const variableColors = graphicalWatch.variables.map(variable => variableColor(variable.color, variable.customColor, e.kind));
		const message = prepareMessage(drawableData, variableColors, plotThemeColors(e.kind));
		webview.postMessage(message);
	});
}

export async function deactivate() {
	if (flushGraphicalWatchState) {
		await flushGraphicalWatchState();
	}
}

