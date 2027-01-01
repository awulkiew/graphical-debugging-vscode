import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class Webview implements vscode.WebviewViewProvider {
	constructor(
		private _context: vscode.ExtensionContext
	) {}

	resolveWebviewView(
		webviewView: vscode.WebviewView,
		_context: vscode.WebviewViewResolveContext<unknown>,
		_token: vscode.CancellationToken
	): void {
		this._view = webviewView;
		this._initialized = false;
		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.file(path.join(this._context.extensionPath, 'resources'))]
		};

		webviewView.onDidDispose(() => {
			if (this._view === webviewView) {
				this._view = undefined;
				this._initialized = false;
			}
		});

		webviewView.webview.onDidReceiveMessage(
			(message: { initialized?: boolean }) => {
				if (message.initialized) {
					this._initialized = true;
					this.postLatestMessage();
				}
			}
		);

		const plotlyPath = vscode.Uri.file(
			path.join(this._context.extensionPath, 'resources', 'plotly-2.18.1.min.js')
		);
		const pinnedIconSvg = fs.readFileSync(
			path.join(this._context.extensionPath, 'resources', 'pinned.svg'),
			'utf8'
		);
		const unpinIconSvg = fs.readFileSync(
			path.join(this._context.extensionPath, 'resources', 'unpin.svg'),
			'utf8'
		);
		const plotlySrc = webviewView.webview.asWebviewUri(plotlyPath);
		webviewView.webview.html = this.getWebviewContent(plotlySrc, pinnedIconSvg, unpinIconSvg);
	}

	postMessage(data: any) {
		this._latestMessage = data;
		this.postLatestMessage();
	}

	private postLatestMessage() {
		if (this._view && this._initialized && this._latestMessage !== undefined) {
			this._view.webview.postMessage(this._latestMessage);
		}
	}

	private getWebviewContent(plotlySrc: vscode.Uri, pinnedIconSvg: string, unpinIconSvg: string) {
		return `<!DOCTYPE html>
				<html lang="en" style="margin:0;padding:0;height:100%;overflow-x:hidden;">
				<head>
					<meta charset="UTF-8">
					<meta name="viewport" content="width=device-width, initial-scale=1.0">
					<title>Graphical Watch</title>
					<script src="${plotlySrc}"></script>
					<script>
						var plotStates = new WeakMap();
						var plotListeners = new WeakSet();
						var pinnedIconPath = new DOMParser()
							.parseFromString(${JSON.stringify(pinnedIconSvg)}, 'image/svg+xml')
							.querySelector('path').getAttribute('d');
						var unpinIconPath = new DOMParser()
							.parseFromString(${JSON.stringify(unpinIconSvg)}, 'image/svg+xml')
							.querySelector('path').getAttribute('d');

						function getLayout(color, gridcolor, activecolor, projection) {
							return {
								showlegend: false,
								margin: { b:25, l:30, r:15, t:25 },
								paper_bgcolor: '#0000',
								plot_bgcolor: '#0000',
								dragmode: 'pan',
								modebar: {
									bgcolor: '#0000',
									color: gridcolor,
									activecolor: activecolor
								},
								xaxis: {
									color: color,
									gridcolor: gridcolor
								},
								yaxis: {
									color: color,
									gridcolor: gridcolor
								},
								geo: {
									bgcolor: '#0000',
									projection: {
										type: projection,
										rotation: {
											lon: 0,
											lat: 0
										}
									},
									showocean: true,
									oceancolor: '#0000',
									showland: true,
									landcolor: '#0000',
									showlakes: false,
									lakecolor: '#0000',
									showcountries: true,
									lonaxis: {
										showgrid: true,
										gridcolor: gridcolor
									},
									lataxis: {
										showgrid: true,
										gridcolor: gridcolor
									}
								}
							};
						};

						function setupPlotElements(systems) {
							let plotsBySystem = new Map();
							for (let plot of Array.from(document.body.getElementsByClassName('graphicaldebugging-plot'))) {
								let system = plot.getAttribute('data-system');
								if (!systems.includes(system) || plotsBySystem.has(system)) {
									plot.remove();
								} else {
									plotsBySystem.set(system, plot);
								}
							}

							let plots = systems.map(system => {
								let plot = plotsBySystem.get(system);
								if (!plot) {
									plot = document.createElement("div");
									plot.setAttribute("class", "graphicaldebugging-plot");
									plot.setAttribute("data-system", system);
								}
								return plot;
							});

							for (let i = 0; i < plots.length; ++i) {
								let currentPlot = document.body.getElementsByClassName('graphicaldebugging-plot')[i];
								if (currentPlot !== plots[i]) {
									document.body.insertBefore(plots[i], currentPlot || null);
								}
							}
							if (plots.length === 1) {
								plots[0].setAttribute("style", "margin:0;padding:0;width:100%;height:100%;");
							} else if (plots.length > 1) {
								for (let plot of plots) {
									plot.setAttribute("style", "margin:0;padding:0;width:100%;height:100vw;");
								}
							}
							return plots;
						}

						var config = {
							modeBarButtonsToAdd: [{
								name: 'followGeometry',
								title: 'Hold view',
								icon: function() {
									let icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
									icon.setAttribute('viewBox', '0 0 16 16');
									icon.setAttribute('class', 'icon graphicaldebugging-follow-icon');
									icon.setAttribute('height', '1em');
									icon.setAttribute('width', '1em');
									icon.setAttribute('aria-hidden', 'true');
									let path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
									path.setAttribute('d', unpinIconPath);
									icon.appendChild(path);
									return icon;
								},
								click: function(plot) {
									togglePlotFollow(plot);
								}
							}],
							modeBarButtonsToRemove: ['select', 'lasso', 'resetScale', 'toImage', 'sendDataToCloud'],
							displaylogo: false,
							responsive: false,
							scrollZoom: true
						};
					</script>
				</head>
				<body style="margin:0;padding:0;height:100%;overflow-x:hidden;">
					<div id="empty-state" style="color:var(--vscode-descriptionForeground);font-family:var(--vscode-font-family);padding:1em;">
						Add variables in Graphical Watch to visualize them here.
					</div>
					<script>
						function updatePlotButton(plot, state) {
							let icon = plot.querySelector('.graphicaldebugging-follow-icon');
							if (!icon) {
								return;
							}
							let button = icon.parentElement;
							let group = button.parentElement;
							let modebar = group.parentElement;
							if (modebar && modebar.firstChild !== group) {
								modebar.insertBefore(group, modebar.firstChild);
							}
							button.classList.add('graphicaldebugging-follow-button');
							button.setAttribute('aria-label', state.follow ? 'Hold view' : 'Auto-adjust view');
							button.setAttribute('data-title', state.follow ? 'Hold view' : 'Auto-adjust view');
							icon.querySelector('path').setAttribute(
								'd',
								state.follow ? unpinIconPath : pinnedIconPath
							);
						}

						function renderPlot(plot, state) {
							let plotData = state.plotData;
							let message = state.message;
							let layout = getLayout(message.color, message.gridcolor, message.activecolor, message.projection);
							layout.uirevision = state.revision;
							layout.geo.projection.rotation.lon = state.follow ? plotData.lonmid : state.longitude;
							if (plotData.system === 'geographic') {
								layout.geo.fitbounds = state.follow ? 'locations' : false;
							}
							if (plotData.scaleanchor) {
								layout.yaxis.scaleanchor = 'x';
							}

							state.programmatic = true;
							let renderToken = ++state.renderToken;
							return Plotly.react(plot, plotData.traces, layout, config).then(() => {
								attachPlotListener(plot);
								updatePlotButton(plot, state);
								return resizePlot(plot, state);
							}).then(() => {
								if (state.renderToken === renderToken) {
									state.programmatic = false;
								}
							});
						}

						function resizePlot(plot, state) {
							let resizeToken = ++state.resizeToken;
							state.resizing = true;
							return Plotly.Plots.resize(plot).then(() => {
								if (state.resizeToken === resizeToken) {
									state.resizing = false;
								}
							});
						}

						function resizePlots() {
							for (let plot of Array.from(document.body.getElementsByClassName('graphicaldebugging-plot'))) {
								let state = plotStates.get(plot);
								if (state && !state.programmatic) {
									resizePlot(plot, state);
								}
							}
						}

						window.addEventListener('resize', resizePlots);
						new ResizeObserver(resizePlots).observe(document.body);

						function attachPlotListener(plot) {
							if (plotListeners.has(plot)) {
								return;
							}
							plotListeners.add(plot);
							plot.on('plotly_relayout', eventData => {
								let state = plotStates.get(plot);
								if (!state || state.programmatic || state.resizing) {
									return;
								}
								if (isPlotReset(state.plotData.system, eventData)) {
									setPlotFollow(plot, state, true);
								} else if (state.follow) {
									state.follow = false;
									updatePlotButton(plot, state);
								}
							});
						}

						function isPlotReset(system, eventData) {
							if (system === 'geographic') {
								if (eventData['geo.fitbounds'] === 'locations') {
									return true;
								}
								const hasCenter = eventData['geo.center.lon'] !== undefined
									&& eventData['geo.center.lat'] !== undefined;
								const hasRotation = eventData['geo.projection.rotation.lon'] !== undefined;
								const hasFitbounds = eventData['geo.fitbounds'] !== undefined;
								const hasScaleOrLatitude = eventData['geo.projection.scale'] !== undefined
									|| eventData['geo.projection.rotation.lat'] !== undefined;
								return hasCenter && hasRotation && hasFitbounds && hasScaleOrLatitude;
							}
							return eventData['xaxis.autorange'] === true
								|| eventData['yaxis.autorange'] === true;
						}

						function setPlotFollow(plot, state, follow) {
							if (state.follow === follow) {
								return;
							}
							state.follow = follow;
							if (follow) {
								++state.followGeneration;
								state.longitude = state.plotData.lonmid;
								state.revision = state.baseRevision + ':follow:' + state.dataRevision + ':' + state.followGeneration;
								renderPlot(plot, state);
							}
							updatePlotButton(plot, state);
						}

						function togglePlotFollow(plot) {
							let state = plotStates.get(plot);
							if (state) {
								setPlotFollow(plot, state, !state.follow);
							}
						}

						window.addEventListener('message', event => {
							document.getElementById('empty-state').style.display =
								event.data.plots.length === 0 ? 'block' : 'none';
							let plots = setupPlotElements(event.data.plots.map(plot => plot.system));
							for (let i = 0 ; i < event.data.plots.length ; ++i) {
								let plotData = event.data.plots[i];
								let baseRevision = plotData.system + ':' + event.data.projection;
								let plotState = plotStates.get(plots[i]);
								if (!plotState) {
									plotState = {
										baseRevision: baseRevision,
										dataRevision: event.data.revision,
										followGeneration: 0,
										follow: true,
										revision: baseRevision + ':follow:' + event.data.revision + ':0',
										longitude: plotData.lonmid,
										renderToken: 0,
										resizeToken: 0,
										programmatic: false
									};
									plotStates.set(plots[i], plotState);
								} else if (plotState.baseRevision !== baseRevision) {
									plotState.baseRevision = baseRevision;
									plotState.dataRevision = event.data.revision;
									if (plotState.follow) {
										plotState.revision = baseRevision + ':follow:' + event.data.revision + ':' + plotState.followGeneration;
										plotState.longitude = plotData.lonmid;
									}
								} else if (plotState.dataRevision !== event.data.revision) {
									plotState.dataRevision = event.data.revision;
									if (plotState.follow) {
										plotState.revision = baseRevision + ':follow:' + event.data.revision + ':' + plotState.followGeneration;
										plotState.longitude = plotData.lonmid;
									}
								}
								plotState.message = event.data;
								plotState.plotData = plotData;
								updatePlotButton(plots[i], plotState);
								renderPlot(plots[i], plotState);
							}
						});

						const vscode = acquireVsCodeApi();
						vscode.postMessage({ initialized: true });
					</script>
				</body>
			</html>`;
	}

	private _view: vscode.WebviewView | undefined;
	private _latestMessage: any;
	private _initialized = false;
}