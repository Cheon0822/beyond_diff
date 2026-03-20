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
            body.innerHTML = '<div class="empty-state">Select items to compare. Click path text to paste a path manually!</div>';
            return;
        }

        body.innerHTML = '';

        const allPaths = new Map();
        if (leftEntries) flattenEntries(leftEntries, allPaths, 'left');
        if (rightEntries) flattenEntries(rightEntries, allPaths, 'right');

        if (!leftEntries && leftPath) {
            const name = leftPath.split(/[\\/]/).pop() || leftPath;
            const existing = allPaths.get(name) || { left: null, right: null };
            existing.left = { name, relativePath: name, isDirectory: false };
            allPaths.set(name, existing);
        }
        if (!rightEntries && rightPath) {
            const name = rightPath.split(/[\\/]/).pop() || rightPath;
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

    let activeSideForInput = null;
    window.showManualInput = function(side) {
        activeSideForInput = side;
        const modal = document.getElementById('manual-path-modal');
        const input = document.getElementById('manual-path-input');
        const currentPath = side === 'left' ? leftPath : rightPath;
        input.value = currentPath || '';
        modal.classList.add('active');
        input.focus();
        input.select();
    };

    window.closeManualInput = function() {
        document.getElementById('manual-path-modal').classList.remove('active');
    };

    window.submitManualPath = function() {
        const path = document.getElementById('manual-path-input').value.trim();
        if (path) {
            vscode.postMessage({ command: 'onDrop', side: activeSideForInput, path: path });
        }
        closeManualInput();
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

    // Global listeners for DnD guidance
    window.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('drop', (e) => {
        e.preventDefault();
        vscode.postMessage({ 
            command: 'alert', 
            text: 'VS Code Webview security blocks getting file paths from Drag & Drop. Please click the path text and paste the path manually, or use the Select icons.'
        });
    });

    window.addEventListener('message', event => {
        const message = event.data;
        switch (message.command) {
            case 'initFilters':
                document.getElementById('include-extensions').value = message.includeExtensions.join(', ');
                document.getElementById('exclude-extensions').value = message.excludeExtensions.join(', ');
                break;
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

    const updateExtensions = () => {
        const includeVal = document.getElementById('include-extensions').value;
        const excludeVal = document.getElementById('exclude-extensions').value;
        
        const parseExtensions = (str) => {
            return str.split(',')
                .map(s => s.trim())
                .filter(s => s.length > 0)
                .map(s => s.startsWith('.') ? s : '.' + s);
        };

        vscode.postMessage({
            command: 'updateFilters',
            includeExtensions: parseExtensions(includeVal),
            excludeExtensions: parseExtensions(excludeVal)
        });
    };

    document.getElementById('include-extensions').addEventListener('change', updateExtensions);
    document.getElementById('exclude-extensions').addEventListener('change', updateExtensions);

    vscode.postMessage({ command: 'ready' });

    // Click path text for manual entry
    document.getElementById('left-path').onclick = () => window.showManualInput('left');
    document.getElementById('right-path').onclick = () => window.showManualInput('right');
    
    // Close modal on Esc or outside click
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeManualInput();
        if (e.key === 'Enter' && document.getElementById('manual-path-modal').classList.contains('active')) {
            submitManualPath();
        }
    });
}());
