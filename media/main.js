(function () {
    const vscode = acquireVsCodeApi();

    window.selectFolder = function(side) {
        vscode.postMessage({
            command: 'selectFolder',
            side: side
        });
    };

    let comparisonResults = null;
    let currentTab = 'folder';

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
        
        vscode.postMessage({
            command: 'switchTab',
            tab: tab
        });

        comparisonResults = null;
        reRenderTrees();
    };

    // Initialize from state
    if (typeof initialState !== 'undefined') {
        if (initialState.leftPath) {
            document.getElementById('left-path').textContent = initialState.leftPath;
        }
        if (initialState.rightPath) {
            document.getElementById('right-path').textContent = initialState.rightPath;
        }
        if (initialState.currentTab) {
            switchTab(initialState.currentTab);
        }
    }

    window.selectFile = function(side) {
        vscode.postMessage({
            command: 'selectFile',
            side: side
        });
    };

    // Drag and Drop support
    ['left', 'right'].forEach(side => {
        const panel = document.getElementById(`${side}-panel`);
        
        panel.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
            panel.classList.add('drag-over');
        });

        panel.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            panel.classList.remove('drag-over');
        });

        panel.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            panel.classList.remove('drag-over');
            
            console.log('Drop event detected. DataTransfer items:', e.dataTransfer.items.length);
            
            // Try to get path from various data types
            let path = e.dataTransfer.getData('text/plain') || 
                       e.dataTransfer.getData('text/uri-list') ||
                       e.dataTransfer.getData('text/html');
            
            console.log('Raw dropped data:', path);

            // If it's HTML, it might be a VS Code tree item. Try to find a path in it.
            if (path && path.includes('<')) {
                // Look for patterns like data-path="..." or file:///...
                const match = path.match(/file:\/\/\/[^"'>\s]+/);
                if (match) path = match[0];
            }

            // If it looks like a URI/path, use it
            if (path && (path.includes('/') || path.includes('\\'))) {
                path = path.split('\n')[0].trim();
                vscode.postMessage({
                    command: 'onDrop',
                    side: side,
                    path: path
                });
                return;
            }

            // Fallback to files array
            const files = e.dataTransfer.files;
            if (files && files.length > 0) {
                vscode.postMessage({
                    command: 'onDrop',
                    side: side,
                    fileName: files[0].name
                });
            } else {
                vscode.postMessage({
                    command: 'alert',
                    text: 'Could not resolve path from drop. Please use the Select button.'
                });
            }
        });
    });

    window.addEventListener('message', event => {
        const message = event.data;
        switch (message.command) {
            case 'folderSelected':
            case 'fileSelected':
                const pathId = `${message.side}-path`;
                const treeId = `${message.side}-tree`;
                document.getElementById(pathId).textContent = message.path;
                const treeContainer = document.getElementById(treeId);
                treeContainer.innerHTML = '';
                
                if (message.entries) {
                    treeContainer.dataset.entries = JSON.stringify(message.entries);
                    renderTree(message.entries, treeContainer, 0, message.side);
                } else {
                    // It's a single file
                    treeContainer.innerHTML = `<div class="tree-item file same"><span class="icon">📄</span><span class="label">${message.path.split(/[\\/]/).pop()}</span></div>`;
                    treeContainer.dataset.entries = '';
                    treeContainer.dataset.filePath = message.path;
                }
                break;
            case 'comparisonResults':
                comparisonResults = message.results;
                reRenderTrees();
                break;
        }
    });

    function reRenderTrees() {
        ['left', 'right'].forEach(side => {
            const treeId = `${side}-tree`;
            const treeContainer = document.getElementById(treeId);
            if (treeContainer.dataset.entries) {
                const entries = JSON.parse(treeContainer.dataset.entries);
                treeContainer.innerHTML = '';
                renderTree(entries, treeContainer, 0, side);
            }
        });
    }

    function renderTree(entries, container, depth, side) {
        entries.forEach(entry => {
            const item = document.createElement('div');
            item.className = `tree-item ${entry.isDirectory ? 'directory' : 'file'}`;
            item.style.paddingLeft = `${depth * 20}px`;
            
            // Apply comparison status class
            if (comparisonResults && comparisonResults[entry.relativePath]) {
                item.classList.add(comparisonResults[entry.relativePath]);
            }

            const icon = document.createElement('span');
            icon.className = 'icon';
            icon.textContent = entry.isDirectory ? '📁' : '📄';
            
            const label = document.createElement('span');
            label.className = 'label';
            label.textContent = entry.name;
            
            item.appendChild(icon);
            item.appendChild(label);
            
            if (!entry.isDirectory) {
                item.addEventListener('click', () => {
                    vscode.postMessage({
                        command: 'openDiff',
                        side: side,
                        relativePath: entry.relativePath
                    });
                });
            }
            
            container.appendChild(item);
            
            if (entry.children && entry.children.length > 0) {
                renderTree(entry.children, container, depth + 1, side);
            }
        });
    }

    document.getElementById('compare-btn').addEventListener('click', () => {
        if (currentTab === 'text') {
            const leftText = document.getElementById('left-text').value;
            const rightText = document.getElementById('right-text').value;
            vscode.postMessage({
                command: 'compareText',
                leftText,
                rightText
            });
        } else {
            vscode.postMessage({
                command: 'compare'
            });
        }
    });

    // Notify extension that webview is ready to receive messages
    vscode.postMessage({ command: 'ready' });
}());
