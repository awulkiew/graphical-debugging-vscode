import { GraphicalWatch, GraphicalWatchEventData, GraphicalWatchEventType, GraphicalWatchVariable } from './graphicalwatch';
import { Debugger, Endianness, Language } from './debugger';
import { Webview } from './webview';
import * as colors from './colors.json'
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
				return [origType, drawable.toPlotly(gwVariable.color)];
			}
		}
		return ['unknown (' + origType + ')', draw.PlotlyData.empty(gwVariable.color)];
	}
	return ['not available', draw.PlotlyData.empty(gwVariable.color)];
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

function prepareMessage(potlyData: draw.PlotlyData[], colorTheme: vscode.ColorTheme): any {
	let message = {
		revision: drawableRevision,
		color: '#888',
		gridcolor: '#888',
		activecolor: '#888',
		projection: 'orthographic',
		plots: [] as any
	};
	if (colorTheme.kind === vscode.ColorThemeKind.Light) {
		message.color = '#555';
		message.gridcolor = '#aaa';
		message.activecolor = '#aaa';
	} else { // Dark or HighContrast
		message.color = '#aaa';
		message.gridcolor = '#555';
		message.activecolor = '#bbb';
	}
	const themeColors = colorTheme.kind === vscode.ColorThemeKind.Light ? colors.light : colors.dark;
	for (let d of potlyData) {
		if (d.traces.length < 1)
			continue;
		const colorStr = d.colorId >= 0 ? themeColors.colors[d.colorId] : themeColors.color;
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
	const graphicalWatch: GraphicalWatch = new GraphicalWatch();
	const webview: Webview = new Webview(context);
	context.subscriptions.push(vscode.window.registerWebviewViewProvider(
		'graphicalViewer',
		webview,
		{ webviewOptions: { retainContextWhenHidden: true } }
	));
	const postDrawableData = () => {
		++drawableRevision;
		const message = prepareMessage(drawableData, vscode.window.activeColorTheme);
		webview.postMessage(message);
	};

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

		drawableData = graphicalWatch.variables.map(variable => draw.PlotlyData.empty(variable.color));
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

		postDrawableData();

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
		if (e.eventType === GraphicalWatchEventType.Add
			|| e.eventType === GraphicalWatchEventType.Edit
			|| e.eventType === GraphicalWatchEventType.Toggle) {

			if (e.variable === undefined) {
				return;
			}

			if (e.eventType === GraphicalWatchEventType.Add) {
				drawableData.push(draw.PlotlyData.empty(e.variable.color));
			}
			const index = graphicalWatch.variables.indexOf(e.variable);
			if (index < 0) {
				return;
			}

			const isToggled = e.eventType === GraphicalWatchEventType.Toggle;
			const isStopped = debugHelper.isStopped();
			const shouldLoad = e.variable.enabled && isStopped;
			if (!e.variable.enabled) {
				drawableData[index] = draw.PlotlyData.empty(e.variable.color);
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
				postDrawableData();
			}
		} else if (e.eventType === GraphicalWatchEventType.Remove) {
			if (e.variable) {
				const i = graphicalWatch.variables.indexOf(e.variable);
				if (i >= 0 && i < drawableData.length) {
					drawableData.splice(i, 1);
					postDrawableData();
				}
			}
		} else if (e.eventType === GraphicalWatchEventType.RemoveAll) {
			drawableData = [];
			postDrawableData();
		}
	});

	vscode.window.onDidChangeActiveColorTheme((e: vscode.ColorTheme) => {
		const message = prepareMessage(drawableData, e);
		webview.postMessage(message);
	});
}

export function deactivate() {

}

