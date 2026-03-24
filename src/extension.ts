// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import { scanDirectory, compareTrees, FileEntry, FilterOptions, ComparisonOptions } from './comparisonEngine';

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {
	console.log('Beyond Diff: Activating...');

	context.subscriptions.push(
		vscode.commands.registerCommand('beyond-diff.open', () => {
			BeyondDiffPanel.createOrShow(context);
		}),
		vscode.commands.registerCommand('beyond-diff.selectLeft', (uri: vscode.Uri) => {
			BeyondDiffPanel.selectPath(context, 'left', uri);
		}),
		vscode.commands.registerCommand('beyond-diff.selectRight', (uri: vscode.Uri) => {
			BeyondDiffPanel.selectPath(context, 'right', uri);
		}),
		vscode.commands.registerCommand('beyond-diff.compareSelected', (uri: vscode.Uri, uris: vscode.Uri[]) => {
			BeyondDiffPanel.compareSelected(context, uris || [uri]);
		})
	);
}

/**
 * Manages Beyond Diff Webview panels
 */
class BeyondDiffPanel {
	/**
	 * Track the currently panel. Only allow a single panel to exist at a time.
	 */
	public static currentPanel: BeyondDiffPanel | undefined;

	public static readonly viewType = 'beyondDiff';

	private readonly _panel: vscode.WebviewPanel;
	private readonly _extensionUri: vscode.Uri;
	private readonly _context: vscode.ExtensionContext;
	private _disposables: vscode.Disposable[] = [];
	private _leftPath: string | undefined;
	private _rightPath: string | undefined;
	private _currentTab: string = 'folder';
	private _leftEntries: FileEntry[] | undefined;
	private _rightEntries: FileEntry[] | undefined;
	private _tempFiles: vscode.Uri[] = [];
	private _includeExtensions: string[] = [];
	private _excludeExtensions: string[] = [];
	private _ignoreLineEndings: boolean = true;
	private _ignoreTimestamps: boolean = true;
	private _showOnlyDifferent: boolean = false;

	public static async selectPath(context: vscode.ExtensionContext, side: 'left' | 'right', uri: vscode.Uri) {
		BeyondDiffPanel.createOrShow(context);
		if (BeyondDiffPanel.currentPanel) {
			const path = uri.fsPath;
			const fs = require('fs');
			if (fs.existsSync(path)) {
				const stats = fs.statSync(path);
				if (stats.isDirectory()) {
					const entries = await scanDirectory(path, path, BeyondDiffPanel.currentPanel.getFilterOptions());
					if (side === 'left') {
						BeyondDiffPanel.currentPanel._leftPath = path;
						BeyondDiffPanel.currentPanel._leftEntries = entries;
					} else {
						BeyondDiffPanel.currentPanel._rightPath = path;
						BeyondDiffPanel.currentPanel._rightEntries = entries;
					}
					BeyondDiffPanel.currentPanel._panel.webview.postMessage({
						command: 'folderSelected',
						side: side,
						path: path,
						entries: entries
					});
				} else {
					if (side === 'left') {
						BeyondDiffPanel.currentPanel._leftPath = path;
						BeyondDiffPanel.currentPanel._leftEntries = undefined;
					} else {
						BeyondDiffPanel.currentPanel._rightPath = path;
						BeyondDiffPanel.currentPanel._rightEntries = undefined;
					}
					BeyondDiffPanel.currentPanel._panel.webview.postMessage({
						command: 'fileSelected',
						side: side,
						path: path
					});
				}
			}
		}
	}

