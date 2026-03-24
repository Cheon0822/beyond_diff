(function () {
    const vscode = acquireVsCodeApi();

    let leftPath = null;
    let rightPath = null;
    let leftEntries = null;
    let rightEntries = null;
    let comparisonResults = null;
    let currentTab = 'compare';
    let ignoreLineEndings = true;
    let ignoreTimestamps = true;
    let showOnlyDifferent = false;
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

    window.swapPaths = function() {
        vscode.postMessage({ command: 'swapPaths' });
    };

    window.addExclude = function(pattern) {
        const input = document.getElementById('exclude-extensions');
        let current = input.value.trim();
        const cleanPattern = pattern.startsWith('.') ? pattern : pattern;
        if (current) {
            if (!current.includes(cleanPattern)) {
                input.value = current + ', ' + cleanPattern;
            }
        } else {
            input.value = cleanPattern;
        }
        updateFilters();
    };

    function getUnifiedTree() {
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
        return allPaths;
    }

    function reRenderUnifiedTree() {
        const body = document.getElementById('diff-rows-container');
        if (!body) return;
        
        const scrollContainer = document.getElementById('diff-body');
        const scrollTop = scrollContainer.scrollTop;
        body.innerHTML = '';
        
        const allPaths = getUnifiedTree();
        const displayedPaths = new Set();
        
        if (showOnlyDifferent && comparisonResults) {
            for (const [path, status] of Object.entries(comparisonResults)) {
                if (status !== 'same' && status !== '') {
                    displayedPaths.add(path);
                    const segments = path.split(/[\\/]/);
                    let currentParent = '';
                    for (let i = 0; i < segments.length - 1; i++) {
                        currentParent = currentParent ? `${currentParent}/${segments[i]}` : segments[i];
                        displayedPaths.add(currentParent);
                    }
                }
            }
        } else {
            allPaths.forEach((_, path) => displayedPaths.add(path));
        }

        const sortedPaths = Array.from(allPaths.keys())
            .filter(path => displayedPaths.has(path))
            .sort((a, b) => a.localeCompare(b));

        if (sortedPaths.length === 0 && showOnlyDifferent) {
            body.innerHTML = '<div class="empty-state">No differences found with current settings!</div>';
            renderMinimap([]);
            return;
        }

        const fragment = document.createDocumentFragment();
        const treeItems = [];

        sortedPaths.forEach(path => {
            const segments = path.split(/[\\/]/);
            let isHidden = false;
            let currentParent = '';
            for (let i = 0; i < segments.length - 1; i++) {
                currentParent = currentParent ? `${currentParent}/${segments[i]}` : segments[i];
                if (collapsedPaths.has(currentParent)) {
                    isHidden = true;
                    break;
                }
            }
            if (isHidden) return;

            const data = allPaths.get(path);
            const row = document.createElement('div');
            row.className = 'diff-row grid-layout';
            
            const depth = segments.length - 1;
            const indentation = (depth * 25) + 15;
            
            let status = (comparisonResults && comparisonResults[path]) ? comparisonResults[path] : '';
            if (status === 'same') status = ''; 
            
            let statusClass = '';
            if (status) {
                if (status === 'different') statusClass = 'diff-modified';
                else if (status === 'only-left') statusClass = 'diff-only-left';
                else if (status === 'only-right') statusClass = 'diff-only-right';
            }

            const isDir = (data.left?.isDirectory || data.right?.isDirectory);

            // Left Slot
            const leftCell = document.createElement('div');
            leftCell.className = 'diff-cell left left-slot';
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
            // 1. Pad Left
            const padLeft = document.createElement('div');
            padLeft.className = 'slot-pad-left';
            row.appendChild(padLeft);

            row.appendChild(leftCell);

            // Center Slot (Gutter)
            const centerCell = document.createElement('div');
            centerCell.className = 'center-slot';
            if (status) {
                const dot = document.createElement('div');
                dot.className = `status-dot ${statusClass}`;
                centerCell.appendChild(dot);
            }
            row.appendChild(centerCell);

            // Right Slot
            const rightCell = document.createElement('div');
            rightCell.className = 'diff-cell right right-slot';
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

            // 5. Pad Right
            const padRight = document.createElement('div');
            padRight.className = 'slot-pad-right';
            row.appendChild(padRight);

            fragment.appendChild(row);
        });

        body.appendChild(fragment);
        scrollContainer.scrollTop = scrollTop;
        document.querySelector('.empty-state').style.display = sortedPaths.length ? 'none' : 'block';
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
                document.getElementById('ignore-line-endings').checked = message.ignoreLineEndings;
                document.getElementById('ignore-timestamps').checked = message.ignoreTimestamps;
                document.getElementById('view-diff').checked = message.showOnlyDifferent;
                document.getElementById('view-all').checked = !message.showOnlyDifferent;
                ignoreLineEndings = message.ignoreLineEndings;
                ignoreTimestamps = message.ignoreTimestamps;
                showOnlyDifferent = message.showOnlyDifferent;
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
            case 'pathsSwapped':
                leftPath = message.leftPath;
                rightPath = message.rightPath;
                leftEntries = message.leftEntries;
                rightEntries = message.rightEntries;
                document.getElementById('left-path').textContent = leftPath || 'No selection';
                document.getElementById('right-path').textContent = rightPath || 'No selection';
                // Note: comparisonResults is NOT cleared here
                break;
            case 'comparisonResults':
                comparisonResults = message.results;
                reRenderUnifiedTree();
                break;
            case 'swapResults':
                if (comparisonResults) {
                    const newResults = {};
                    for (const [path, status] of Object.entries(comparisonResults)) {
                        if (status === 'only-left') newResults[path] = 'only-right';
                        else if (status === 'only-right') newResults[path] = 'only-left';
                        else newResults[path] = status;
                    }
                    comparisonResults = newResults;
                }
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

    window.updateFilters = function(isViewChange = false) {
        const includeVal = document.getElementById('include-extensions').value;
        const excludeVal = document.getElementById('exclude-extensions').value;
        
        const oldShowOnlyDifferent = showOnlyDifferent;
        ignoreLineEndings = document.getElementById('ignore-line-endings').checked;
        ignoreTimestamps = document.getElementById('ignore-timestamps').checked;
        showOnlyDifferent = document.getElementById('view-diff').checked;

        if (isViewChange === true && showOnlyDifferent !== oldShowOnlyDifferent) {
            // Local re-render for view mode changes
            reRenderUnifiedTree();
        }

        const parseExtensions = (str) => {
            return str.split(',')
                .map(s => s.trim())
                .filter(s => s.length > 0);
        };

        vscode.postMessage({
            command: 'updateFilters',
            includeExtensions: parseExtensions(includeVal),
            excludeExtensions: parseExtensions(excludeVal),
            ignoreLineEndings,
            ignoreTimestamps,
            showOnlyDifferent
        });
    };

    document.getElementById('include-extensions').addEventListener('change', () => updateFilters(false));
    document.getElementById('exclude-extensions').addEventListener('change', () => updateFilters(false));
    document.getElementById('ignore-line-endings').addEventListener('change', () => updateFilters(false));
    document.getElementById('ignore-timestamps').addEventListener('change', () => updateFilters(false));
    document.getElementById('view-diff').addEventListener('change', () => updateFilters(true));
    document.getElementById('view-all').addEventListener('change', () => updateFilters(true));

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
})();
