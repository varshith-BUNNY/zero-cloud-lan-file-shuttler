const state = {
    peers: [],
    files: [],
    isRoot: false
};

const elements = {
    peerCount: document.getElementById('peer-count'),
    fileCount: document.getElementById('file-count'),
    peersContainer: document.getElementById('peers-container'),
    filesContainer: document.getElementById('files-container'),
    statusBadge: document.getElementById('status-badge'),
    dropZone: document.getElementById('drop-zone'),
    refreshBtn: document.getElementById('refresh-files')
};

async function fetchData() {
    try {
        const [peerRes, fileRes, statusRes] = await Promise.all([
            fetch('/api/peers'),
            fetch('/api/files'),
            fetch('/api/status')
        ]);

        state.peers = await peerRes.json();
        state.files = await fileRes.json();
        const status = await statusRes.json();
        state.isRoot = status.isRoot;

        updateUI();
    } catch (e) {
        console.error('Failed to fetch data:', e);
    }
}

function updateUI() {
    elements.peerCount.textContent = state.peers.length;
    elements.fileCount.textContent = state.files.length;

    // Status Badge
    elements.statusBadge.textContent = state.isRoot ? 'Root Mode' : 'Peer Mode';
    elements.statusBadge.className = `status ${state.isRoot ? 'root' : 'peer'}`;

    // Peers
    if (state.peers.length === 0) {
        elements.peersContainer.innerHTML = '<li class="empty-msg">Searching for peers...</li>';
    } else {
        elements.peersContainer.innerHTML = state.peers.map(peer => `
            <li>
                <div class="info">
                    <strong>${peer.nodeId}</strong>
                    <p>${peer.address}:${peer.port}</p>
                </div>
                ${peer.isRoot ? '<span class="badge">ROOT</span>' : ''}
            </li>
        `).join('');
    }

    // Files
    if (state.files.length === 0) {
        elements.filesContainer.innerHTML = '<li class="empty-msg">No files shared yet.</li>';
    } else {
        elements.filesContainer.innerHTML = state.files.map(file => `
            <li>
                <div class="info">
                    <strong>${file.name}</strong>
                    <div class="meta">
                        <span>${(file.size / (1024 * 1024)).toFixed(2)} MB</span>
                        <span class="source">${file.sourceNode === 'local' ? 'Local' : '👤 ' + file.sourceNode}</span>
                    </div>
                </div>
                <button class="btn-download" onclick="downloadFile('${file.hash}')">⬇️</button>
            </li>
        `).join('');
    }
}

async function downloadFile(hash) {
    const fileName = prompt('Enter filename to save as:');
    if (!fileName) return;

    try {
        const res = await fetch('/api/download', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hash, fileName })
        });
        const result = await res.json();
        alert(result.message);
    } catch (e) {
        alert('Download failed: ' + e.message);
    }
}

// Drag & Drop
['dragenter', 'dragover'].forEach(eventName => {
    elements.dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        elements.dropZone.classList.add('active');
    });
});

elements.dropZone.addEventListener('dragleave', () => {
    elements.dropZone.classList.remove('active');
});

elements.dropZone.addEventListener('drop', async (e) => {
    e.preventDefault();
    elements.dropZone.classList.remove('active');
    
    const files = e.dataTransfer.files;
    if (files.length > 0) {
        await uploadFiles(files);
    }
});

async function uploadFiles(files) {
    const formData = new FormData();
    for (let i = 0; i < files.length; i++) {
        formData.append('files', files[i]);
    }

    elements.dropZone.innerHTML = `<p>Uploading ${files.length} file(s)...</p>`;
    
    try {
        const response = await fetch('/api/upload', {
            method: 'POST',
            body: formData
        });

        const result = await response.json();
        
        if (response.ok) {
            elements.dropZone.innerHTML = `<p style="color: #4CAF50;">✅ ${result.message}</p>`;
            setTimeout(() => {
                elements.dropZone.innerHTML = `<p>Drag files here to share with the network</p>`;
            }, 3000);
            fetchData(); // Refresh file list
        } else {
            throw new Error(result.message);
        }
    } catch (e) {
        elements.dropZone.innerHTML = `<p style="color: #ff4d4d;">❌ Upload failed: ${e.message}</p>`;
        setTimeout(() => {
            elements.dropZone.innerHTML = `<p>Drag files here to share with the network</p>`;
        }, 5000);
    }
}

elements.refreshBtn.addEventListener('click', fetchData);

// Initial fetch and poll
fetchData();
setInterval(fetchData, 3000);
