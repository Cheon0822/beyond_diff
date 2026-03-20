(function () {
    const vscode = acquireVsCodeApi();

    let leftPath = null;
    let rightPath = null;
    let leftEntries = null;
    let rightEntries = null;
    let comparisonResults = null;
    let currentTab = 'compare';
    const collapsedPaths = new Set();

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

    window.toggleFold = function(path, event) {
        if (event) event.stopPropagation();
        if (collapsedPaths.has(path)) {
            collapsedPaths.delete(path);
        } else {
            collapsedPaths.add(path);
        }
        reRenderUnifiedTree();
    };

    window.clearPaths = function() {
        leftPath = null;
        rightPath = null;
        leftEntries = null;
        rightEntries = null;
        comparisonResults = null;
        collapsedPaths.clear();
        document.getElementById('left-path').textContent = 'No selection';
        document.getElementById('right-path').textContent = 'No selection';
        reRenderUnifiedTree();
        vscode.postMessage({ command: 'alert', text: 'Paths cleared' });
    };

    function reRenderUnifiedTree() {
        const body = document.getElementById('diff-body');
        if (!body) return;

        if (!leftPath && !rightPath) {
            body.innerHTML = '<div class="empty-state">Select items to compare. You can also drag & drop here!</div>';
            return;
        }

        body.innerHTML = '';

        const allPaths = new Map();
        if (leftEntries) flattenEntries(leftEntries, allPaths, 'left');
        if (rightEntries) flattenEntries(rightEntries, allPaths, 'right');

        // Special case for single file comparison if not in a folder tree
        if (!leftEntries && leftPath) {
            const name = leftPath.split(/[\\/]/).pop();
            const existing = allPaths.get(name) || { left: null, right: null };
            existing.left = { name, relativePath: name, isDirectory: false };
            allPaths.set(name, existing);
        }
        if (!rightEntries && rightPath) {
            const name = rightPath.split(/[\\/]/).pop();
            const existing = allPaths.get(name) || { left: null, right: null };
            existing.right = { name, relativePath: name, isDirectory: false };
            allPaths.set(name, existing);
        }

        const sortedPaths = Array.from(allPaths.keys()).sort((a, b) => a.localeCompare(b));

        sortedPaths.forEach(path => {
            const segments = path.split(/[\\/]/);
            let isHidden = false;
            let currentParent = '';
            for (let i = 0; i < segments.length - 1; i++) {
                currentParent = currentParent ? `${currentParent}/${segments[i]}` : segments[i];
                const checkPath = path.includes('\\') ? currentParent.replace(/\//g, '\\') : currentParent;
                if (collapsedPaths.has(checkPath)) {
                    isHidden = true;
                    break;
                }
            }
            if (isHidden) return;

            const data = allPaths.get(path);
            const row = document.createElement('div');
            row.className = 'diff-row';
            
            const depth = segments.length - 1;
            const indentation = (depth * 25) + 15;
            
            let status = (comparisonResults && comparisonResults[path]) ? comparisonResults[path] : '';
            let statusClass = '';
            if (status) {
                if (status === 'same') statusClass = 'diff-same';
                else statusClass = 'diff-modified';
            }

            const isDir = (data.left?.isDirectory || data.right?.isDirectory);

            // Left Cell
            const leftCell = document.createElement('div');
            leftCell.className = 'diff-cell left';
            leftCell.style.paddingLeft = `${indentation}px`;
            if (data.left) {
                const foldIcon = isDir ? `<span class="fold-icon" onclick="toggleFold('${path}', event)">${collapsedPaths.has(path) ? '▶' : '▼'}</span>` : '<span class="fold-icon"></span>';
                const fileIcon = data.left.isDirectory ? '📁' : '📄';
                leftCell.innerHTML = `${foldIcon}<span class="icon">${fileIcon}</span><span class="label ${statusClass}">${data.left.name}</span>`;
                if (!data.left.isDirectory) {
                    leftCell.onclick = () => vscode.postMessage({ command: 'openDiff', relativePath: path });
                } else {
                    leftCell.onclick = (e) => toggleFold(path, e);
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
                const foldIcon = isDir ? `<span class="fold-icon" onclick="toggleFold('${path}', event)">${collapsedPaths.has(path) ? '▶' : '▼'}</span>` : '<span class="fold-icon"></span>';
                const fileIcon = data.right.isDirectory ? '📁' : '📄';
                rightCell.innerHTML = `${foldIcon}<span class="icon">${fileIcon}</span><span class="label ${statusClass}">${data.right.name}</span>`;
                if (!data.right.isDirectory) {
                    rightCell.onclick = () => vscode.postMessage({ command: 'openDiff', relativePath: path });
                } else {
                    rightCell.onclick = (e) => toggleFold(path, e);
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

    window.selectFile = function(side) {
        vscode.postMessage({ command: 'selectFile', side: side });
    };

    window.switchTab = function(tab) {
        currentTab = tab;
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        const tabEl = document.querySelector(`.tab[onclick="switchTab('${tab}')"]`);
        if (tabEl) tabEl.classList.add('active');

        if (tab === 'text') {
            document.getElementById('compare-container').classList.remove('active');
            document.getElementById('text-container').classList.add('active');
            document.querySelector('.compare-header').style.display = 'none';
        } else {
            document.getElementById('text-container').classList.remove('active');
            document.getElementById('compare-container').classList.add('active');
            document.querySelector('.compare-header').style.display = 'block';
        }
        
        vscode.postMessage({ command: 'switchTab', tab: tab });
        reRenderUnifiedTree();
    };

    // --- Global Intuitive Drag and Drop ---
    const overlay = document.getElementById('drop-overlay');
    const dropSides = document.querySelectorAll('.drop-side');
    let dragCounter = 0;

    window.addEventListener('dragenter', (e) => {
        e.preventDefault();
        dragCounter++;
        if (dragCounter === 1) {
            overlay.classList.add('active');
        }
    });

    window.addEventListener('dragleave', (e) => {
        dragCounter--;
        if (dragCounter === 0) {
            overlay.classList.remove('active');
        }
    });

    window.addEventListener('dragover', (e) => {
        e.preventDefault();
    });

    dropSides.forEach(side => {
        side.addEventListener('dragenter', () => side.classList.add('drag-over'));
        side.addEventListener('dragleave', () => side.classList.remove('drag-over'));
        side.addEventListener('drop', (e) => {
            e.preventDefault();
            dragCounter = 0;
            overlay.classList.remove('active');
            side.classList.remove('drag-over');
            
            const targetSide = side.getAttribute('data-side');
            let path = '';
            if (e.dataTransfer.items) {
                for (let i = 0; i < e.dataTransfer.items.length; i++) {
                    if (e.dataTransfer.items[i].kind === 'string' && e.dataTransfer.items[i].type === 'text/plain') {
                        path = e.dataTransfer.getData('text/plain');
                    }
                }
            }
            if (!path) path = e.dataTransfer.getData('text/plain') || e.dataTransfer.getData('text/uri-list');
            
            if (path && (path.includes('/') || path.includes('\\'))) {
                path = path.split('\n')[0].trim();
                vscode.postMessage({ command: 'onDrop', side: targetSide, path: path });
            }
        });
    });

    window.addEventListener('message', event => {
        const message = event.data;
        switch (message.command) {
            case 'folderSelected':
            case 'fileSelected':
                if (message.side === 'left') {
                    leftPath = message.path;
                    leftEntries = message.entries || null;
                    document.getElementById('left-path').textContent = leftPath;
                } else {
                    rightPath = message.path;
                    rightEntries = message.entries || null;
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
