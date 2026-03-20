(function () {
    const vscode = acquireVsCodeApi();

    window.selectFolder = function(side) {
        vscode.postMessage({
            command: 'selectFolder',
            side: side
        });
    };

    let comparisonResults = null;

    window.addEventListener('message', event => {
        const message = event.data;
        switch (message.command) {
            case 'folderSelected':
                const pathId = `${message.side}-path`;
                const treeId = `${message.side}-tree`;
                document.getElementById(pathId).textContent = message.path;
                const treeContainer = document.getElementById(treeId);
                treeContainer.innerHTML = '';
                treeContainer.dataset.entries = JSON.stringify(message.entries);
                renderTree(message.entries, treeContainer, 0, message.side);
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
        vscode.postMessage({
            command: 'compare'
        });
    });
}());
