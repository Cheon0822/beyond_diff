(function () {
    const vscode = acquireVsCodeApi();

    window.selectFolder = function(side) {
        vscode.postMessage({
            command: 'selectFolder',
            side: side
        });
    };

    let leftPath = null;
    let rightPath = null;
    let leftEntries = null;
    let rightEntries = null;
    let comparisonResults = null;
    let currentTab = 'folder';

    function flattenEntries(entries, map, side) {
        if (!entries) return;
        entries.forEach(entry => {
            const existing = map.get(entry.relativePath) || { left: null, right: null };
            existing[side] = entry;
            map.set(entry.relativePath, existing);
            if (entry.children) {
                flattenEntries(entry.children, map, side);
            }
        });
    }

    function reRenderUnifiedTree() {
        const body = document.getElementById('diff-body');
        if (!body) return;

        if (!leftPath && !rightPath) {
            body.innerHTML = '<div class="empty-state">Select folders or files to compare</div>';
            return;
        }

        body.innerHTML = '';

        // Create a map of all unique relative paths
        const allPaths = new Map();

        if (leftEntries) {
            flattenEntries(leftEntries, allPaths, 'left');
        } else if (leftPath && currentTab === 'file') {
            const name = leftPath.split(/[\\/]/).pop();
            allPaths.set(name, { left: { name, relativePath: name, isDirectory: false }, right: null });
        }

        if (rightEntries) {
            flattenEntries(rightEntries, allPaths, 'right');
        } else if (rightPath && currentTab === 'file') {
            const name = rightPath.split(/[\\/]/).pop();
            const existing = allPaths.get(name) || { left: null, right: null };
            existing.right = { name, relativePath: name, isDirectory: false };
            allPaths.set(name, existing);
        }

        // Sort paths: Alphabetical but keeping relative structure logical
        const sortedPaths = Array.from(allPaths.keys()).sort((a, b) => {
            // Sort by path segments to keep folders and their contents together
            return a.localeCompare(b);
        });

        if (sortedPaths.length === 0) {
            body.innerHTML = '<div class="empty-state">No files to display</div>';
            return;
        }

        sortedPaths.forEach(path => {
            const data = allPaths.get(path);
            const row = document.createElement('div');
            row.className = 'diff-row';
            
            // Indentation - apply to cells, not the row!
            const depth = path.split(/[\\/]/).length - 1;
            const indentation = (depth * 25) + 15; // 25px per level + 15px base
            
            let statusClass = '';
            if (comparisonResults && comparisonResults[path]) {
                statusClass = `diff-${comparisonResults[path]}`;
            }

            // Left Cell
            const leftCell = document.createElement('div');
            leftCell.className = 'diff-cell left';
            leftCell.style.paddingLeft = `${indentation}px`;
            if (data.left) {
                const icon = data.left.isDirectory ? '📁' : '📄';
                leftCell.innerHTML = `<span class="icon">${icon}</span><span class="label ${statusClass}">${data.left.name}</span>`;
                if (!data.left.isDirectory) {
                    leftCell.onclick = () => vscode.postMessage({ command: 'openDiff', relativePath: path });
                }
            } else {
                leftCell.classList.add('placeholder-cell');
            }
            row.appendChild(leftCell);

            // Right Cell
            const rightCell = document.createElement('div');
            rightCell.className = 'diff-cell right';
            rightCell.style.paddingLeft = `${indentation}px`;
            if (data.right) {
                const icon = data.right.isDirectory ? '📁' : '📄';
                rightCell.innerHTML = `<span class="icon">${icon}</span><span class="label ${statusClass}">${data.right.name}</span>`;
                if (!data.right.isDirectory) {
                    rightCell.onclick = () => vscode.postMessage({ command: 'openDiff', relativePath: path });
                }
            } else {
                rightCell.classList.add('placeholder-cell');
            }
            row.appendChild(rightCell);

            body.appendChild(row);
        });
    }

    window.selectFolder = function(side) {
        vscode.postMessage({ command: 'selectFolder', side: side });
    };

    window.switchTab = function(tab) {
        currentTab = tab;
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        const tabEl = document.querySelector(`.tab[onclick="switchTab('${tab}')"]`);
        if (tabEl) tabEl.classList.add('active');

        if (tab === 'text') {
            document.getElementById('compare-container').classList.remove('active');
            document.getElementById('text-container').classList.add('active');
        } else {
            document.getElementById('text-container').classList.remove('active');
            document.getElementById('compare-container').classList.add('active');
        }
        
        vscode.postMessage({ command: 'switchTab', tab: tab });
        comparisonResults = null;
        reRenderUnifiedTree();
    };

    window.selectFile = function(side) {
        vscode.postMessage({ command: 'selectFile', side: side });
    };

    // Robust Drag and Drop
    function setupDnD() {
        document.querySelectorAll('.path-selection').forEach((panel, index) => {
            const side = index === 0 ? 'left' : 'right';
            
            panel.addEventListener('dragover', (e) => {
                e.preventDefault();
                panel.style.background = 'rgba(255, 255, 255, 0.1)';
            });

            panel.addEventListener('dragleave', () => {
                panel.style.background = '';
            });

            panel.addEventListener('drop', (e) => {
                e.preventDefault();
                panel.style.background = '';
                
                let path = '';
                if (e.dataTransfer.items) {
                    for (let i = 0; i < e.dataTransfer.items.length; i++) {
                        if (e.dataTransfer.items[i].kind === 'string' && e.dataTransfer.items[i].type === 'text/plain') {
                            path = e.dataTransfer.getData('text/plain');
                        }
                    }
                }
                
                if (!path) {
                    path = e.dataTransfer.getData('text/plain') || e.dataTransfer.getData('text/uri-list');
                }

                if (path && (path.includes('/') || path.includes('\\'))) {
                    path = path.split('\n')[0].trim();
                    vscode.postMessage({ command: 'onDrop', side: side, path: path });
                }
            });
        });
    }
    setupDnD();

    window.addEventListener('message', event => {
        const message = event.data;
        switch (message.command) {
            case 'folderSelected':
                if (message.side === 'left') {
                    leftPath = message.path;
                    leftEntries = message.entries;
                    document.getElementById('left-path').textContent = leftPath;
                } else {
                    rightPath = message.path;
                    rightEntries = message.entries;
                    document.getElementById('right-path').textContent = rightPath;
                }
                comparisonResults = null;
                reRenderUnifiedTree();
                break;
            case 'fileSelected':
                if (message.side === 'left') {
                    leftPath = message.path;
                    leftEntries = null;
                    document.getElementById('left-path').textContent = leftPath;
                } else {
                    rightPath = message.path;
                    rightEntries = null;
                    document.getElementById('right-path').textContent = rightPath;
                }
                comparisonResults = null;
                reRenderUnifiedTree();
                break;
            case 'comparisonResults':
                comparisonResults = message.results;
                reRenderUnifiedTree();
                break;
        }
    });

    document.getElementById('compare-btn').addEventListener('click', () => {
        if (currentTab === 'text') {
            const leftText = document.getElementById('left-text').value;
            const rightText = document.getElementById('right-text').value;
            vscode.postMessage({ command: 'compareText', leftText, rightText });
        } else {
            vscode.postMessage({ command: 'compare' });
        }
    });

    vscode.postMessage({ command: 'ready' });
}());