	public static async compareSelected(context: vscode.ExtensionContext, uris: vscode.Uri[]) {
		if (!uris || uris.length < 2) {
			vscode.window.showErrorMessage('Please select at least two items to compare.');
			return;
		}

		BeyondDiffPanel.createOrShow(context);
		if (BeyondDiffPanel.currentPanel) {
			const leftUri = uris[0];
			const rightUri = uris[1];
			const fs = require('fs');
			const options = BeyondDiffPanel.currentPanel.getFilterOptions();

			// Process Left
			BeyondDiffPanel.currentPanel._leftPath = leftUri.fsPath;
			if (fs.existsSync(leftUri.fsPath)) {
				const leftStats = fs.statSync(leftUri.fsPath);
				if (leftStats.isDirectory()) {
					BeyondDiffPanel.currentPanel._leftEntries = await scanDirectory(leftUri.fsPath, leftUri.fsPath, options);
				} else {
					BeyondDiffPanel.currentPanel._leftEntries = undefined;
				}
			}

			// Process Right
			BeyondDiffPanel.currentPanel._rightPath = rightUri.fsPath;
			if (fs.existsSync(rightUri.fsPath)) {
				const rightStats = fs.statSync(rightUri.fsPath);
				if (rightStats.isDirectory()) {
					BeyondDiffPanel.currentPanel._rightEntries = await scanDirectory(rightUri.fsPath, rightUri.fsPath, options);
				} else {
					BeyondDiffPanel.currentPanel._rightEntries = undefined;
				}
			}

			// Send to Webview
			BeyondDiffPanel.currentPanel._panel.webview.postMessage({
				command: 'folderSelected',
				side: 'left',
				path: BeyondDiffPanel.currentPanel._leftPath,
				entries: BeyondDiffPanel.currentPanel._leftEntries
			});
			BeyondDiffPanel.currentPanel._panel.webview.postMessage({
				command: 'folderSelected',
				side: 'right',
				path: BeyondDiffPanel.currentPanel._rightPath,
				entries: BeyondDiffPanel.currentPanel._rightEntries
			});

			// Trigger Compare
			if (BeyondDiffPanel.currentPanel._leftEntries && BeyondDiffPanel.currentPanel._rightEntries) {
				const results = await compareTrees(
					BeyondDiffPanel.currentPanel._leftEntries, 
					BeyondDiffPanel.currentPanel._rightEntries,
					{
						ignoreLineEndings: BeyondDiffPanel.currentPanel._ignoreLineEndings,
						ignoreTimestamps: BeyondDiffPanel.currentPanel._ignoreTimestamps,
						leftRoot: BeyondDiffPanel.currentPanel._leftPath,
						rightRoot: BeyondDiffPanel.currentPanel._rightPath
					}
				);
				BeyondDiffPanel.currentPanel._panel.webview.postMessage({
					command: 'comparisonResults',
					results: results
				});
			} else if (BeyondDiffPanel.currentPanel._leftPath && BeyondDiffPanel.currentPanel._rightPath) {
				// Fallback to file comparison if at least one is a file
				vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(BeyondDiffPanel.currentPanel._leftPath), vscode.Uri.file(BeyondDiffPanel.currentPanel._rightPath), 'File Comparison');
			}
		}
	}

	public getFilterOptions(): FilterOptions {
		return {
			includeExtensions: this._includeExtensions,
			excludeExtensions: [], // We'll use excludePatterns for everything now or mix
			excludePatterns: this._excludeExtensions
		};
	}

	private async refreshAll() {
		const options = this.getFilterOptions();
		if (this._leftPath) {
			const fs = require('fs');
			if (fs.existsSync(this._leftPath) && fs.statSync(this._leftPath).isDirectory()) {
				this._leftEntries = await scanDirectory(this._leftPath, this._leftPath, options);
				this._panel.webview.postMessage({
					command: 'folderSelected',
					side: 'left',
					path: this._leftPath,
					entries: this._leftEntries
				});
			}
		}
		if (this._rightPath) {
			const fs = require('fs');
			if (fs.existsSync(this._rightPath) && fs.statSync(this._rightPath).isDirectory()) {
				this._rightEntries = await scanDirectory(this._rightPath, this._rightPath, options);
				this._panel.webview.postMessage({
					command: 'folderSelected',
					side: 'right',
					path: this._rightPath,
					entries: this._rightEntries
				});
			}
		}
		if (this._leftEntries && this._rightEntries) {
			const results = await compareTrees(
				this._leftEntries, 
				this._rightEntries,
				{
					ignoreLineEndings: this._ignoreLineEndings,
					ignoreTimestamps: this._ignoreTimestamps,
					leftRoot: this._leftPath,
					rightRoot: this._rightPath
				}
			);
			this._panel.webview.postMessage({
				command: 'comparisonResults',
				results: results
			});
		}
	}

	public static createOrShow(context: vscode.ExtensionContext) {
		const extensionUri = context.extensionUri;
		const column = vscode.window.activeTextEditor
			? vscode.window.activeTextEditor.viewColumn
			: undefined;

		// If we already have a panel, show it.
		if (BeyondDiffPanel.currentPanel) {
			BeyondDiffPanel.currentPanel._panel.reveal(column);
			return;
		}

		// Otherwise, create a new panel.
		const panel = vscode.window.createWebviewPanel(
			BeyondDiffPanel.viewType,
			'Beyond Diff',
			column || vscode.ViewColumn.One,
			{
				// Enable javascript in the webview
				enableScripts: true,
				// Keep the webview state even when not visible
				retainContextWhenHidden: true,

				// And restrict the webview to only loading content from our extension's `media` directory.
				localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')]
			}
		);

		BeyondDiffPanel.currentPanel = new BeyondDiffPanel(panel, context);
	}

	private constructor(panel: vscode.WebviewPanel, context: vscode.ExtensionContext) {
		this._panel = panel;
		this._context = context;
		this._extensionUri = context.extensionUri;

		// Load filters from globalState
		this._includeExtensions = this._context.globalState.get<string[]>('includeExtensions', []);
		this._excludeExtensions = this._context.globalState.get<string[]>('excludeExtensions', []);
		this._ignoreLineEndings = this._context.globalState.get<boolean>('ignoreLineEndings', true);
		this._ignoreTimestamps = this._context.globalState.get<boolean>('ignoreTimestamps', true);
		this._showOnlyDifferent = this._context.globalState.get<boolean>('showOnlyDifferent', false);

		// Restore state - Only currentTab for session flicker prevention if needed, but paths should be reset on fresh start
		// As requested, we won't restore paths from workspaceState here.
		this._currentTab = 'folder';

		// Set the webview's initial html content
		this._update();

		// Listen for when the panel is disposed
		// This happens when the user closes the panel or when the panel is closed programmatically
		this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

		// Update the content based on view state changes
		this._panel.onDidChangeViewState(
			e => {
				if (this._panel.visible) {
					// Don't call _update() here as it resets the entire HTML and scroll position
					// Only call it if you explicitly need to refresh the content
				}
			},
			null,
			this._disposables
		);

		// Handle messages from the webview
		this._panel.webview.onDidReceiveMessage(
			async message => {
				switch (message.command) {
					case 'alert':
						vscode.window.showErrorMessage(message.text);
						return;
					case 'ready':
						this._panel.webview.postMessage({
							command: 'initFilters',
							includeExtensions: this._includeExtensions,
							excludeExtensions: this._excludeExtensions,
							ignoreLineEndings: this._ignoreLineEndings,
							ignoreTimestamps: this._ignoreTimestamps,
							showOnlyDifferent: this._showOnlyDifferent
						});
						this._restorePaths();
						return;
					case 'updateFilters':
						const oldInclude = JSON.stringify(this._includeExtensions);
						const oldExclude = JSON.stringify(this._excludeExtensions);
						const oldLineEndings = this._ignoreLineEndings;
						const oldTimestamps = this._ignoreTimestamps;

						this._includeExtensions = message.includeExtensions || [];
						this._excludeExtensions = message.excludeExtensions || [];
						this._ignoreLineEndings = message.ignoreLineEndings !== undefined ? message.ignoreLineEndings : this._ignoreLineEndings;
						this._ignoreTimestamps = message.ignoreTimestamps !== undefined ? message.ignoreTimestamps : this._ignoreTimestamps;
						this._showOnlyDifferent = message.showOnlyDifferent !== undefined ? message.showOnlyDifferent : this._showOnlyDifferent;
						
						this._context.globalState.update('includeExtensions', this._includeExtensions);
						this._context.globalState.update('excludeExtensions', this._excludeExtensions);
						this._context.globalState.update('ignoreLineEndings', this._ignoreLineEndings);
						this._context.globalState.update('ignoreTimestamps', this._ignoreTimestamps);
						this._context.globalState.update('showOnlyDifferent', this._showOnlyDifferent);
						
						// Only refresh/re-compare if something that affects comparison changed
						const comparisonChanged = 
							oldInclude !== JSON.stringify(this._includeExtensions) ||
							oldExclude !== JSON.stringify(this._excludeExtensions) ||
							oldLineEndings !== this._ignoreLineEndings ||
							oldTimestamps !== this._ignoreTimestamps;

						if (comparisonChanged) {
							this.refreshAll();
						}
						// No need to message if only showOnlyDifferent changed, 
						// as main.js will re-render itself.
						return;
					case 'swapPaths':
						const tempPath = this._leftPath;
						const tempEntries = this._leftEntries;
						this._leftPath = this._rightPath;
						this._leftEntries = this._rightEntries;
						this._rightPath = tempPath;
						this._rightEntries = tempEntries;
						
						this._context.globalState.update('leftPath', this._leftPath);
						this._context.globalState.update('rightPath', this._rightPath);
						
						this._panel.webview.postMessage({
							command: 'pathsSwapped',
							leftPath: this._leftPath,
							leftEntries: this._leftEntries,
							rightPath: this._rightPath,
							rightEntries: this._rightEntries
						});
						
						// Instant swap on frontend, no refreshAll needed
						this._panel.webview.postMessage({ command: 'swapResults' });
						return;
					case 'selectFolder':
						const folderUri = await vscode.window.showOpenDialog({
							canSelectFolders: true,
							canSelectFiles: false,
							canSelectMany: false,
							openLabel: 'Select Folder for Comparison'
						});
						if (folderUri && folderUri[0]) {
							const path = folderUri[0].fsPath;
							const entries = await scanDirectory(path, path, this.getFilterOptions());
							if (message.side === 'left') {
								this._leftPath = path;
								this._leftEntries = entries;
								this._panel.webview.postMessage({
									command: 'folderSelected',
									side: message.side,
									path: path,
									entries: this._leftEntries
								});
							} else {
								this._rightPath = path;
								this._rightEntries = entries;
								this._panel.webview.postMessage({
									command: 'folderSelected',
									side: message.side,
									path: path,
									entries: this._rightEntries
								});
							}
						}
						return;
					case 'compare':
						if (this._leftPath && this._rightPath) {
							if (this._leftEntries && this._rightEntries) {
								vscode.window.showInformationMessage('Comparing folders...');
								const results = await compareTrees(
									this._leftEntries, 
									this._rightEntries,
									{
										ignoreLineEndings: this._ignoreLineEndings,
										ignoreTimestamps: this._ignoreTimestamps,
										leftRoot: this._leftPath,
										rightRoot: this._rightPath
									}
								);
								this._panel.webview.postMessage({
									command: 'comparisonResults',
									results: results
								});
							} else {
								// Individual file comparison
								const leftUri = vscode.Uri.file(this._leftPath);
								const rightUri = vscode.Uri.file(this._rightPath);
								vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, 'File Comparison');
							}
						} else {
							vscode.window.showErrorMessage('Please select both left and right sides to compare.');
						}
						return;
					case 'selectFile':
						const fileUri = await vscode.window.showOpenDialog({
							canSelectFolders: false,
							canSelectFiles: true,
							canSelectMany: false,
							openLabel: 'Select File for Comparison'
						});
						if (fileUri && fileUri[0]) {
							const path = fileUri[0].fsPath;
							if (message.side === 'left') {
								this._leftPath = path;
								this._leftEntries = undefined;
							} else {
								this._rightPath = path;
								this._rightEntries = undefined;
							}
							this._panel.webview.postMessage({
								command: 'fileSelected',
								side: message.side,
								path: path
							});
						}
						return;
					case 'compareText':
						if (message.leftText !== undefined && message.rightText !== undefined) {
							const tmp = require('os').tmpdir();
							const pathChar = require('path').sep;
							const leftTmpPath = require('path').join(tmp, `beyond-diff-left-${Date.now()}.txt`);
							const rightTmpPath = require('path').join(tmp, `beyond-diff-right-${Date.now()}.txt`);
							
							require('fs').writeFileSync(leftTmpPath, message.leftText);
							require('fs').writeFileSync(rightTmpPath, message.rightText);
							
							const leftUri = vscode.Uri.file(leftTmpPath);
							const rightUri = vscode.Uri.file(rightTmpPath);
							
							this._tempFiles.push(leftUri, rightUri);
							
							vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, 'Text Comparison');
						}
						return;
					case 'onDrop':
						if (message.path) {
							let dropPath = message.path;
							console.log('Original drop path:', dropPath);

							// Handle file:// URIs
							if (dropPath.startsWith('file://')) {
								dropPath = dropPath.slice(7);
								// On Windows, file:///c:/... starts with /c:/
								if (process.platform === 'win32' && dropPath.startsWith('/')) {
									dropPath = dropPath.slice(1);
								}
							}
							
							try {
								dropPath = decodeURIComponent(dropPath);
							} catch (e) {
								console.error('Failed to decode drop path:', e);
							}
							
							const fs = require('fs');
							const path = require('path');
							dropPath = path.normalize(dropPath);
							console.log('Processed drop path:', dropPath);
							
							if (fs.existsSync(dropPath)) {
								const stats = fs.statSync(dropPath);
								if (stats.isDirectory()) {
									const entries = await scanDirectory(dropPath, dropPath, this.getFilterOptions());
									if (message.side === 'left') {
										this._leftPath = dropPath;
										this._leftEntries = entries;
									} else {
										this._rightPath = dropPath;
										this._rightEntries = entries;
									}
									this._panel.webview.postMessage({
										command: 'folderSelected',
										side: message.side,
										path: dropPath,
										entries: entries
									});
								} else {
									if (message.side === 'left') {
										this._leftPath = dropPath;
										this._leftEntries = undefined;
									} else {
										this._rightPath = dropPath;
										this._rightEntries = undefined;
									}
									this._panel.webview.postMessage({
										command: 'fileSelected',
										side: message.side,
										path: dropPath
									});
								}
							} else {
								console.error(`Path not found after processing: ${dropPath}`);
								this._panel.webview.postMessage({ command: 'alert', text: `Path not found: ${dropPath}` });
							}
						}
						return;
					case 'switchTab':
						this._currentTab = message.tab;
						return;
					case 'openDiff':
						if (this._leftPath && this._rightPath) {
							const leftFile = vscode.Uri.file(require('path').join(this._leftPath, message.relativePath));
							const rightFile = vscode.Uri.file(require('path').join(this._rightPath, message.relativePath));
							
							// Check if file exists on both sides
							const leftExists = require('fs').existsSync(leftFile.fsPath);
							const rightExists = require('fs').existsSync(rightFile.fsPath);

							if (leftExists && rightExists) {
								vscode.commands.executeCommand('vscode.diff', leftFile, rightFile, `${message.relativePath} (Comparison)`);
							} else if (leftExists) {
								vscode.window.showInformationMessage(`File only exists on the left: ${message.relativePath}`);
							} else if (rightExists) {
								vscode.window.showInformationMessage(`File only exists on the right: ${message.relativePath}`);
							}
						}
						return;
				}
			},
			null,
			this._disposables
		);
	}

	private async _restorePaths() {
		const fs = require('fs');
		const options = this.getFilterOptions();
		if (this._leftPath && fs.existsSync(this._leftPath)) {
			const stats = fs.statSync(this._leftPath);
			if (stats.isDirectory()) {
				this._leftEntries = await scanDirectory(this._leftPath, this._leftPath, options);
				this._panel.webview.postMessage({
					command: 'folderSelected',
					side: 'left',
					path: this._leftPath,
					entries: this._leftEntries
				});
			} else {
				this._panel.webview.postMessage({
					command: 'fileSelected',
					side: 'left',
					path: this._leftPath
				});
			}
		}
		if (this._rightPath && fs.existsSync(this._rightPath)) {
			const stats = fs.statSync(this._rightPath);
			if (stats.isDirectory()) {
				this._rightEntries = await scanDirectory(this._rightPath, this._rightPath, options);
				this._panel.webview.postMessage({
					command: 'folderSelected',
					side: 'right',
					path: this._rightPath,
					entries: this._rightEntries
				});
			} else {
				this._panel.webview.postMessage({
					command: 'fileSelected',
					side: 'right',
					path: this._rightPath
				});
			}
		}
	}

	public dispose() {
		BeyondDiffPanel.currentPanel = undefined;

		// Clean up temporary files
		const fs = require('fs');
		this._tempFiles.forEach(uri => {
			if (fs.existsSync(uri.fsPath)) {
				try {
					fs.unlinkSync(uri.fsPath);
				} catch (e) {}
			}
		});

		// Clean up our resources
		this._panel.dispose();

		while (this._disposables.length) {
			const x = this._disposables.pop();
			if (x) {
				x.dispose();
			}
		}
	}

	private _update() {
		const webview = this._panel.webview;
		this._panel.webview.html = this._getHtmlForWebview(webview);
	}

	private _getHtmlForWebview(webview: vscode.Webview) {
		// Local path to main script run in the webview
		const scriptPathOnDisk = vscode.Uri.joinPath(this._extensionUri, 'media', 'main.js');

		// And the uri we use to load this script in the webview
		const scriptUri = webview.asWebviewUri(scriptPathOnDisk);

		// Local path to css styles
		const stylePathOnDisk = vscode.Uri.joinPath(this._extensionUri, 'media', 'style.css');
		const styleUri = webview.asWebviewUri(stylePathOnDisk);

		// Use a nonce to only allow specific scripts to be run
		const nonce = getNonce();

		return `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<link href="${styleUri}" rel="stylesheet">
				<title>Beyond Diff</title>
				<script>
					const initialState = ${JSON.stringify({
						leftPath: this._leftPath,
						rightPath: this._rightPath,
						currentTab: this._currentTab
					})};
				</script>
			</head>
			<body>
				<div id="app">
					<div class="header">
						<h1>Beyond Diff</h1>
					</div>
					<div class="tabs">
						<div class="tab active" onclick="switchTab('compare')">Folder/File Compare</div>
						<div class="tab" onclick="switchTab('text')">Text Compare</div>
					</div>
					<div class="compare-header">
						<div class="path-bar grid-layout">
							<div class="slot-pad-left"></div>
							<div class="path-selection left-slot">
								<button class="icon-btn" onclick="selectFolder('left')" title="Select Folder">📁</button>
								<button class="icon-btn" onclick="selectFile('left')" title="Select File">📄</button>
								<span id="left-path">No selection</span>
							</div>
							<div class="center-slot">
								<button id="swap-btn" onclick="swapPaths()" title="Swap Left and Right">⇄</button>
							</div>
							<div class="path-selection right-slot">
								<button class="icon-btn" onclick="selectFolder('right')" title="Select Folder">📁</button>
								<button class="icon-btn" onclick="selectFile('right')" title="Select File">📄</button>
								<span id="right-path">No selection</span>
							</div>
							<div class="slot-pad-right"></div>
						</div>
						<div class="filters-bar grid-layout">
							<div class="slot-pad-left"></div>
							<div class="filter-group left-slot">
								<label title="Only show files with these extensions">Include:</label>
								<input type="text" id="include-extensions" placeholder=".ts, .js">
							</div>
							<div class="center-slot">
								<button class="clear-btn" onclick="clearPaths()" title="Reset All">
									<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
										<polyline points="3 6 5 6 21 6"></polyline>
										<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
										<line x1="10" y1="11" x2="10" y2="17"></line>
										<line x1="14" y1="11" x2="14" y2="17"></line>
									</svg>
								</button>
							</div>
							<div class="filter-group right-slot">
								<label title="Hide specific files or folders">Excludes:</label>
								<input type="text" id="exclude-extensions" placeholder="node_modules, .git">
							</div>
							<div class="slot-pad-right"></div>
						</div>
						<div class="options-bar">
							<div class="option-item">
								<input type="checkbox" id="ignore-line-endings">
								<label for="ignore-line-endings">Ignore Line Endings</label>
							</div>
							<div class="option-item">
								<input type="checkbox" id="ignore-timestamps">
								<label for="ignore-timestamps">Ignore Timestamps</label>
							</div>
							<div class="view-toggle">
								<label>View:</label>
								<div class="radio-group">
									<input type="radio" id="view-all" name="view-mode" value="all" checked>
									<label for="view-all">All</label>
									<input type="radio" id="view-diff" name="view-mode" value="diff">
									<label for="view-diff">Different Only</label>
								</div>
							</div>
						</div>
					</div>
					<div class="container active" id="compare-container">
						<div class="unified-diff-container" id="diff-container">
							<div class="diff-header-row grid-layout">
								<div class="slot-pad-left"></div>
								<div class="header-cell left-slot">Left Side</div>
								<div class="header-cell center-slot">•••</div>
								<div class="header-cell right-slot">Right Side</div>
								<div class="slot-pad-right"></div>
							</div>
							<div class="diff-body" id="diff-body">
								<div id="diff-rows-container"></div>
								<div class="empty-state">Select items to compare.</div>
							</div>
						</div>
					</div>
					<div class="text-compare-container" id="text-container">
						<div class="text-panel">
							<label>Left Text</label>
							<textarea id="left-text" placeholder="Paste left text here..."></textarea>
						</div>
						<div class="text-panel">
							<label>Right Text</label>
							<textarea id="right-text" placeholder="Paste right text here..."></textarea>
						</div>
					</div>
					<div class="toolbar">
						<button id="compare-btn">Compare</button>
					</div>

					<!-- Manual Path Input Modal -->
					<div id="manual-path-modal" class="modal-overlay">
						<div class="modal-content">
							<h3>Manual Path Entry</h3>
							<p>Paste the absolute path from the clipboard.</p>
							<input type="text" id="manual-path-input" placeholder="C:\path\to\your\folder_or_file">
							<div class="modal-buttons">
								<button class="primary-btn" onclick="submitManualPath()">OK</button>
								<button class="secondary-btn" onclick="closeManualInput()">Cancel</button>
							</div>
						</div>
					</div>
				</div>
				<script nonce="${nonce}" src="${scriptUri}"></script>
			</body>
			</html>`;
	}
}

function getNonce() {
	let text = '';
	const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) {
		text += possible.charAt(Math.floor(Math.random() * possible.length));
	}
	return text;
}


// This method is called when your extension is deactivated
export function deactivate() {}
