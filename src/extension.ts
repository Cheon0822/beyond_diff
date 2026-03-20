// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import { scanDirectory, compareTrees, FileEntry } from './comparisonEngine';

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {
	console.log('Congratulations, your extension "beyond-diff" is now active!');

	const openDisposable = vscode.commands.registerCommand('beyond-diff.open', () => {
		BeyondDiffPanel.createOrShow(context.extensionUri);
	});

	context.subscriptions.push(openDisposable);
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
	private _disposables: vscode.Disposable[] = [];
	private _leftPath: string | undefined;
	private _rightPath: string | undefined;
	private _leftEntries: FileEntry[] | undefined;
	private _rightEntries: FileEntry[] | undefined;

	public static createOrShow(extensionUri: vscode.Uri) {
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

				// And restrict the webview to only loading content from our extension's `media` directory.
				localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')]
			}
		);

		BeyondDiffPanel.currentPanel = new BeyondDiffPanel(panel, extensionUri);
	}

	private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
		this._panel = panel;
		this._extensionUri = extensionUri;

		// Set the webview's initial html content
		this._update();

		// Listen for when the panel is disposed
		// This happens when the user closes the panel or when the panel is closed programmatically
		this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

		// Update the content based on view state changes
		this._panel.onDidChangeViewState(
			e => {
				if (this._panel.visible) {
					this._update();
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
					case 'selectFolder':
						const folderUri = await vscode.window.showOpenDialog({
							canSelectFolders: true,
							canSelectFiles: false,
							canSelectMany: false,
							openLabel: 'Select Folder for Comparison'
						});
						if (folderUri && folderUri[0]) {
							const path = folderUri[0].fsPath;
							if (message.side === 'left') {
								this._leftPath = path;
								this._leftEntries = await scanDirectory(path);
								this._panel.webview.postMessage({
									command: 'folderSelected',
									side: message.side,
									path: path,
									entries: this._leftEntries
								});
							} else {
								this._rightPath = path;
								this._rightEntries = await scanDirectory(path);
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
						if (this._leftEntries && this._rightEntries) {
							const results = compareTrees(this._leftEntries, this._rightEntries);
							this._panel.webview.postMessage({
								command: 'comparisonResults',
								results: results
							});
						}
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

	public dispose() {
		BeyondDiffPanel.currentPanel = undefined;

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
			</head>
			<body>
				<div id="app">
					<div class="header">
						<h1>Beyond Diff</h1>
					</div>
					<div class="container">
						<div class="side-panel" id="left-panel">
							<div class="panel-header">
								<button onclick="selectFolder('left')">Select Left Folder</button>
								<span id="left-path">No folder selected</span>
							</div>
							<div class="tree-container" id="left-tree"></div>
						</div>
						<div class="side-panel" id="right-panel">
							<div class="panel-header">
								<button onclick="selectFolder('right')">Select Right Folder</button>
								<span id="right-path">No folder selected</span>
							</div>
							<div class="tree-container" id="right-tree"></div>
						</div>
					</div>
					<div class="toolbar">
						<button id="compare-btn">Compare</button>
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
